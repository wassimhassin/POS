using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>The branch's subscription as the tills show it (the POS design's states).</summary>
public sealed record LicenseStatus(
    string State,
    string Label,
    string Detail,
    bool CanSell,
    string? Plan,
    string? PlanName,
    string? ValidUntil,
    string? VerifyBy,
    string? LastVerifiedAt,
    int TerminalLimit,
    int WaiterLimit,
    IReadOnlyList<string> Features,
    bool ClockRollback);

/// <summary>
/// Phase 2.5 (doc 30): the gateway's offline license. It keeps the last license signed by the cloud (ECDSA P-256, keys
/// received over the pinned and authenticated cloud channel), accepts a new one only for this gateway and branch with a
/// serial never lower than the last (no replay of an older, more generous license), and evaluates it on a licensing clock
/// that never goes back: max(local clock + server skew, highest time seen). A clock moved back cannot extend an expired
/// period or the offline grace; restarts keep everything (SQLite).
///
/// Expiry never interrupts what is in progress: open orders can still be paid, discounted, refunded, cancelled; cash
/// sessions closed; history and reports read. Only NEW sales stop: new orders, more items, sending to preparation,
/// accepting QR requests — and new devices beyond the plan.
/// </summary>
public sealed partial class LicenseService(GatewayStore store, TimeProvider time, ILogger<LicenseService> logger)
{
    /// <summary>A gateway never licensed (not yet linked, or linked before its first license) keeps selling this long.</summary>
    public static readonly TimeSpan Bootstrap = TimeSpan.FromDays(30);

    /// <summary>After this without a successful verification, the tills say the branch is in its offline grace.</summary>
    public static readonly TimeSpan Fresh = TimeSpan.FromHours(26);

    private static readonly TimeSpan HighWaterStep = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan RollbackTolerance = TimeSpan.FromMinutes(10);

    /// <summary>DEBUG only (fault injection, like the other POS_GATEWAY_FAULT_* switches): shifts the local clock.</summary>
    public TimeSpan ClockOffset { get; init; }

    private readonly Lock _lock = new();
    private (string Hash, LicensePayload? Payload) _verified = ("", null);

    private sealed record State(string? Kid, string? Payload, string? Signature, long Serial, string? IssuedAt, string? ReceivedAt, long SkewMs, string HighWater,
        string BootstrapSince, string? LastError);

    // ------------------------------------------------------------------------------------------------ keys and receipt

    /// <summary>Keys delivered with the registration or a license pull (pinned TLS, authenticated gateway): trusted from now on.</summary>
    public void TrustKeys(IEnumerable<LicenseKey>? keys)
    {
        if (keys is null)
        {
            return;
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            foreach (var k in keys)
            {
                byte[] key;
                try
                {
                    key = Convert.FromBase64String(k.PublicKey);
                    using var ec = ECDsa.Create();
                    ec.ImportSubjectPublicKeyInfo(key, out _);
                }
                catch (Exception ex) when (ex is FormatException or CryptographicException)
                {
                    continue;
                }

                if (LicenseProtocol.KeyId(key) != k.Kid)
                {
                    continue; // the key id is the key's own hash
                }

                using var insert = GatewayStore.Command(connection, tx, "INSERT INTO license_keys (kid, public_key, added_at) VALUES ($kid, $key, $now) ON CONFLICT (kid) DO NOTHING;");
                insert.Parameters.AddWithValue("$kid", k.Kid);
                insert.Parameters.AddWithValue("$key", key);
                insert.Parameters.AddWithValue("$now", LicenseProtocol.Iso(time.GetUtcNow()));
                insert.ExecuteNonQuery();
            }

            tx.Commit();
        }
    }

    public enum Outcome
    {
        Accepted,
        Unchanged,
        Rejected,
    }

