using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Extensions.FileProviders;
using Pos.Core.Gateway;

namespace Pos.Gateway;

public sealed record KdsDevice(string Id, string Name, IReadOnlyList<string> Stations, string CreatedAt, string? PairedAt, string? LastSeenAt, string? RevokedAt);

/// <summary>
/// Phase 2.4D (doc 25): kitchen displays. A display is a browser on the branch LAN, paired once with a single-use code
/// (10 minutes) issued on the gateway's PC; it then holds a random device secret in an HttpOnly cookie. Only hashes are
/// stored. A display sees and moves the tickets of its own stations only; revoking it cuts it off immediately.
/// </summary>
public sealed class KdsService(GatewayStore store, TimeProvider time)
{
    public const string CookieName = "pos_kds";
    public const string CsrfHeader = "X-KDS-Request";
    public static readonly TimeSpan PairingLifetime = TimeSpan.FromMinutes(10);

    /// <summary>Phase 2.5 (doc 30): set by the host to the license's feature check (one gateway per process).</summary>
    public static Action<string>? FeatureGuard { get; set; }
    public static readonly TimeSpan DeviceLifetime = TimeSpan.FromDays(180);
    private const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    /// <summary>Delay thresholds per station (minutes): late beyond, warning at 75 %.</summary>
    public static readonly IReadOnlyDictionary<string, int> DelayMinutes = new Dictionary<string, int>(StringComparer.Ordinal)
    {
        ["kitchen"] = 15,
        ["bar"] = 6,
        ["counter"] = 6,
    };

    public static readonly IReadOnlyList<string> Stations = ["kitchen", "bar", "counter"];

    /// <summary>Declares a display and returns its single-use pairing code (shown once, never stored in clear).</summary>
    public (KdsDevice Device, string Code, DateTimeOffset ExpiresAt) Create(string name, IReadOnlyList<string> stations)
    {
        var clean = (name ?? "").Trim();
        if (clean.Length is < 1 or > 40 || clean.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_name", "Nom d'écran requis (40 caractères maximum).");
        }

        var list = (stations ?? []).Distinct(StringComparer.Ordinal).ToList();
        if (list.Count == 0 || list.Any(s => !Stations.Contains(s)))
        {
            throw new GatewayException(400, "invalid_stations", "Postes : kitchen, bar, counter (au moins un).");
        }

        var code = string.Concat(Enumerable.Range(0, 8).Select(_ => CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)]));
        var id = Guid.NewGuid().ToString("D");
        var now = time.GetUtcNow();
        var expires = now.Add(PairingLifetime);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var insert = GatewayStore.Command(connection, null, """
                INSERT INTO kds_devices (id, name, stations, pairing_hash, pairing_expires_at, created_at) VALUES ($id, $name, $stations, $hash, $expires, $now);
                """);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$name", clean);
            insert.Parameters.AddWithValue("$stations", JsonSerializer.Serialize(Stations.Where(list.Contains).ToList()));
            insert.Parameters.AddWithValue("$hash", Hash("pair", code));
            insert.Parameters.AddWithValue("$expires", Iso(expires));
            insert.Parameters.AddWithValue("$now", Iso(now));
            insert.ExecuteNonQuery();
        }

        return (Get(id)!, $"{code[..4]}-{code[4..]}", expires);
    }

    /// <summary>Exchanges a pairing code for the device secret. The code works once, before it expires.</summary>
    public (KdsDevice Device, string Token) Pair(string code)
    {
        var normalized = new string((code ?? "").Where(char.IsAsciiLetterOrDigit).Select(char.ToUpperInvariant).ToArray());
        if (normalized.Length != 8)
        {
            throw Invalid();
        }

        FeatureGuard?.Invoke(Pos.Sync.Features.Kds); // Phase 2.5: kitchen and bar displays are a plan feature
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        string id;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var update = GatewayStore.Command(connection, null, """
                UPDATE kds_devices SET pairing_hash = NULL, pairing_expires_at = NULL, token_hash = $token, paired_at = $now, last_seen_at = $now
                WHERE pairing_hash = $hash AND pairing_expires_at > $now AND revoked_at IS NULL
                RETURNING id;
                """);
            update.Parameters.AddWithValue("$hash", Hash("pair", normalized));
            update.Parameters.AddWithValue("$token", Hash("device", token));
            update.Parameters.AddWithValue("$now", Iso(time.GetUtcNow()));
            id = update.ExecuteScalar() as string ?? throw Invalid();
        }

        return (Get(id)!, token);
    }

    /// <summary>The paired, non-revoked display holding this secret (last seen refreshed at most once a minute).</summary>
    public KdsDevice? Authenticate(string? token)
    {
        if (token is not { Length: 43 })
        {
            return null;
        }

        var now = time.GetUtcNow();
        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null, """
            SELECT id, name, stations, created_at, paired_at, last_seen_at, revoked_at FROM kds_devices
            WHERE token_hash = $hash AND revoked_at IS NULL AND paired_at > $oldest;
            """);
        query.Parameters.AddWithValue("$hash", Hash("device", token));
        query.Parameters.AddWithValue("$oldest", Iso(now - DeviceLifetime));
        var device = Read(query).SingleOrDefault();
        if (device is not null && (device.LastSeenAt is null || DateTimeOffset.Parse(device.LastSeenAt, CultureInfo.InvariantCulture) < now.AddMinutes(-1)))
        {
            lock (store.WriteLock)
            {
                using var seen = GatewayStore.Command(connection, null, "UPDATE kds_devices SET last_seen_at = $now WHERE id = $id;");
                seen.Parameters.AddWithValue("$id", device.Id);
                seen.Parameters.AddWithValue("$now", Iso(now));
                seen.ExecuteNonQuery();
            }
        }

        return device;
    }

    public bool Revoke(string id)
    {
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var update = GatewayStore.Command(connection, null, """
                UPDATE kds_devices SET revoked_at = $now, token_hash = NULL, pairing_hash = NULL WHERE id = $id AND revoked_at IS NULL;
                """);
            update.Parameters.AddWithValue("$id", id);
            update.Parameters.AddWithValue("$now", Iso(time.GetUtcNow()));
            return update.ExecuteNonQuery() == 1;
        }
    }

    public IReadOnlyList<KdsDevice> List()
    {
        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null,
            "SELECT id, name, stations, created_at, paired_at, last_seen_at, revoked_at FROM kds_devices ORDER BY created_at;");
        return Read(query);
    }

    public KdsDevice? Get(string id)
    {
        using var connection = store.Database.OpenConnection();
        using var query = GatewayStore.Command(connection, null,
            "SELECT id, name, stations, created_at, paired_at, last_seen_at, revoked_at FROM kds_devices WHERE id = $id;");
        query.Parameters.AddWithValue("$id", id);
        return Read(query).SingleOrDefault();
    }

    private static List<KdsDevice> Read(Microsoft.Data.Sqlite.SqliteCommand query)
    {
        using var reader = query.ExecuteReader();
        var list = new List<KdsDevice>();
        while (reader.Read())
        {
            string? S(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            list.Add(new KdsDevice(reader.GetString(0), reader.GetString(1), JsonSerializer.Deserialize<List<string>>(reader.GetString(2)) ?? [],
                reader.GetString(3), S(4), S(5), S(6)));
        }

        return list;
    }

    private static string Hash(string purpose, string secret) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pos-kds-{purpose}\n{secret}")));

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string Iso(DateTimeOffset at) => at.ToString("O", CultureInfo.InvariantCulture);

    private static GatewayException Invalid() => new(403, "pairing_invalid", "Code d'appairage invalide, expiré ou déjà utilisé.");
}

