using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>An active staff member of this branch as the gateway stores it (from the last applied cloud snapshot).</summary>
public sealed record StaffMemberEntry(string Id, string Name, string Role, IReadOnlyList<string> Permissions, string? PinVerifier);

/// <summary>The staff in force: empty (and <see cref="PinKey"/> null) until a cloud snapshot is applied.</summary>
public sealed record StaffDirectory(string? BusinessId, long? Revision, byte[]? PinKey, IReadOnlyList<StaffMemberEntry> Members)
{
    public static readonly StaffDirectory Empty = new(null, null, null, []);
}

public sealed record StaffStatus(long? Revision, string? AppliedAt, int Members, int WithPin, string? LastCheckAt, string? LastError);

public enum StaffOutcome
{
    /// <summary>Same revision as the one in force: nothing to do.</summary>
    Duplicate,

    /// <summary>Older than the one in force: ignored.</summary>
    Stale,

    Applied,
}

internal sealed class StaffRejectedException : Exception
{
    public StaffRejectedException() : base("Configuration du personnel refusée.") { }

    public StaffRejectedException(string message) : base(message) { }

    public StaffRejectedException(string message, Exception innerException) : base(message, innerException) { }
}

/// <summary>A row of the persisted PIN guard (doc 20 §4).</summary>
public sealed record PinGuardState(int Failures, DateTimeOffset WindowStart, DateTimeOffset? LockedUntil, int Lockouts);

/// <summary>Phase 2.2C (doc 20): branch staff received from the cloud, PIN guard and staff audit.</summary>
public sealed partial class GatewayStore
{
    private static readonly byte[] StaffKeyEntropy = "PosSaaS.Gateway.StaffPin.v1"u8.ToArray();

    public long? KnownStaffRevision()
    {
        using var connection = Database.OpenConnection();
        return Scalar(connection, null, "SELECT revision FROM staff_state WHERE id = 1;") as long?;
    }

    /// <summary>
    /// Validates and applies a cloud staff snapshot atomically: the members not listed lose access. A refused snapshot is
    /// never applied, even partially (<see cref="StaffRejectedException"/>), and the staff in force stays.
    /// </summary>
    public StaffOutcome ReceiveStaff(StaffSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var businessId = GetCloudLink()?.BusinessId ?? throw new StaffRejectedException("passerelle non liée à une entreprise du cloud");
        if (StaffSnapshots.Validate(snapshot) is { } invalid)
        {
            throw new StaffRejectedException(invalid);
        }

        if (!string.Equals(snapshot.BusinessId, businessId, StringComparison.OrdinalIgnoreCase))
        {
            throw new StaffRejectedException($"personnel d'une autre entreprise ({snapshot.BusinessId})");
        }

        var branchId = GetIdentity()!.BranchId;
        if (!string.Equals(snapshot.BranchId, branchId, StringComparison.OrdinalIgnoreCase))
        {
            throw new StaffRejectedException($"personnel d'une autre succursale ({snapshot.BranchId})");
        }

        lock (WriteLock)
        {
            using var connection = Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            if (Scalar(connection, tx, "SELECT revision FROM staff_state WHERE id = 1;") is long known)
            {
                if (snapshot.Revision < known)
                {
                    return StaffOutcome.Stale;
                }

                if (snapshot.Revision == known)
                {
                    return StaffOutcome.Duplicate;
                }
            }

            var now = Now();
            Execute(connection, tx, "DELETE FROM staff_members;");
            foreach (var m in snapshot.Members)
            {
                using var insert = Command(connection, tx, """
                    INSERT INTO staff_members (id, display_name, role, permissions, pin_verifier) VALUES ($id, $name, $role, $permissions, $verifier);
                    """);
                insert.Parameters.AddWithValue("$id", m.Id.ToLowerInvariant());
                insert.Parameters.AddWithValue("$name", m.DisplayName);
                insert.Parameters.AddWithValue("$role", m.Role);
                insert.Parameters.AddWithValue("$permissions", JsonSerializer.Serialize(m.Permissions));
                insert.Parameters.AddWithValue("$verifier", (object?)m.PinVerifier?.ToUpperInvariant() ?? DBNull.Value);
                insert.ExecuteNonQuery();
            }

            var key = Convert.FromBase64String(snapshot.PinKey);
            using (var update = Command(connection, tx, """
                UPDATE staff_state SET business_id = $business, revision = $revision, content_hash = $hash, pin_key = $key,
                    applied_at = $now, last_check_at = $now, last_error = NULL WHERE id = 1;
                """))
            {
                update.Parameters.AddWithValue("$business", snapshot.BusinessId.ToLowerInvariant());
                update.Parameters.AddWithValue("$revision", snapshot.Revision);
                update.Parameters.AddWithValue("$hash", snapshot.ContentHash);
                update.Parameters.AddWithValue("$key", ProtectedData.Protect(key, StaffKeyEntropy, DataProtectionScope.CurrentUser));
                update.Parameters.AddWithValue("$now", now);
                update.ExecuteNonQuery();
            }

            CryptographicOperations.ZeroMemory(key);
            AddStaffAudit(connection, tx, "staff_applied", null, null, $"révision {snapshot.Revision}, {snapshot.Members.Count} membres");
            tx.Commit();
            return StaffOutcome.Applied;
        }
    }

