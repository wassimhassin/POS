using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Channels;
using Microsoft.Data.Sqlite;

namespace Pos.Gateway;

public sealed record WaiterDevice(string Id, string Name, string CreatedAt, string? PairedAt, string? LastSeenAt, string? RevokedAt);

/// <summary>
/// Phase 2.4E (doc 26): waiter phones. A phone is a browser on the branch LAN, paired once with a single-use code
/// (10 minutes) issued on the gateway's PC. It then holds a random device secret in an HttpOnly cookie (only hashes are
/// stored) and is registered as a terminal of kind "waiter", so the orders it creates reference it like any till. It can
/// never sign in as a till (it has no key pair) and works only with a staff member signed in by PIN. Revoking it cuts it
/// off immediately (the terminal is revoked too, which also ends its operator session).
/// </summary>
public sealed class WaiterService(GatewayStore store, TimeProvider time)
{
    public const string CookieName = "pos_waiter";
    public const string OperatorCookieName = "pos_waiter_op";
    public const string CsrfHeader = "X-Waiter-Request";
    public const string CookiePath = "/waiter";
    public static readonly TimeSpan PairingLifetime = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan DeviceLifetime = TimeSpan.FromDays(180);

    /// <summary>A phone left untouched this long is locked by the gateway (the screen itself locks after 5 minutes).</summary>
    public static readonly TimeSpan IdleLock = TimeSpan.FromMinutes(15);

    private const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private readonly ConcurrentDictionary<string, DateTimeOffset> _activity = new(StringComparer.Ordinal);