/// <summary>Wakes the kitchen displays' event streams when preparation changes (a hint: they reload their tickets).</summary>
public sealed class KdsEvents
{
    private readonly ConcurrentDictionary<Guid, Channel<long>> _streams = new();

    public int Count => _streams.Count;

    public (Guid Id, ChannelReader<long> Reader) Subscribe()
    {
        var channel = Channel.CreateBounded<long>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropOldest });
        var id = Guid.NewGuid();
        _streams[id] = channel;
        return (id, channel.Reader);
    }

    public void Unsubscribe(Guid id) => _streams.TryRemove(id, out _);

    public void Publish(long revision)
    {
        foreach (var channel in _streams.Values)
        {
            channel.Writer.TryWrite(revision);
        }
    }
}

/// <summary>The kitchen display's HTTP surface: static app under /kds/, JSON API under /kds/api (cookie-authenticated).</summary>
public static class KdsApi
{
    public const string PairRateLimit = "kds-pair";
    public const string ApiRateLimit = "kds-api";

    /// <summary>Content-Security-Policy of the display app: nothing but its own origin.</summary>
    public const string Csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; "
        + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    public static string AppDirectory => Path.Combine(AppContext.BaseDirectory, "kds");

    /// <summary>Static files (before authentication: the app itself holds no data).</summary>
    public static void UseStatic(WebApplication app) => ServeApp(app, "/kds", AppDirectory, Csp);

