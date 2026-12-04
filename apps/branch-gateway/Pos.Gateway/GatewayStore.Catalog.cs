using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core.Catalog;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

public static class CatalogModes
{
    /// <summary>The branch's pre-existing catalog (branch-managed); a cloud snapshot can only be staged.</summary>
    public const string Local = "local";

    /// <summary>The business catalog managed in the cloud; local product changes are refused by the database.</summary>
    public const string Cloud = "cloud";
}

public sealed record CatalogStatus(
    string Mode,
    string? BusinessId,
    long? Revision,
    string? ContentHash,
    string? Currency,
    string? AppliedAt,
    string? AdoptedAt,
    long? StagedRevision,
    string? StagedAt,
    string? AdoptRequestedAt,
    string? LastCheckAt,
    string? LastError,
    int ActiveProducts);

public enum CatalogOutcome
{
    /// <summary>Same revision and content as the one in force (or staged): nothing to do.</summary>
    Duplicate,

    /// <summary>Older than the one in force (or staged): ignored, never applied.</summary>
    Stale,

    /// <summary>Local mode: stored, waiting for « catalog-adopt ».</summary>
    Staged,

    /// <summary>Cloud mode: applied atomically.</summary>
    Applied,
}

/// <summary>A snapshot refused (integrity, tenant, consistency): the catalog in force is unchanged.</summary>
internal sealed class CatalogRejectedException : Exception
{
    public CatalogRejectedException() : base("Catalogue refusé.") { }

    public CatalogRejectedException(string message) : base(message) { }

    public CatalogRejectedException(string message, Exception innerException) : base(message, innerException) { }
}

/// <summary>
/// Phase 2.2B (doc 19): cloud catalog on the gateway. A snapshot is verified (format, SHA-256, business of THIS gateway,
/// revision order) and applied in ONE SQLite transaction under the shared-order writer lock, so an order operation sees
/// either the previous catalog or the new one, never a mix. Order lines keep their own name and price: a catalog change
/// never alters an existing order. Products are never deleted (orders reference them): archived ones are deactivated.
/// </summary>
public sealed partial class GatewayStore
{
    /// <summary>Serializes shared-state writers of this process (order operations and catalog application).</summary>
    public Lock WriteLock { get; } = new();

#if DEBUG
    /// <summary>Test fault: "crash_during_apply" kills the process inside the snapshot transaction (before commit).</summary>
    public string? CatalogFault { get; set; }
#endif

    private static readonly Dictionary<string, string> StationByDestination = new(StringComparer.Ordinal)
    {
        [CatalogSnapshots.Cuisine] = "kitchen",
        [CatalogSnapshots.Bar] = "bar",
        [CatalogSnapshots.Comptoir] = "counter",
    };

