using System.Globalization;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;
using Pos.Core.Catalog;
using Pos.Core.Data;

namespace Pos.Core.Gateway;

public sealed record GatewayLink(string GatewayUrl, string CertificateSha256, string BranchId, string BranchName, string TerminalName, string EnrolledAt);

public sealed record PendingOperation(string OperationId, string Type, string Description, string CreatedAt);

/// <summary>
/// Terminal-side persistence for the gateway link (POS SQLite, schema v3).
/// The terminal identity is created once and never changes: a GUID + an ECDSA P-256 key pair whose
/// private key is encrypted with DPAPI for the current Windows user (useless if the file is copied).
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class TerminalStore(PosDatabase database)
{
    private static readonly byte[] Entropy = "PosSaaS.Terminal.Key.v1"u8.ToArray();

    public string TerminalId => GetOrCreateIdentity().TerminalId;

    public (string TerminalId, byte[] PublicKey) GetOrCreateIdentity()
    {
        using var connection = database.OpenConnection();
        using (var query = connection.CreateCommand())
        {
            query.CommandText = "SELECT terminal_id, public_key FROM terminal_identity WHERE id = 1;";
            using var reader = query.ExecuteReader();
            if (reader.Read())
            {
                return (reader.GetString(0), (byte[])reader.GetValue(1));
            }
        }

        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var privateKey = key.ExportPkcs8PrivateKey();
        var publicKey = key.ExportSubjectPublicKeyInfo();
        var terminalId = Guid.NewGuid().ToString("D");
        using (var insert = connection.CreateCommand())
        {
            // INSERT OR IGNORE + re-read: two racing first starts still end with one identity.
            insert.CommandText = """
                INSERT OR IGNORE INTO terminal_identity (id, terminal_id, private_key, public_key, created_at)
                VALUES (1, $id, $private, $public, $now);
                """;
            insert.Parameters.AddWithValue("$id", terminalId);
            insert.Parameters.AddWithValue("$private", ProtectedData.Protect(privateKey, Entropy, DataProtectionScope.CurrentUser));
            insert.Parameters.AddWithValue("$public", publicKey);
            insert.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
            insert.ExecuteNonQuery();
        }

        CryptographicOperations.ZeroMemory(privateKey);
        return GetOrCreateIdentity();
    }

    public byte[] Sign(byte[] payload)
    {
        GetOrCreateIdentity();
        using var connection = database.OpenConnection();
        using var query = connection.CreateCommand();
        query.CommandText = "SELECT private_key FROM terminal_identity WHERE id = 1;";
        var privateKey = ProtectedData.Unprotect((byte[])query.ExecuteScalar()!, Entropy, DataProtectionScope.CurrentUser);
        try
        {
            using var key = ECDsa.Create();
            key.ImportPkcs8PrivateKey(privateKey, out _);
            return key.SignData(payload, HashAlgorithmName.SHA256);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(privateKey);
        }
    }

    public GatewayLink? GetLink()
    {
        using var connection = database.OpenConnection();
        using var query = connection.CreateCommand();
        query.CommandText = "SELECT gateway_url, cert_sha256, branch_id, branch_name, terminal_name, enrolled_at FROM gateway_link WHERE id = 1;";
        using var reader = query.ExecuteReader();
        return reader.Read()
            ? new GatewayLink(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.GetString(5))
            : null;
    }

    public void SaveLink(GatewayLink link)
    {
        using var connection = database.OpenConnection();
        using var insert = connection.CreateCommand();
        insert.CommandText = """
            INSERT INTO gateway_link (id, gateway_url, cert_sha256, branch_id, branch_name, terminal_name, enrolled_at)
            VALUES (1, $url, $cert, $branch, $branchName, $name, $at);
            """;
        insert.Parameters.AddWithValue("$url", link.GatewayUrl);
        insert.Parameters.AddWithValue("$cert", link.CertificateSha256);
        insert.Parameters.AddWithValue("$branch", link.BranchId);
        insert.Parameters.AddWithValue("$branchName", link.BranchName);
        insert.Parameters.AddWithValue("$name", link.TerminalName);
        insert.Parameters.AddWithValue("$at", link.EnrolledAt);
        insert.ExecuteNonQuery();
    }

    /// <summary>Forgets the link, the identity (new GUID + key at the next pairing) and pending operations. Returns the old terminal id.</summary>
    public string? Unpair()
    {
        using var connection = database.OpenConnection();
        using var tx = connection.BeginTransaction();
        string? previous;
        using (var query = connection.CreateCommand())
        {
            query.Transaction = tx;
            query.CommandText = "SELECT terminal_id FROM terminal_identity WHERE id = 1;";
            previous = query.ExecuteScalar() as string;
        }

        using (var delete = connection.CreateCommand())
        {
            delete.Transaction = tx;
            delete.CommandText = "DELETE FROM gateway_pending_operations; DELETE FROM gateway_link; DELETE FROM terminal_identity;";
            delete.ExecuteNonQuery();
        }

        tx.Commit();
        return previous;
    }

    /// <summary>The catalog last applied from the gateway, or null (this till still sells its own catalog).</summary>
    public TerminalCatalogInfo? GetCatalogInfo()
    {
        using var connection = database.OpenConnection();
        using var query = connection.CreateCommand();
        query.CommandText = "SELECT source, revision, content_hash, received_at FROM gateway_catalog WHERE id = 1;";
        using var r = query.ExecuteReader();
        return r.Read() ? new TerminalCatalogInfo(r.GetString(0), r.IsDBNull(1) ? null : r.GetInt64(1), r.IsDBNull(2) ? null : r.GetString(2), r.GetString(3)) : null;
    }

    /// <summary>
    /// Phase 2.2B (doc 19): the branch sells the cloud-managed catalog, so this till sells exactly that list. In ONE
    /// transaction: the first time, the till's own catalog is recorded (JSON) and deactivated, never deleted (draft lines
    /// reference it); the gateway's products are upserted (prices, names, categories, destinations, display order) and cloud
    /// products it no longer lists are deactivated. An older revision than the one applied is ignored. Returns true if applied.
    /// A catalog whose source is not "cloud" changes nothing: the till keeps its own catalog.
    /// </summary>
    public bool ApplyCatalog(BranchCatalog catalog)
    {
        ArgumentNullException.ThrowIfNull(catalog);
        if (catalog.Source != CatalogSources.Cloud || catalog.Revision is not { } revision)
        {
            return false;
        }

        using var connection = database.OpenConnection();
        using var tx = connection.BeginTransaction();
        SqliteCommand Sql(string text)
        {
            var command = connection.CreateCommand();
            command.Transaction = tx;
            command.CommandText = text;
            return command;
        }

        using (var current = Sql("SELECT revision, content_hash FROM gateway_catalog WHERE id = 1 AND source = 'cloud';"))
        using (var r = current.ExecuteReader())
        {
            if (r.Read() && !r.IsDBNull(0) && (r.GetInt64(0) > revision || r.GetInt64(0) == revision && r.GetString(1) == catalog.ContentHash))
            {
                return false; // older, or already applied
            }
        }

        string? previous = null;
        using (var first = Sql("SELECT COUNT(*) FROM gateway_catalog WHERE id = 1 AND source = 'cloud';"))
        {
            if ((long)first.ExecuteScalar()! == 0)
            {
                var local = new List<Product>();
                using var query = Sql("SELECT id, sku, name, category, price_minor, currency, station_id FROM products WHERE source = 'local' AND is_active = 1 ORDER BY sort_order, id;");
                using (var r = query.ExecuteReader())
                {
                    while (r.Read())
                    {
                        local.Add(new Product(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt64(4), r.GetString(5), r.IsDBNull(6) ? null : r.GetString(6)));
                    }
                }

                previous = System.Text.Json.JsonSerializer.Serialize(local, GatewayProtocol.Json);
                using var deactivate = Sql("UPDATE products SET is_active = 0 WHERE source = 'local';");
                deactivate.ExecuteNonQuery();
            }
        }

        using (var clash = Sql("SELECT COUNT(*) FROM products WHERE source = 'local' AND id IN (SELECT value FROM json_each($ids));"))
        {
            clash.Parameters.AddWithValue("$ids", System.Text.Json.JsonSerializer.Serialize(catalog.Products.Select(p => p.Id)));
            if ((long)clash.ExecuteScalar()! > 0)
            {
                throw new PosValidationException("catalog_conflict", "Un produit du catalogue de la succursale a l'identifiant d'un produit local de ce poste.");
            }
        }

        using (var upsert = Sql("""
            INSERT INTO products (id, sku, name, category, price_minor, currency, sort_order, is_active, station_id, source, cloud_sku, unavailable)
            VALUES ($id, $id, $name, $category, $price, $currency, $sort, 1, $station, 'cloud', $sku, $unavailable)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, category = excluded.category, price_minor = excluded.price_minor,
                currency = excluded.currency, sort_order = excluded.sort_order, is_active = 1, station_id = excluded.station_id,
                cloud_sku = excluded.cloud_sku, unavailable = excluded.unavailable;
            """))
        {
            var (id, name, category, price, currency, sort, station, sku) = (upsert.Parameters.Add("$id", SqliteType.Text), upsert.Parameters.Add("$name", SqliteType.Text),
                upsert.Parameters.Add("$category", SqliteType.Text), upsert.Parameters.Add("$price", SqliteType.Integer), upsert.Parameters.Add("$currency", SqliteType.Text),
                upsert.Parameters.Add("$sort", SqliteType.Integer), upsert.Parameters.Add("$station", SqliteType.Text), upsert.Parameters.Add("$sku", SqliteType.Text));
            var unavailable = upsert.Parameters.Add("$unavailable", SqliteType.Integer);
            for (var i = 0; i < catalog.Products.Count; i++)
            {
                var p = catalog.Products[i];
                (id.Value, name.Value, category.Value, price.Value, currency.Value, sort.Value) = (p.Id, p.Name, p.Category, p.PriceMinor, p.Currency, i);
                station.Value = (object?)p.StationId ?? DBNull.Value;
                sku.Value = p.Sku.Length == 0 ? DBNull.Value : p.Sku;
                unavailable.Value = p.Unavailable ? 1 : 0;
                upsert.ExecuteNonQuery();
            }
        }

        using (var missing = Sql("UPDATE products SET is_active = 0 WHERE source = 'cloud' AND is_active = 1 AND id NOT IN (SELECT value FROM json_each($ids));"))
        {
            missing.Parameters.AddWithValue("$ids", System.Text.Json.JsonSerializer.Serialize(catalog.Products.Select(p => p.Id)));
            missing.ExecuteNonQuery();
        }

        using (var state = Sql("""
            INSERT INTO gateway_catalog (id, source, revision, content_hash, previous, received_at) VALUES (1, 'cloud', $revision, $hash, $previous, $now)
            ON CONFLICT (id) DO UPDATE SET source = 'cloud', revision = excluded.revision, content_hash = excluded.content_hash,
                previous = COALESCE(gateway_catalog.previous, excluded.previous), received_at = excluded.received_at;
            """))
        {
            state.Parameters.AddWithValue("$revision", revision);
            state.Parameters.AddWithValue("$hash", (object?)catalog.ContentHash ?? DBNull.Value);
            state.Parameters.AddWithValue("$previous", (object?)previous ?? DBNull.Value);
            state.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
            state.ExecuteNonQuery();
        }

        tx.Commit();
        return true;
    }

    public void AddPending(string operationId, string type, string description)
    {
        using var connection = database.OpenConnection();
        using var insert = connection.CreateCommand();
        insert.CommandText = """
            INSERT OR IGNORE INTO gateway_pending_operations (operation_id, type, description, created_at) VALUES ($id, $type, $desc, $now);
            """;
        insert.Parameters.AddWithValue("$id", operationId);
        insert.Parameters.AddWithValue("$type", type);
        insert.Parameters.AddWithValue("$desc", description);
        insert.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
        insert.ExecuteNonQuery();
    }

    public void RemovePending(string operationId)
    {
        using var connection = database.OpenConnection();
        using var delete = connection.CreateCommand();
        delete.CommandText = "DELETE FROM gateway_pending_operations WHERE operation_id = $id;";
        delete.Parameters.AddWithValue("$id", operationId);
        delete.ExecuteNonQuery();
    }

    public IReadOnlyList<PendingOperation> ListPending()
    {
        using var connection = database.OpenConnection();
        using var query = connection.CreateCommand();
        query.CommandText = "SELECT operation_id, type, description, created_at FROM gateway_pending_operations ORDER BY created_at;";
        using var reader = query.ExecuteReader();
        var list = new List<PendingOperation>();
        while (reader.Read())
        {
            list.Add(new PendingOperation(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }

        return list;
    }
}