    /// <summary>
    /// Serves a browser app built by apps/pos-web under <paramref name="path"/> (the kitchen display; Phase 2.4E: the waiter
    /// app) with its Content-Security-Policy; html is never cached, hashed assets are immutable.
    /// </summary>
    internal static void ServeApp(WebApplication app, string path, string directory, string csp)
    {
        if (!Directory.Exists(directory))
        {
            return;
        }

        // "/kds" → "/kds/" (a middleware, not an endpoint: a matched endpoint would turn the static files off).
        app.Use((http, next) =>
        {
            if (string.Equals(http.Request.Path.Value, path, StringComparison.OrdinalIgnoreCase) && HttpMethods.IsGet(http.Request.Method))
            {
                http.Response.Redirect(path + "/");
                return Task.CompletedTask;
            }

            return next(http);
        });
        var files = new PhysicalFileProvider(directory);
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files, RequestPath = path });
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = files,
            RequestPath = path,
            ContentTypeProvider = ContentTypes,
            OnPrepareResponse = ctx =>
            {
                var h = ctx.Context.Response.Headers;
                h.ContentSecurityPolicy = csp;
                h.XContentTypeOptions = "nosniff";
                h.XFrameOptions = "DENY";
                h["Referrer-Policy"] = "no-referrer";
                var name = ctx.File.Name;
                h.CacheControl = name.EndsWith(".html", StringComparison.Ordinal) || name.EndsWith(".webmanifest", StringComparison.Ordinal) || name == "sw.js"
                    ? "no-store"
                    : "public, max-age=31536000, immutable";
            },
        });
    }

    private static readonly Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider ContentTypes = new()
    {
        Mappings = { [".webmanifest"] = "application/manifest+json" },
    };

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/kds/api").AllowAnonymous().RequireRateLimiting(ApiRateLimit).AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            http.Response.Headers.CacheControl = "no-store";
            if (!HttpMethods.IsGet(http.Request.Method))
            {
                // CSRF: the cookie is SameSite=Strict, and every change also needs a header a cross-site form cannot set.
                var origin = http.Request.Headers.Origin.ToString();
                if (http.Request.Headers[KdsService.CsrfHeader] != "1"
                    || origin.Length > 0 && !string.Equals(origin, $"{http.Request.Scheme}://{http.Request.Host}", StringComparison.OrdinalIgnoreCase))
                {
                    throw new GatewayException(403, "csrf", "Requête refusée.");
                }
            }

            return await next(context);
        });

        api.MapPost("/pair", (KdsPairRequest request, HttpContext http, KdsService kds) =>
        {
            var (device, token) = kds.Pair(request.Code);
            http.Response.Cookies.Append(KdsService.CookieName, token, new CookieOptions
            {
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                Path = "/kds",
                MaxAge = KdsService.DeviceLifetime,
                IsEssential = true,
            });
            return Session(device, http.RequestServices.GetRequiredService<GatewayStore>());
        }).RequireRateLimiting(PairRateLimit);

        api.MapGet("/session", (HttpContext http, KdsService kds, GatewayStore store) => Session(Device(http, kds), store));

        api.MapPost("/logout", (HttpContext http, KdsService kds) =>
        {
            var device = Device(http, kds);
            kds.Revoke(device.Id);
            http.Response.Cookies.Delete(KdsService.CookieName, new CookieOptions { Path = "/kds", Secure = true, SameSite = SameSiteMode.Strict });
            return Results.NoContent();
        });

        api.MapGet("/tickets", (string? station, HttpContext http, KdsService kds, PrepService prep, GatewayStore store) =>
        {
            var device = Device(http, kds);
            var stations = station is null ? device.Stations : device.Stations.Where(s => s == station).ToList();
            var revision = prep.Revision();
            return new KdsTicketsResponse(revision, store.Now(), prep.List(stations));
        });

        api.MapPost("/tickets/{ticketId}/status", (string ticketId, PrepStatusRequest request, HttpContext http, KdsService kds, PrepService prep) =>
        {
            var device = Device(http, kds);
            return prep.SetStatus(new PrepActor(PrepActor.Kds, device.Id, device.Name), ticketId, request, device.Stations);
        });

        // Server-sent events: one line per preparation change (the display reloads), a comment every 15 s keeps the link.
        api.MapGet("/events", async (HttpContext http, KdsService kds, KdsEvents events, PrepService prep) =>
        {
            var device = Device(http, kds);
            http.Response.Headers.ContentType = "text/event-stream";
            http.Response.Headers["X-Accel-Buffering"] = "no";
            var (id, reader) = events.Subscribe();
            try
            {
                await http.Response.WriteAsync($"retry: 2000\nevent: prep\ndata: {prep.Revision()}\n\n", http.RequestAborted);
                await http.Response.Body.FlushAsync(http.RequestAborted);
                while (!http.RequestAborted.IsCancellationRequested)
                {
                    using var wait = CancellationTokenSource.CreateLinkedTokenSource(http.RequestAborted);
                    wait.CancelAfter(TimeSpan.FromSeconds(15));
                    string message;
                    try
                    {
                        message = $"event: prep\ndata: {await reader.ReadAsync(wait.Token)}\n\n";
                    }
                    catch (OperationCanceledException) when (!http.RequestAborted.IsCancellationRequested)
                    {
                        if (kds.Authenticate(http.Request.Cookies[KdsService.CookieName]) is null)
                        {
                            return; // revoked meanwhile
                        }

                        message = ": keep-alive\n\n";
                    }

                    await http.Response.WriteAsync(message, http.RequestAborted);
                    await http.Response.Body.FlushAsync(http.RequestAborted);
                }
            }
            catch (OperationCanceledException)
            {
                // the display went away
            }
            finally
            {
                events.Unsubscribe(id);
            }
        });
    }

    private static KdsDevice Device(HttpContext http, KdsService kds) =>
        kds.Authenticate(http.Request.Cookies[KdsService.CookieName])
        ?? throw new GatewayException(401, "kds_unpaired", "Écran non appairé : saisissez le code donné par la passerelle.");

    private static KdsSessionResponse Session(KdsDevice device, GatewayStore store) =>
        new(device.Id, device.Name, device.Stations, store.GetIdentity()!.BranchName, KdsService.DelayMinutes);
}