    public CatalogStatus GetCatalogStatus()
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, """
            SELECT mode, business_id, revision, content_hash, currency, applied_at, adopted_at, staged_revision, staged_at, adopt_requested_at,
                   last_check_at, last_error, (SELECT COUNT(*) FROM products WHERE is_active = 1)
            FROM catalog_state WHERE id = 1;
            """);
        using var r = query.ExecuteReader();
        r.Read();
        return new CatalogStatus(r.GetString(0), Text(r, 1), r.IsDBNull(2) ? null : r.GetInt64(2), Text(r, 3), Text(r, 4), Text(r, 5), Text(r, 6),
            r.IsDBNull(7) ? null : r.GetInt64(7), Text(r, 8), Text(r, 9), Text(r, 10), Text(r, 11), r.GetInt32(12));
    }

    /// <summary>The revision this gateway already holds (in force, or staged in local mode): the cloud omits the snapshot if unchanged.</summary>
    public long? KnownCatalogRevision()
    {
        var s = GetCatalogStatus();
        return s.Mode == CatalogModes.Cloud ? s.Revision : s.StagedRevision;
    }

    public void RecordCatalogCheck(string? error)
    {
        using var connection = Database.OpenConnection();
        using var update = Command(connection, null, "UPDATE catalog_state SET last_check_at = $now, last_error = $error WHERE id = 1;");
        update.Parameters.AddWithValue("$now", Now());
        update.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
        update.ExecuteNonQuery();
    }

    /// <summary>
    /// Verifies a snapshot received from the cloud, then stages it (local mode) or applies it (cloud mode).
    /// Throws <see cref="CatalogRejectedException"/> if it must not be used; the catalog in force is then unchanged.
    /// </summary>
    public CatalogOutcome ReceiveCatalog(CatalogSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var businessId = GetCloudLink()?.BusinessId ?? throw new CatalogRejectedException("passerelle non liée à une entreprise du cloud");
        if (CatalogSnapshots.Validate(snapshot) is { } invalid)
        {
            throw new CatalogRejectedException(invalid);
        }

        if (!string.Equals(snapshot.BusinessId, businessId, StringComparison.OrdinalIgnoreCase))
        {
            throw new CatalogRejectedException($"catalogue d'une autre entreprise ({snapshot.BusinessId}) : cette passerelle appartient à {businessId}");
        }

        lock (WriteLock)
        {
            using var connection = Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var state = GetCatalogStatus();
            var cloud = state.Mode == CatalogModes.Cloud;
            var (current, currentHash) = cloud ? (state.Revision, state.ContentHash) : (state.StagedRevision, StagedHash(connection, tx));
            if (current is { } known)
            {
                if (snapshot.Revision < known)
                {
                    _logger.LogWarning("Stale catalog snapshot ignored: revision {Revision} < {KnownRevision}", snapshot.Revision, known);
                    return CatalogOutcome.Stale;
                }

                if (snapshot.Revision == known)
                {
                    return currentHash == snapshot.ContentHash
                        ? CatalogOutcome.Duplicate
                        : throw new CatalogRejectedException($"révision {known} reçue avec un contenu différent de celui déjà {(cloud ? "appliqué" : "reçu")}");
                }
            }

            if (!cloud)
            {
                // Phase 2.3: a gateway activated by the setup wizard asks for the adoption of its first usable catalog itself.
                var sellable = snapshot.Products.Any(p => !p.Archived && !snapshot.Categories.Single(c => c.Id == p.CategoryId).Archived);
                using var stage = Command(connection, tx, """
                    UPDATE catalog_state SET staged_revision = $revision, staged_snapshot = $json, staged_at = $now, last_error = NULL,
                        adopt_requested_at = CASE WHEN auto_adopt = 1 AND $sellable = 1 THEN $now ELSE adopt_requested_at END,
                        auto_adopt = CASE WHEN $sellable = 1 THEN 0 ELSE auto_adopt END
                    WHERE id = 1;
                    """);
                stage.Parameters.AddWithValue("$sellable", sellable ? 1 : 0);
                stage.Parameters.AddWithValue("$revision", snapshot.Revision);
                stage.Parameters.AddWithValue("$json", JsonSerializer.Serialize(snapshot, SyncProtocol.Json));
                stage.Parameters.AddWithValue("$now", Now());
                stage.ExecuteNonQuery();
                tx.Commit();
                _logger.LogInformation("Cloud catalog revision {Revision} ({ProductCount} products) staged: run « catalog-adopt » to use it", snapshot.Revision, snapshot.Products.Count);
                return CatalogOutcome.Staged;
            }

            Apply(connection, tx, snapshot, previous: null);
            tx.Commit();
            _logger.LogInformation("Cloud catalog revision {Revision} applied ({ProductCount} products, {ActiveCount} active)",
                snapshot.Revision, snapshot.Products.Count, snapshot.Products.Count(p => !p.Archived));
            return CatalogOutcome.Applied;
        }
    }

    /// <summary>Phase 2.3: set when the setup wizard activates a new gateway (see migration 7).</summary>
    public void EnableCatalogAutoAdopt()
    {
        using var connection = Database.OpenConnection();
        Execute(connection, null, "UPDATE catalog_state SET auto_adopt = 1 WHERE id = 1 AND mode = 'local';");
    }

    /// <summary>Operator command: switch to the staged cloud catalog. Performed by the running gateway (see <see cref="AdoptIfRequested"/>).</summary>
    public CatalogSnapshot RequestCatalogAdoption()
    {
        var state = GetCatalogStatus();
        if (state.Mode == CatalogModes.Cloud)
        {
            throw new Pos.Core.PosValidationException("already_adopted", $"Le catalogue du cloud est déjà en service (révision {state.Revision}).");
        }

        using var connection = Database.OpenConnection();
        var snapshot = LoadStaged(connection, null)
            ?? throw new Pos.Core.PosValidationException("no_cloud_catalog", "Aucun catalogue reçu du cloud : liez la passerelle et attendez la première synchronisation (« status »).");
        if (!snapshot.Products.Any(p => !p.Archived && !snapshot.Categories.Single(c => c.Id == p.CategoryId).Archived))
        {
            throw new Pos.Core.PosValidationException("empty_cloud_catalog", $"Le catalogue du cloud (révision {snapshot.Revision}) n'a aucun produit actif : la succursale ne pourrait plus vendre.");
        }

        using var update = Command(connection, null, "UPDATE catalog_state SET adopt_requested_at = $now WHERE id = 1 AND mode = 'local';");
        update.Parameters.AddWithValue("$now", Now());
        update.ExecuteNonQuery();
        return snapshot;
    }

    /// <summary>
    /// Adopts the staged cloud catalog if an operator asked for it: the complete local catalog is archived in catalog_history,
    /// local products are deactivated (kept: existing orders reference them), the snapshot is applied, and the database
    /// refuses local product changes from then on. One transaction. Returns the adopted revision, or null.
    /// </summary>
    public long? AdoptIfRequested()
    {
        try
        {
            return Adopt();
        }
        catch (CatalogRejectedException ex)
        {
            // Refused: the local catalog stays in service and the request is withdrawn (the operator decides again).
            using var connection = Database.OpenConnection();
            using var cancel = Command(connection, null, "UPDATE catalog_state SET adopt_requested_at = NULL, last_check_at = $now, last_error = $error WHERE id = 1;");
            cancel.Parameters.AddWithValue("$now", Now());
            cancel.Parameters.AddWithValue("$error", $"Adoption refusée (catalogue local conservé) : {ex.Message}");
            cancel.ExecuteNonQuery();
            throw;
        }
    }

    private long? Adopt()
    {
        lock (WriteLock)
        {
            using var connection = Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            if (Scalar(connection, tx, "SELECT adopt_requested_at FROM catalog_state WHERE id = 1 AND mode = 'local';") is not string)
            {
                return null;
            }

            var snapshot = LoadStaged(connection, tx) ?? throw new CatalogRejectedException("aucun catalogue reçu à adopter");
            var invalid = CatalogSnapshots.Validate(snapshot)
                ?? (string.Equals(snapshot.BusinessId, GetCloudLink()?.BusinessId, StringComparison.OrdinalIgnoreCase) ? null : "autre entreprise");
            if (invalid is not null)
            {
                throw new CatalogRejectedException($"catalogue reçu inutilisable : {invalid}");
            }

            var previous = new List<Dictionary<string, object?>>();
            using (var query = Command(connection, tx, "SELECT id, sku, name, category, price_minor, currency, sort_order, is_active, station_id FROM products WHERE source = 'local' ORDER BY sort_order, id;"))
            using (var r = query.ExecuteReader())
            {
                while (r.Read())
                {
                    previous.Add(new Dictionary<string, object?>
                    {
                        ["id"] = r.GetString(0), ["sku"] = r.GetString(1), ["name"] = r.GetString(2), ["category"] = r.GetString(3), ["priceMinor"] = r.GetInt64(4),
                        ["currency"] = r.GetString(5), ["sortOrder"] = r.GetInt64(6), ["isActive"] = r.GetInt64(7) == 1, ["stationId"] = r.IsDBNull(8) ? null : r.GetString(8),
                    });
                }
            }

            Execute(connection, tx, "UPDATE products SET is_active = 0 WHERE source = 'local';");
            Apply(connection, tx, snapshot, JsonSerializer.Serialize(previous, SyncProtocol.Json));
            tx.Commit();
            _logger.LogWarning("Cloud catalog revision {Revision} adopted: {LocalCount} local products archived (kept, see catalog_history), {ProductCount} cloud products in service",
                snapshot.Revision, previous.Count, snapshot.Products.Count(p => !p.Archived));
            return snapshot.Revision;
        }
    }

    /// <summary>What terminals sell: active products in display order, with the catalog source and revision.</summary>
    public BranchCatalog GetBranchCatalog()
    {
        using var connection = Database.OpenConnection();
        using var tx = connection.BeginTransaction(); // one consistent read
        using var state = Command(connection, tx, "SELECT mode, revision, content_hash FROM catalog_state WHERE id = 1;");
        string mode;
        long? revision;
        string? hash;
        using (var r = state.ExecuteReader())
        {
            r.Read();
            (mode, revision, hash) = (r.GetString(0), r.IsDBNull(1) ? null : r.GetInt64(1), Text(r, 2));
        }

        var products = new List<Product>();
        using (var query = Command(connection, tx, """
            SELECT id, CASE WHEN source = 'cloud' THEN COALESCE(cloud_sku, '') ELSE sku END, name, category, price_minor, currency, station_id, unavailable
            FROM products WHERE is_active = 1 ORDER BY sort_order, name, id;
            """))
        using (var r = query.ExecuteReader())
        {
            while (r.Read())
            {
                products.Add(new Product(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt64(4), r.GetString(5), Text(r, 6), r.GetInt64(7) == 1));
            }
        }

        return new BranchCatalog(mode, revision, hash, products);
    }

    private void Apply(SqliteConnection connection, SqliteTransaction tx, CatalogSnapshot snapshot, string? previous)
    {
        var now = Now();
        Execute(connection, tx, "INSERT INTO catalog_write_guard (token) VALUES (1);");

        using (var clash = Command(connection, tx, "SELECT id FROM products WHERE source = 'local' AND id IN (SELECT value FROM json_each($ids)) LIMIT 1;"))
        {
            clash.Parameters.AddWithValue("$ids", JsonSerializer.Serialize(snapshot.Products.Select(p => p.Id)));
            if (clash.ExecuteScalar() is string id)
            {
                throw new CatalogRejectedException($"le produit {id} du cloud a l'identifiant d'un produit local");
            }
        }

        Execute(connection, tx, "DELETE FROM catalog_categories;"); // mirror only: replaced by the snapshot's
        var archivedCategories = new HashSet<string>(StringComparer.Ordinal);
        var categoryNames = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var insert = Command(connection, tx, "INSERT INTO catalog_categories (id, name, sort_order, archived) VALUES ($id, $name, $sort, $archived);"))
        {
            var (id, name, sort, archived) = (insert.Parameters.Add("$id", SqliteType.Text), insert.Parameters.Add("$name", SqliteType.Text),
                insert.Parameters.Add("$sort", SqliteType.Integer), insert.Parameters.Add("$archived", SqliteType.Integer));
            foreach (var c in snapshot.Categories)
            {
                (id.Value, name.Value, sort.Value, archived.Value) = (c.Id, c.Name, c.SortOrder, c.Archived ? 1 : 0);
                insert.ExecuteNonQuery();
                categoryNames[c.Id] = c.Name;
                if (c.Archived)
                {
                    archivedCategories.Add(c.Id);
                }
            }
        }

        using (var upsert = Command(connection, tx, """
            INSERT INTO products (id, sku, name, category, price_minor, currency, sort_order, is_active, station_id, source, category_id, cloud_sku, destination,
                                  unavailable, qr_enabled)
            VALUES ($id, $id, $name, $category, $price, $currency, $sort, $active, $station, 'cloud', $categoryId, $sku, $destination, $unavailable, $qr)
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, category = excluded.category, price_minor = excluded.price_minor,
                currency = excluded.currency, sort_order = excluded.sort_order, is_active = excluded.is_active, station_id = excluded.station_id,
                category_id = excluded.category_id, cloud_sku = excluded.cloud_sku, destination = excluded.destination,
                unavailable = excluded.unavailable, qr_enabled = excluded.qr_enabled;
            """))
        {
            var p = new Dictionary<string, SqliteParameter>(StringComparer.Ordinal);
            foreach (var (name, type) in new[] { ("$id", SqliteType.Text), ("$name", SqliteType.Text), ("$category", SqliteType.Text), ("$price", SqliteType.Integer),
                ("$currency", SqliteType.Text), ("$sort", SqliteType.Integer), ("$active", SqliteType.Integer), ("$station", SqliteType.Text),
                ("$categoryId", SqliteType.Text), ("$sku", SqliteType.Text), ("$destination", SqliteType.Text), ("$unavailable", SqliteType.Integer),
                ("$qr", SqliteType.Integer) })
            {
                p[name] = upsert.Parameters.Add(name, type);
            }

            for (var i = 0; i < snapshot.Products.Count; i++)
            {
                var product = snapshot.Products[i];
                p["$id"].Value = product.Id;
                p["$name"].Value = product.Name;
                p["$category"].Value = categoryNames[product.CategoryId];
                p["$price"].Value = product.PriceMinor;
                p["$currency"].Value = snapshot.Currency!;
                p["$sort"].Value = i; // display order of the snapshot
                p["$active"].Value = product.Archived || archivedCategories.Contains(product.CategoryId) ? 0 : 1;
                p["$station"].Value = StationByDestination[product.Destination];
                p["$categoryId"].Value = product.CategoryId;
                p["$sku"].Value = (object?)product.Sku ?? DBNull.Value;
                p["$destination"].Value = product.Destination;
                p["$unavailable"].Value = product.Unavailable is true ? 1 : 0;
                p["$qr"].Value = product.Qr is true ? 1 : 0;
                upsert.ExecuteNonQuery();
            }
        }

        // A cloud product no longer in the snapshot is deactivated, never deleted.
        using (var missing = Command(connection, tx, "UPDATE products SET is_active = 0 WHERE source = 'cloud' AND is_active = 1 AND id NOT IN (SELECT value FROM json_each($ids));"))
        {
            missing.Parameters.AddWithValue("$ids", JsonSerializer.Serialize(snapshot.Products.Select(p => p.Id)));
            missing.ExecuteNonQuery();
        }