    public StaffDirectory LoadStaff()
    {
        using var connection = Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        byte[]? key = null;
        string? business = null;
        long? revision = null;
        using (var query = Command(connection, tx, "SELECT business_id, revision, pin_key FROM staff_state WHERE id = 1;"))
        using (var reader = query.ExecuteReader())
        {
            if (reader.Read() && !reader.IsDBNull(1))
            {
                business = reader.GetString(0);
                revision = reader.GetInt64(1);
                key = ProtectedData.Unprotect((byte[])reader.GetValue(2), StaffKeyEntropy, DataProtectionScope.CurrentUser);
            }
        }

        var members = new List<StaffMemberEntry>();
        using (var query = Command(connection, tx, "SELECT id, display_name, role, permissions, pin_verifier FROM staff_members ORDER BY display_name, id;"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                members.Add(new StaffMemberEntry(reader.GetString(0), reader.GetString(1), reader.GetString(2),
                    JsonSerializer.Deserialize<List<string>>(reader.GetString(3)) ?? [], reader.IsDBNull(4) ? null : reader.GetString(4)));
            }
        }

        tx.Commit();
        return revision is null ? StaffDirectory.Empty : new StaffDirectory(business, revision, key, members);
    }

    public StaffStatus GetStaffStatus()
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, """
            SELECT revision, applied_at, (SELECT COUNT(*) FROM staff_members), (SELECT COUNT(*) FROM staff_members WHERE pin_verifier IS NOT NULL),
                   last_check_at, last_error
            FROM staff_state WHERE id = 1;
            """);
        using var reader = query.ExecuteReader();
        reader.Read();
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        return new StaffStatus(reader.IsDBNull(0) ? null : reader.GetInt64(0), Text(1), reader.GetInt32(2), reader.GetInt32(3), Text(4), Text(5));
    }

    public void RecordStaffCheck(string? error)
    {
        using var connection = Database.OpenConnection();
        using var update = Command(connection, null, "UPDATE staff_state SET last_check_at = $now, last_error = $error WHERE id = 1;");
        update.Parameters.AddWithValue("$now", Now());
        update.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
        update.ExecuteNonQuery();
    }

    public PinGuardState? GetPinGuard(string scope)
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, "SELECT failures, window_start, locked_until, lockouts FROM pin_guard WHERE scope = $scope;");
        query.Parameters.AddWithValue("$scope", scope);
        using var reader = query.ExecuteReader();
        return reader.Read()
            ? new PinGuardState(reader.GetInt32(0), DateTimeOffset.Parse(reader.GetString(1), CultureInfo.InvariantCulture),
                reader.IsDBNull(2) ? null : DateTimeOffset.Parse(reader.GetString(2), CultureInfo.InvariantCulture), reader.GetInt32(3))
            : null;
    }

    public void SavePinGuard(string scope, PinGuardState state)
    {
        ArgumentNullException.ThrowIfNull(state);
        using var connection = Database.OpenConnection();
        using var upsert = Command(connection, null, """
            INSERT INTO pin_guard (scope, failures, window_start, locked_until, lockouts) VALUES ($scope, $f, $w, $l, $n)
            ON CONFLICT (scope) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start,
                locked_until = excluded.locked_until, lockouts = excluded.lockouts;
            """);
        upsert.Parameters.AddWithValue("$scope", scope);
        upsert.Parameters.AddWithValue("$f", state.Failures);
        upsert.Parameters.AddWithValue("$w", state.WindowStart.ToString("O", CultureInfo.InvariantCulture));
        upsert.Parameters.AddWithValue("$l", (object?)state.LockedUntil?.ToString("O", CultureInfo.InvariantCulture) ?? DBNull.Value);
        upsert.Parameters.AddWithValue("$n", state.Lockouts);
        upsert.ExecuteNonQuery();
    }

    /// <summary>Appends to the staff audit trail. <paramref name="detail"/> never contains a PIN.</summary>
    public void AddStaffAudit(string kind, string? terminalId, string? staffId, string? detail)
    {
        using var connection = Database.OpenConnection();
        AddStaffAudit(connection, null, kind, terminalId, staffId, detail);
    }

    public IReadOnlyList<(string At, string Kind, string? TerminalId, string? StaffId, string? Detail)> RecentStaffAudit(int count)
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, "SELECT at, kind, terminal_id, staff_id, detail FROM staff_audit ORDER BY id DESC LIMIT $n;");
        query.Parameters.AddWithValue("$n", count);
        using var reader = query.ExecuteReader();
        var list = new List<(string, string, string?, string?, string?)>();
        while (reader.Read())
        {
            string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            list.Add((reader.GetString(0), reader.GetString(1), Text(2), Text(3), Text(4)));
        }

        return list;
    }

    private void AddStaffAudit(SqliteConnection connection, SqliteTransaction? tx, string kind, string? terminalId, string? staffId, string? detail)
    {
        using var insert = Command(connection, tx, "INSERT INTO staff_audit (at, kind, terminal_id, staff_id, detail) VALUES ($at, $kind, $t, $s, $d);");
        insert.Parameters.AddWithValue("$at", Now());
        insert.Parameters.AddWithValue("$kind", kind);
        insert.Parameters.AddWithValue("$t", (object?)terminalId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$s", (object?)staffId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$d", (object?)detail ?? DBNull.Value);
        insert.ExecuteNonQuery();
    }
}

/// <summary>Operator ids recorded on an order (for the cloud event).</summary>
public sealed record OrderOperatorIds(string? CreatedBy, string? SubmittedBy, string? CancelledBy, string? ApprovedBy);