    /// <summary>Verifies and stores a license from the cloud; applies its device revocations. Rejections keep the current license.</summary>
    public Outcome Receive(SignedLicense license, string? gatewayId)
    {
        ArgumentNullException.ThrowIfNull(license);
        var identity = store.GetIdentity();
        var payload = Verify(license);
        string? problem = payload is null ? "signature invalide ou clé inconnue"
            : payload.GatewayId != gatewayId || payload.BranchId != identity?.BranchId ? "licence émise pour une autre passerelle"
            : null;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var current = Read(connection, tx);
            if (problem is null && payload is not null)
            {
                var issued = LicenseProtocol.Parse(payload.IssuedAt);
                if (payload.Serial < current.Serial || payload.Serial == current.Serial && current.IssuedAt is { } prev && issued < LicenseProtocol.Parse(prev))
                {
                    problem = $"licence plus ancienne que celle en vigueur (n° {payload.Serial} < {current.Serial})";
                }
            }

            if (problem is not null)
            {
                using var err = GatewayStore.Command(connection, tx, "UPDATE license_state SET last_error = $e WHERE id = 1;");
                err.Parameters.AddWithValue("$e", problem);
                err.ExecuteNonQuery();
                tx.Commit();
                LogRejected(logger, problem);
                return Outcome.Rejected;
            }

            var p = payload!;
            var now = LocalNow();
            var issuedAt = LicenseProtocol.Parse(p.IssuedAt);
            var high = Max(LicenseProtocol.Parse(current.HighWater), issuedAt);
            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE license_state SET kid = $kid, payload = $payload, signature = $sig, serial = $serial, issued_at = $issued, received_at = $now,
                    skew_ms = $skew, high_water = $high, last_error = NULL WHERE id = 1;
                """))
            {
                update.Parameters.AddWithValue("$kid", license.Kid);
                update.Parameters.AddWithValue("$payload", license.Payload);
                update.Parameters.AddWithValue("$sig", license.Signature);
                update.Parameters.AddWithValue("$serial", p.Serial);
                update.Parameters.AddWithValue("$issued", p.IssuedAt);
                update.Parameters.AddWithValue("$now", LicenseProtocol.Iso(now));
                update.Parameters.AddWithValue("$skew", (long)(issuedAt - now).TotalMilliseconds);
                update.Parameters.AddWithValue("$high", LicenseProtocol.Iso(high));
                update.ExecuteNonQuery();
            }

            // Devices revoked from the dashboard or by the platform: blocked on this branch now (tills and waiter phones).
            foreach (var id in p.RevokedTerminals)
            {
                using var revoke = GatewayStore.Command(connection, tx, "UPDATE terminals SET status = 'revoked', revoked_at = $now WHERE id = $id AND status = 'active';");
                revoke.Parameters.AddWithValue("$id", id);
                revoke.Parameters.AddWithValue("$now", LicenseProtocol.Iso(now));
                if (revoke.ExecuteNonQuery() > 0)
                {
                    LogRevoked(logger, id);
                }
            }

            tx.Commit();
            var changed = p.Serial != current.Serial;
            if (changed)
            {
                LogAccepted(logger, p.Serial, p.Status, p.ValidUntil);
            }

            return changed ? Outcome.Accepted : Outcome.Unchanged;
        }
    }

    private LicensePayload? Verify(SignedLicense license)
    {
        byte[]? key = null;
        using (var connection = store.Database.OpenConnection())
        using (var q = GatewayStore.Command(connection, null, "SELECT public_key FROM license_keys WHERE kid = $kid;"))
        {
            q.Parameters.AddWithValue("$kid", license.Kid);
            key = q.ExecuteScalar() as byte[];
        }

        return key is null ? null : LicenseProtocol.Verify(license, key);
    }

    // ------------------------------------------------------------------------------------------------ evaluation

    public LicenseStatus Status()
    {
        State s;
        using (var connection = store.Database.OpenConnection())
        {
            s = Read(connection, null);
        }

        var now = Trusted(s, out var rollback);
        LicensePayload? p = null;
        if (s.Payload is not null && s.Signature is not null && s.Kid is not null)
        {
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s.Kid + "\n" + s.Payload + "\n" + s.Signature)));
            lock (_lock)
            {
                if (_verified.Hash != hash)
                {
                    // Verified again from the database on every change: a license edited on disk is not honoured.
                    _verified = (hash, Verify(new SignedLicense(s.Kid, s.Payload, s.Signature)));
                }

                p = _verified.Payload;
            }
        }

        if (p is null)
        {
            var until = LicenseProtocol.Parse(s.BootstrapSince) + Bootstrap;
            var tampered = s.Payload is not null;
            var ok = !tampered && now < until;
            return new LicenseStatus(tampered ? "invalid" : ok ? "pending" : "unlicensed",
                tampered ? "Licence invalide" : ok ? "Activation en cours" : "Activation requise",
                tampered ? "La licence enregistrée sur la caisse principale est altérée. Reconnectez-la à Internet pour récupérer la licence du cloud."
                : ok ? $"Licence pas encore reçue du cloud · ventes autorisées jusqu’au {Day(until)}."
                : "Aucune licence reçue du cloud. Reliez la caisse principale à votre compte (code d’activation) pour reprendre les ventes.",
                ok, null, null, null, null, null, int.MaxValue, int.MaxValue, Features.All, rollback);
        }

        var validUntil = LicenseProtocol.Parse(p.ValidUntil);
        var verifyBy = LicenseProtocol.Parse(p.VerifyBy);
        var periodEnd = LicenseProtocol.Parse(p.PeriodEnd);
        var issued = LicenseProtocol.Parse(p.IssuedAt);
        string state, label, detail;
        var canSell = true;
        if (p.Status == SubscriptionStates.Suspended)
        {
            (state, label, detail, canSell) = ("suspended", "Abonnement suspendu", "Prise de commande suspendue. Historique, rapports et clôture restent accessibles selon vos droits.", false);
        }
        else if (now >= validUntil)
        {
            (state, label, detail, canSell) = ("expired", "Abonnement expiré", $"Expiré le {Day(validUntil)} · ventes suspendues, historique accessible", false);
        }
        else if (now >= verifyBy)
        {
            (state, label, detail, canSell) = ("expired", "Vérification requise",
                $"Abonnement non vérifié depuis le {Day(issued)} · reconnectez la caisse principale à Internet pour reprendre les ventes", false);
        }
        else if (p.Status == SubscriptionStates.Grace)
        {
            (state, label, detail) = ("grace", "Période de grâce", $"Paiement attendu · utilisation autorisée jusqu’au {Day(validUntil)}");
        }
        else if (now - issued > Fresh)
        {
            (state, label, detail) = ("grace", "Période de grâce", $"Vérification impossible hors ligne · utilisation autorisée jusqu’au {Day(Min(verifyBy, validUntil))}");
        }
        else if ((periodEnd - now).TotalDays <= p.WarnDays)
        {
            (state, label, detail) = ("renew", "À renouveler", $"Renouvellement le {Day(periodEnd)} · vérifiez le règlement dans votre espace client");
        }
        else
        {
            (state, label, detail) = ("ok", p.Status == SubscriptionStates.Trial ? "Essai" : "Actif", $"{p.PlanName} · jusqu’au {Day(periodEnd)}");
        }

        return new LicenseStatus(state, label, detail, canSell, p.Plan, p.PlanName, p.ValidUntil, p.VerifyBy, s.ReceivedAt, p.TerminalLimit, p.WaiterLimit, p.Features, rollback);
    }

    /// <summary>New sales only: refused (403 subscription_expired) when the subscription no longer allows them.</summary>
    public void EnsureCanSell()
    {
        var st = Status();
        if (!st.CanSell)
        {
            throw new GatewayException(403, "subscription_expired", $"{st.Label} : prise de commande suspendue. {st.Detail}. Les commandes ouvertes peuvent être encaissées ; historique, rapports et clôture restent accessibles.");
        }
    }

    public void EnsureFeature(string feature)
    {
        var st = Status();
        if (!st.CanSell)
        {
            EnsureCanSell();
        }

        if (!st.Features.Contains(feature, StringComparer.Ordinal))
        {
            throw new GatewayException(403, "feature_unavailable", $"« {Features.Label(feature)} » n’est pas inclus dans votre formule {st.PlanName}.");
        }
    }

    /// <summary>Inside the enrolment / pairing transaction: one more device of this kind within the plan's limit.</summary>
    public void EnsureDeviceSlot(SqliteConnection connection, SqliteTransaction tx, string kind)
    {
        var st = Status();
        if (!st.CanSell)
        {
            EnsureCanSell();
        }

        if (kind == "waiter" && !st.Features.Contains(Features.WaiterApp, StringComparer.Ordinal))
        {
            throw new GatewayException(403, "feature_unavailable", $"L’application serveur n’est pas incluse dans votre formule {st.PlanName}.");
        }

        using var count = GatewayStore.Command(connection, tx, "SELECT COUNT(*) FROM terminals WHERE status = 'active' AND kind = $kind AND id <> $qr;");
        count.Parameters.AddWithValue("$kind", kind);
        count.Parameters.AddWithValue("$qr", QrService.TerminalId);
        var used = Convert.ToInt32(count.ExecuteScalar(), CultureInfo.InvariantCulture);
        var limit = kind == "waiter" ? st.WaiterLimit : st.TerminalLimit;
        if (used >= limit)
        {
            throw new GatewayException(403, "terminal_limit", kind == "waiter"
                ? $"Votre formule comprend {limit} téléphone(s) serveur par établissement, tous utilisés. Révoquez un appareil ou ajoutez-en depuis Abonnement."
                : $"Votre formule comprend {limit} caisse(s) par établissement, toutes utilisées. Révoquez une caisse ou ajoutez-en depuis Abonnement.");
        }
    }

    public string? LastError()
    {
        using var connection = store.Database.OpenConnection();
        return Read(connection, null).LastError;
    }

    // ------------------------------------------------------------------------------------------------ licensing clock

    private DateTimeOffset LocalNow() => time.GetUtcNow() + ClockOffset;

    /// <summary>max(local + skew, high water); the high water is persisted as time passes (a reboot keeps it).</summary>
    /// <summary>
    /// max(local + skew, high water). Never writes: it runs inside order and enrolment transactions (a write on another
    /// connection would wait for them). The high water is raised in memory here and persisted by <see cref="PersistClock"/>.
    /// </summary>
    private DateTimeOffset Trusted(State s, out bool rollback)
    {
        var local = LocalNow() + TimeSpan.FromMilliseconds(s.SkewMs);
        var high = Max(LicenseProtocol.Parse(s.HighWater), _highWater);
        rollback = local < high - RollbackTolerance;
        var now = Max(local, high);
        lock (_lock)
        {
            if (now > _highWater)
            {
                _highWater = now;
            }
        }

        return now;
    }

    private DateTimeOffset _highWater = DateTimeOffset.MinValue;
    private DateTimeOffset _persisted = DateTimeOffset.MinValue;

    /// <summary>Persists the licensing clock's high water (sync worker loop, outside any transaction); a restart keeps it.</summary>
    public void PersistClock()
    {
        State s;
        using (var connection = store.Database.OpenConnection())
        {
            s = Read(connection, null);
        }

        var now = Trusted(s, out _);
        if (now < _persisted + HighWaterStep)
        {
            return;
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var update = GatewayStore.Command(connection, null, "UPDATE license_state SET high_water = $t WHERE id = 1 AND high_water < $t;");
            update.Parameters.AddWithValue("$t", LicenseProtocol.Iso(now));
            update.ExecuteNonQuery();
        }

        _persisted = now;
    }

    private static State Read(SqliteConnection connection, SqliteTransaction? tx)
    {
        using var q = GatewayStore.Command(connection, tx, "SELECT kid, payload, signature, serial, issued_at, received_at, skew_ms, high_water, bootstrap_since, last_error FROM license_state WHERE id = 1;");
        using var r = q.ExecuteReader();
        r.Read();
        return new State(r.IsDBNull(0) ? null : r.GetString(0), r.IsDBNull(1) ? null : r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2), r.GetInt64(3),
            r.IsDBNull(4) ? null : r.GetString(4), r.IsDBNull(5) ? null : r.GetString(5), r.GetInt64(6), r.GetString(7), r.GetString(8), r.IsDBNull(9) ? null : r.GetString(9));
    }

    private static DateTimeOffset Max(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;

    private static DateTimeOffset Min(DateTimeOffset a, DateTimeOffset b) => a < b ? a : b;

    private static string Day(DateTimeOffset t) => t.ToOffset(TimeSpan.FromHours(1)).ToString("d MMMM yyyy", CultureInfo.GetCultureInfo("fr-FR"));

    public static string Json(LicenseStatus s) => JsonSerializer.Serialize(s, GatewayProtocol.Json);

    [LoggerMessage(Level = LogLevel.Information, Message = "License {Serial} accepted: {Status} until {ValidUntil}")]
    private static partial void LogAccepted(ILogger logger, long serial, string status, string validUntil);

    [LoggerMessage(Level = LogLevel.Warning, Message = "License rejected: {Reason}")]
    private static partial void LogRejected(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "Device {TerminalId} revoked by the cloud license")]
    private static partial void LogRevoked(ILogger logger, string terminalId);
}