#if DEBUG
        if (CatalogFault == "crash_during_apply")
        {
            _logger.LogCritical("Fault injection: crash while applying catalog revision {Revision} (before commit)", snapshot.Revision);
            System.Diagnostics.Process.GetCurrentProcess().Kill();
        }
#endif

        using (var state = Command(connection, tx, """
            UPDATE catalog_state SET mode = 'cloud', business_id = $business, revision = $revision, content_hash = $hash, currency = $currency,
                applied_at = $now, adopted_at = COALESCE(adopted_at, $now), staged_revision = NULL, staged_snapshot = NULL, staged_at = NULL,
                adopt_requested_at = NULL, last_error = NULL
            WHERE id = 1;
            INSERT INTO catalog_history (kind, revision, content_hash, products, previous, created_at)
            VALUES (CASE WHEN $previous IS NULL THEN 'applied' ELSE 'adopted' END, $revision, $hash, $count, $previous, $now);
            """))
        {
            state.Parameters.AddWithValue("$business", snapshot.BusinessId);
            state.Parameters.AddWithValue("$revision", snapshot.Revision);
            state.Parameters.AddWithValue("$hash", snapshot.ContentHash);
            state.Parameters.AddWithValue("$currency", (object?)snapshot.Currency ?? DBNull.Value);
            state.Parameters.AddWithValue("$now", now);
            state.Parameters.AddWithValue("$count", snapshot.Products.Count);
            state.Parameters.AddWithValue("$previous", (object?)previous ?? DBNull.Value);
            state.ExecuteNonQuery();
        }

        Execute(connection, tx, "DELETE FROM catalog_write_guard;");
    }

    private static CatalogSnapshot? LoadStaged(SqliteConnection connection, SqliteTransaction? tx) =>
        Scalar(connection, tx, "SELECT staged_snapshot FROM catalog_state WHERE id = 1;") is string json
            ? JsonSerializer.Deserialize<CatalogSnapshot>(json, SyncProtocol.Json)
            : null;

    private static string? StagedHash(SqliteConnection connection, SqliteTransaction tx) => LoadStaged(connection, tx)?.ContentHash;

    private static string? Text(SqliteDataReader reader, int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
}