    /// <summary>Declares a phone and returns its single-use pairing code (shown once, never stored in clear).</summary>
    public (WaiterDevice Device, string Code, DateTimeOffset ExpiresAt) Create(string name)
    {
        var clean = (name ?? "").Trim();
        if (clean.Length is < 1 or > 40 || clean.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_name", "Nom d'appareil requis (40 caractères maximum).");
        }

        var code = string.Concat(Enumerable.Range(0, 8).Select(_ => CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)]));
        var id = Guid.NewGuid().ToString("D");
        var now = time.GetUtcNow();
        var expires = now.Add(PairingLifetime);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var insert = GatewayStore.Command(connection, null, """
                INSERT INTO waiter_devices (id, name, pairing_hash, pairing_expires_at, created_at) VALUES ($id, $name, $hash, $expires, $now);
                """);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$name", clean);
            insert.Parameters.AddWithValue("$hash", Hash("pair", code));
            insert.Parameters.AddWithValue("$expires", Iso(expires));
            insert.Parameters.AddWithValue("$now", Iso(now));
            insert.ExecuteNonQuery();
        }

        return (Get(id)!, $"{code[..4]}-{code[4..]}", expires);
    }

    /// <summary>Exchanges a pairing code for the device secret and registers the phone as a waiter terminal, atomically.</summary>
    public (WaiterDevice Device, string Token) Pair(string code)
    {
        var normalized = new string((code ?? "").Where(char.IsAsciiLetterOrDigit).Select(char.ToUpperInvariant).ToArray());
        if (normalized.Length != 8)
        {
            throw Invalid();
        }

        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        var identity = store.GetIdentity() ?? throw new InvalidOperationException("Gateway not initialized.");
        string id;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var now = Iso(time.GetUtcNow());
            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE waiter_devices SET pairing_hash = NULL, pairing_expires_at = NULL, token_hash = $token, paired_at = $now, last_seen_at = $now
                WHERE pairing_hash = $hash AND pairing_expires_at > $now AND revoked_at IS NULL
                RETURNING id;
                """))
            {
                update.Parameters.AddWithValue("$hash", Hash("pair", normalized));
                update.Parameters.AddWithValue("$token", Hash("device", token));
                update.Parameters.AddWithValue("$now", now);
                id = update.ExecuteScalar() as string ?? throw Invalid();
            }

            store.DeviceGuard?.Invoke(connection, tx, "waiter"); // Phase 2.5: plan feature and phones per branch
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO terminals (id, branch_id, name, public_key, status, enrolled_at, kind)
                SELECT id, $branch, name, X'', 'active', $now, 'waiter' FROM waiter_devices WHERE id = $id;
                """))
            {
                insert.Parameters.AddWithValue("$id", id);
                insert.Parameters.AddWithValue("$branch", identity.BranchId);
                insert.Parameters.AddWithValue("$now", now);
                insert.ExecuteNonQuery();
            }

            tx.Commit();
        }

        return (Get(id)!, token);
    }

    /// <summary>The terminal session of the paired, non-revoked phone holding this secret, or null.</summary>
    public (WaiterDevice Device, TerminalSession Session)? Authenticate(string? token)
    {
        if (token is not { Length: 43 })
        {
            return null;
        }

        var now = time.GetUtcNow();
        var identity = store.GetIdentity();
        if (identity is null)
        {
            return null;
        }

        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null, """
            SELECT w.id, w.name, w.created_at, w.paired_at, w.last_seen_at, w.revoked_at FROM waiter_devices w
            JOIN terminals t ON t.id = w.id AND t.kind = 'waiter' AND t.status = 'active'
            WHERE w.token_hash = $hash AND w.revoked_at IS NULL AND w.paired_at > $oldest;
            """);
        query.Parameters.AddWithValue("$hash", Hash("device", token));
        query.Parameters.AddWithValue("$oldest", Iso(now - DeviceLifetime));
        var device = Read(query).SingleOrDefault();
        if (device is null)
        {
            return null;
        }

        if (device.LastSeenAt is null || DateTimeOffset.Parse(device.LastSeenAt, CultureInfo.InvariantCulture) < now.AddMinutes(-1))
        {
            lock (store.WriteLock)
            {
                using var seen = GatewayStore.Command(connection, null, """
                    UPDATE waiter_devices SET last_seen_at = $now WHERE id = $id;
                    UPDATE terminals SET last_seen_at = $now WHERE id = $id;
                    """);
                seen.Parameters.AddWithValue("$id", device.Id);
                seen.Parameters.AddWithValue("$now", Iso(now));
                seen.ExecuteNonQuery();
            }
        }

        return (device, new TerminalSession(device.Id, device.Name, identity.BranchId, now + TimeSpan.FromMinutes(5)));
    }

    /// <summary>Records activity; true when the phone stayed idle past <see cref="IdleLock"/> (its operator must sign in again).</summary>
    public bool TouchIdle(string deviceId)
    {
        var now = time.GetUtcNow();
        var idle = _activity.TryGetValue(deviceId, out var last) && now - last > IdleLock;
        _activity[deviceId] = now;
        return idle;
    }

    public void ForgetActivity(string deviceId) => _activity.TryRemove(deviceId, out _);

    public bool Revoke(string id)
    {
        bool revoked;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            using var update = GatewayStore.Command(connection, tx, """
                UPDATE waiter_devices SET revoked_at = $now, token_hash = NULL, pairing_hash = NULL WHERE id = $id AND revoked_at IS NULL;
                """);
            update.Parameters.AddWithValue("$id", id);
            update.Parameters.AddWithValue("$now", Iso(time.GetUtcNow()));
            revoked = update.ExecuteNonQuery() == 1;
            using var terminal = GatewayStore.Command(connection, tx, """
                UPDATE terminals SET status = 'revoked', revoked_at = $now WHERE id = $id AND kind = 'waiter' AND status = 'active';
                """);
            terminal.Parameters.AddWithValue("$id", id);
            terminal.Parameters.AddWithValue("$now", Iso(time.GetUtcNow()));
            terminal.ExecuteNonQuery();
            tx.Commit();
        }

        ForgetActivity(id);
        return revoked;
    }

    public IReadOnlyList<WaiterDevice> List()
    {
        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null,
            "SELECT id, name, created_at, paired_at, last_seen_at, revoked_at FROM waiter_devices ORDER BY created_at;");
        return Read(query);
    }

    public WaiterDevice? Get(string id)
    {
        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null,
            "SELECT id, name, created_at, paired_at, last_seen_at, revoked_at FROM waiter_devices WHERE id = $id;");
        query.Parameters.AddWithValue("$id", id);
        return Read(query).SingleOrDefault();
    }

    private static List<WaiterDevice> Read(SqliteCommand query)
    {
        using var reader = query.ExecuteReader();
        var list = new List<WaiterDevice>();
        while (reader.Read())
        {
            string? S(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            list.Add(new WaiterDevice(reader.GetString(0), reader.GetString(1), reader.GetString(2), S(3), S(4), S(5)));
        }

        return list;
    }

    private static string Hash(string purpose, string secret) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pos-waiter-{purpose}\n{secret}")));

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string Iso(DateTimeOffset at) => at.ToString("O", CultureInfo.InvariantCulture);

    private static GatewayException Invalid() => new(403, "pairing_invalid", "Code d'appairage invalide, expiré ou déjà utilisé.");
}

/// <summary>
/// Wakes the waiter phones' event streams: "orders" when an order, the floor plan, the catalog or the staff changed (the
/// phone reloads its state), "prep" when preparation progressed (with the orders concerned, for "ready" notifications).
/// </summary>
public sealed class WaiterEvents
{
    private readonly ConcurrentDictionary<Guid, Channel<string>> _streams = new();
    private long _sequence;

    public int Count => _streams.Count;

    public long Sequence => Interlocked.Read(ref _sequence);

    public (Guid Id, ChannelReader<string> Reader) Subscribe()
    {
        var channel = Channel.CreateBounded<string>(new BoundedChannelOptions(32) { FullMode = BoundedChannelFullMode.DropOldest });
        var id = Guid.NewGuid();
        _streams[id] = channel;
        return (id, channel.Reader);
    }

    public void Unsubscribe(Guid id) => _streams.TryRemove(id, out _);

    /// <summary>Queues one server-sent event (<paramref name="name"/>: orders, prep, staff) to every connected phone.</summary>
    public void Publish(string name)
    {
        var message = $"event: {name}\ndata: {Interlocked.Increment(ref _sequence)}\n\n";
        foreach (var channel in _streams.Values)
        {
            channel.Writer.TryWrite(message);
        }
    }
}
