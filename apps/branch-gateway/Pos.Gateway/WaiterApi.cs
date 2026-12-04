using System.Net;
using Pos.Core.Gateway;

namespace Pos.Gateway;

public sealed record WaiterPairRequest(string Code);

public sealed record WaiterSessionResponse(string DeviceId, string DeviceName, string BranchName, bool StaffRequired, int PinLength,
    OperatorInfo? Operator, int LockAfterSeconds, string ServerTime);

public sealed record WaiterStateResponse(long Position, string ServerTime, IReadOnlyList<SharedOrder> Orders, FloorLayout Floor);

public sealed record WaiterBillRequest(string OperationId, long ExpectedVersion, bool Print);

public sealed record WaiterBillResponse(SharedOrder Order, bool Printed, string? PrinterName);

public sealed record WaiterServedRequest(string OperationId);

/// <summary>
/// Phase 2.4E (doc 26): the waiter app's HTTP surface. The app (static, no data) is served under /waiter/; its JSON API
/// under /waiter/api is a whitelist of the branch API (no payment, cash, refund, printer or floor-plan change) reached with
/// two HttpOnly cookies: the phone's device secret and the signed-in staff member's session. Every order operation goes
/// through the same services, permissions and idempotency as the tills. A plain-HTTP trust port only hands out the
/// public local authority (certificate, iOS profile, instructions): no app, no API, no cookie.
/// </summary>
public static class WaiterApi
{
    public const string PairRateLimit = "waiter-pair";
    public const string ApiRateLimit = "waiter-api";
    public const int LockAfterSeconds = 300;

    /// <summary>Like the kitchen display's, plus the web app manifest (home screen, full screen) and the offline shell worker.</summary>
    public const string Csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; "
        + "manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    public static string AppDirectory => Path.Combine(AppContext.BaseDirectory, "waiter");

    public static void UseStatic(WebApplication app) => KdsApi.ServeApp(app, "/waiter", AppDirectory, Csp);

    /// <summary>
    /// The trust port (plain HTTP, local network only): GET /, /ca.crt and /ca.mobileconfig, nothing else. Everything the
    /// phone sends afterwards goes over HTTPS to the waiter port; this port never sees a code, a PIN or a cookie.
    /// </summary>
    public static void UseTrustPort(WebApplication app, WaiterTls tls, int trustPort, int waiterPort, string branchName)
    {
        app.Use(async (http, next) =>
        {
            if (http.Connection.LocalPort != trustPort)
            {
                await next(http);
                return;
            }

            var h = http.Response.Headers;
            h.XContentTypeOptions = "nosniff";
            h.XFrameOptions = "DENY";
            h["Referrer-Policy"] = "no-referrer";
            h.CacheControl = "no-store";
            if (!HttpMethods.IsGet(http.Request.Method))
            {
                http.Response.StatusCode = 405;
                return;
            }

            switch (http.Request.Path.Value)
            {
                case "/":
                    h.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
                    http.Response.ContentType = "text/html; charset=utf-8";
                    await http.Response.WriteAsync(TrustPage(tls, http.Request.Host.Host, waiterPort, branchName));
                    return;
                case "/ca.crt":
                    http.Response.ContentType = "application/x-x509-ca-cert";
                    h.ContentDisposition = "attachment; filename=\"caisse-autorite.crt\"";
                    await http.Response.Body.WriteAsync(tls.CaPublic.RawData);
                    return;
                case "/ca.mobileconfig":
                    http.Response.ContentType = "application/x-apple-aspen-config";
                    h.ContentDisposition = "attachment; filename=\"caisse.mobileconfig\"";
                    await http.Response.WriteAsync(tls.MobileConfig(branchName));
                    return;
                default:
                    http.Response.StatusCode = 404;
                    return;
            }
        });
    }

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/waiter/api").AllowAnonymous().RequireRateLimiting(ApiRateLimit).AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            http.Response.Headers.CacheControl = "no-store";
            if (!http.Request.IsHttps)
            {
                throw new GatewayException(403, "https_required", "Connexion chiffrée requise.");
            }

            if (!HttpMethods.IsGet(http.Request.Method))
            {
                // CSRF: SameSite=Strict cookies, plus a header a cross-site form cannot set and a same-origin Origin.
                var origin = http.Request.Headers.Origin.ToString();
                if (http.Request.Headers[WaiterService.CsrfHeader] != "1"
                    || origin.Length > 0 && !string.Equals(origin, $"{http.Request.Scheme}://{http.Request.Host}", StringComparison.OrdinalIgnoreCase))
                {
                    throw new GatewayException(403, "csrf", "Requête refusée.");
                }
            }

            // The operator travels in an HttpOnly cookie only: whatever header the page might send is discarded.
            http.Request.Headers.Remove(GatewayProtocol.OperatorHeader);
            if (http.Request.Path.Value?.EndsWith("/pair", StringComparison.Ordinal) != true)
            {
                var waiters = http.RequestServices.GetRequiredService<WaiterService>();
                var found = waiters.Authenticate(http.Request.Cookies[WaiterService.CookieName])
                    ?? throw new GatewayException(401, "waiter_unpaired", "Appareil non appairé : saisissez le code donné par le responsable.");
                http.Items[typeof(TerminalSession)] = found.Session;
                http.Items[typeof(WaiterDevice)] = found.Device;
                if (http.Request.Cookies[WaiterService.OperatorCookieName] is { Length: > 0 } op)
                {
                    http.Request.Headers[GatewayProtocol.OperatorHeader] = op;
                    if (waiters.TouchIdle(found.Device.Id))
                    {
                        // Left untouched too long: the gateway locks it whatever the screen believes.
                        http.RequestServices.GetRequiredService<OperatorAuth>().Logout(http, found.Session, new OperatorLogoutRequest("lock"));
                        http.Request.Headers.Remove(GatewayProtocol.OperatorHeader);
                        DeleteOperatorCookie(http);
                    }
                }
            }

            return await next(context);
        });

        api.MapPost("/pair", (WaiterPairRequest request, HttpContext http, WaiterService waiters, OperatorAuth ops, GatewayStore store) =>
        {
            var (device, token) = waiters.Pair(request.Code);
            http.Response.Cookies.Append(WaiterService.CookieName, token, new CookieOptions
            {
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                Path = WaiterService.CookiePath,
                MaxAge = WaiterService.DeviceLifetime,
                IsEssential = true,
            });
            DeleteOperatorCookie(http);
            return Session(device, null, store, ops.Status());
        }).RequireRateLimiting(PairRateLimit);

        api.MapGet("/session", (HttpContext http, OperatorAuth ops, GatewayStore store) =>
            Session(Device(http), ops.Current(http, GatewayApi.Session(http)), store, ops.Status()));

        api.MapPost("/unpair", (HttpContext http, WaiterService waiters, OperatorAuth ops) =>
        {
            ops.Logout(http, GatewayApi.Session(http), new OperatorLogoutRequest("logout"));
            waiters.Revoke(Device(http).Id);
            DeleteOperatorCookie(http);
            http.Response.Cookies.Delete(WaiterService.CookieName, new CookieOptions { Path = WaiterService.CookiePath, Secure = true, SameSite = SameSiteMode.Strict });
            return Results.NoContent();
        });

        // Staff sign-in by PIN (lockouts per phone and per branch, as on the tills); signing in switches the operator.
        api.MapPost("/operator/login", (OperatorLoginRequest request, HttpContext http, OperatorAuth ops, WaiterService waiters) =>
        {
            RequireStaff(ops);
            var login = ops.Login(GatewayApi.Session(http), request);
            http.Response.Cookies.Append(WaiterService.OperatorCookieName, login.Token, new CookieOptions
            {
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                Path = WaiterService.CookiePath,
                IsEssential = true, // a session cookie: closing the browser signs the waiter out
            });
            waiters.TouchIdle(Device(http).Id);
            return login.Operator;
        }).RequireRateLimiting(GatewayApi.PinRateLimit);

        api.MapPost("/operator/lock", (HttpContext http, OperatorAuth ops) =>
        {
            ops.Logout(http, GatewayApi.Session(http), new OperatorLogoutRequest("lock"));
            DeleteOperatorCookie(http);
            return Results.NoContent();
        });

        // A manager's single-use approval (taking back items already sent), as on the tills.
        api.MapPost("/operator/authorize", (ApprovalRequest request, HttpContext http, OperatorAuth ops) =>
        {
            RequireStaff(ops);
            return ops.Authorize(http, GatewayApi.Session(http), request);
        }).RequireRateLimiting(GatewayApi.PinRateLimit);

        api.MapGet("/state", (HttpContext http, OperatorAuth ops, OrderService orders, FloorService floor, GatewayStore store) =>
        {
            Operator(http, ops);
            var snapshot = orders.Snapshot();
            return new WaiterStateResponse(snapshot.Position, store.Now(), snapshot.Orders.Where(IsActive).ToList(), floor.Get());
        });

        api.MapGet("/catalog", (HttpContext http, OperatorAuth ops, GatewayStore store) =>
        {
            Operator(http, ops);
            return store.GetBranchCatalog();
        });

        api.MapGet("/orders/{orderId}", (string orderId, HttpContext http, OperatorAuth ops, OrderService orders) =>
        {
            Operator(http, ops);
            return orders.Get(orderId);
        });

        api.MapPost("/orders/save", (SaveOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
        {
            Operator(http, ops);
            return GatewayApi.SaveOrder(http, ops, orders, hub, request);
        });

        // Phase 2.4G: stock availability of tracked products (the "stock" event announces changes).
        api.MapGet("/stock", (HttpContext http, OperatorAuth ops, StockService stock) =>
        {
            Operator(http, ops);
            return stock.Availability();
        });

        // Phase 2.4F: customer QR requests (the "qr" event announces changes), decided by the signed-in waiter (D3).
        api.MapGet("/qr/requests", (HttpContext http, OperatorAuth ops, QrService qr) =>
        {
            Operator(http, ops);
            return qr.Snapshot();
        });
        api.MapPost("/qr/requests/{requestId}/accept", (string requestId, HttpContext http, OperatorAuth ops, QrService qr) =>
        {
            Operator(http, ops);
            return qr.Accept(GatewayApi.QrStaff(http, ops), requestId).Decision;
        });
        api.MapPost("/qr/requests/{requestId}/reject", (string requestId, QrRejectRequest request, HttpContext http, OperatorAuth ops, QrService qr) =>
        {
            Operator(http, ops);
            return qr.Reject(GatewayApi.QrStaff(http, ops), requestId, request.Reason);
        });

        // "Addition": marks the bill as requested (tills and the floor plan show it) and, when asked, prints the provisional
        // bill on the branch's network ticket printer.
        api.MapPost("/orders/{orderId}/bill", (string orderId, WaiterBillRequest request, HttpContext http, OperatorAuth ops, OrderService orders,
            PrinterService printers, Broadcaster hub) =>
        {
            var actor = Operator(http, ops);
            var session = GatewayApi.Session(http);
            var order = orders.Get(orderId);
            if (order.BillRequestedAt is null)
            {
                order = hub.Publish(orders.RequestBill(session, actor, orderId, new BillRequest(request.OperationId, request.ExpectedVersion, true))).Order;
            }

            string? printer = null;
            if (request.Print)
            {
                printer = printers.PrintBill(new PrepActor(PrepActor.Terminal, session.TerminalId, actor.Name), request.OperationId, order);
            }

            return new WaiterBillResponse(order, printer is not null, printer);
        });

        // "Servie": the waiter brought everything that was ready.
        api.MapPost("/orders/{orderId}/served", (string orderId, WaiterServedRequest request, HttpContext http, OperatorAuth ops, PrepService prep) =>
        {
            var actor = Operator(http, ops);
            prep.SetOrderStatus(new PrepActor(PrepActor.Terminal, GatewayApi.Session(http).TerminalId, actor.Name), orderId,
                new OrderPrepRequest(request.OperationId, PrepStatuses.Served));
            return prep.OrderState(orderId);
        });

        // Server-sent events: "orders" / "prep" / "catalog" / "staff" hints (the phone reloads), a comment every 15 s.
        api.MapGet("/events", async (HttpContext http, WaiterService waiters, WaiterEvents events) =>
        {
            http.Response.Headers.ContentType = "text/event-stream";
            http.Response.Headers["X-Accel-Buffering"] = "no";
            var (id, reader) = events.Subscribe();
            try
            {
                await http.Response.WriteAsync($"retry: 2000\nevent: hello\ndata: {events.Sequence}\n\n", http.RequestAborted);
                await http.Response.Body.FlushAsync(http.RequestAborted);
                while (!http.RequestAborted.IsCancellationRequested)
                {
                    using var wait = CancellationTokenSource.CreateLinkedTokenSource(http.RequestAborted);
                    wait.CancelAfter(TimeSpan.FromSeconds(15));
                    string message;
                    try
                    {
                        message = await reader.ReadAsync(wait.Token);
                    }
                    catch (OperationCanceledException) when (!http.RequestAborted.IsCancellationRequested)
                    {
                        if (waiters.Authenticate(http.Request.Cookies[WaiterService.CookieName]) is null)
                        {
                            return; // revoked meanwhile: the next request will say so
                        }

                        message = ": keep-alive\n\n";
                    }

                    await http.Response.WriteAsync(message, http.RequestAborted);
                    await http.Response.Body.FlushAsync(http.RequestAborted);
                }
            }
            catch (OperationCanceledException)
            {
                // the phone went away
            }
            finally
            {
                events.Unsubscribe(id);
            }
        });
    }

    private static bool IsActive(SharedOrder o) => o.Status is SharedOrderStatus.Open or SharedOrderStatus.Submitted;

    private static WaiterDevice Device(HttpContext http) =>
        http.Items[typeof(WaiterDevice)] as WaiterDevice ?? throw new GatewayException(401, "waiter_unpaired", "Appareil non appairé.");

    /// <summary>The phone works only for a signed-in staff member holding the orders permission.</summary>
    private static OperatorRef Operator(HttpContext http, OperatorAuth ops)
    {
        RequireStaff(ops);
        return GatewayApi.Actor(http, ops) ?? throw new GatewayException(403, "operator_required", "Identifiez-vous avec votre code PIN.");
    }

    private static void RequireStaff(OperatorAuth ops)
    {
        if (!ops.Required)
        {
            throw new GatewayException(409, "staff_required",
                "L'application serveur demande une équipe : créez les serveurs et leurs codes PIN dans le tableau de bord.");
        }
    }

    private static void DeleteOperatorCookie(HttpContext http) =>
        http.Response.Cookies.Delete(WaiterService.OperatorCookieName, new CookieOptions { Path = WaiterService.CookiePath, Secure = true, SameSite = SameSiteMode.Strict });

    private static WaiterSessionResponse Session(WaiterDevice device, OperatorInfo? op, GatewayStore store, StaffStatusInfo staff) =>
        new(device.Id, device.Name, store.GetIdentity()!.BranchName, staff.Required, staff.PinLength, op, LockAfterSeconds, store.Now());

    private static string TrustPage(WaiterTls tls, string host, int waiterPort, string branchName)
    {
        var safeHost = IPAddress.TryParse(host, out var ip) ? ip.ToString() : "localhost";
        var app = $"https://{safeHost}:{waiterPort}/waiter/";
        var fp = string.Join(' ', tls.CaFingerprint.Chunk(4).Select(c => new string(c)));
        string E(string v) => WebUtility.HtmlEncode(v);
        return $$$"""
            <!doctype html>
            <html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
            <meta name="referrer" content="no-referrer"><title>Installer l'application serveur</title>
            <style>
            :root{--canvas:#f1ece4;--raised:#fffdfa;--sunken:#eae4da;--ink:#211d19;--ink2:#5f574f;--accent:oklch(0.55 0.135 38);--onAccent:#fff9f3;--line:rgba(33,29,25,.1)}
            @media (prefers-color-scheme:dark){:root{--canvas:#161412;--raised:#2a2622;--sunken:#121110;--ink:#f3ede5;--ink2:#ada398;--accent:oklch(0.72 0.13 38);--onAccent:#1c1310;--line:rgba(243,237,229,.09)}}
            *{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 16px calc(24px + env(safe-area-inset-bottom))}
            main{max-width:560px;margin:0 auto}h1{font:400 34px/1.05 Georgia,serif;letter-spacing:-.02em;margin:6px 0 6px}.k{font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2)}
            .card{background:var(--raised);border-radius:20px;padding:18px;margin-top:14px;box-shadow:0 1px 2px rgba(70,45,20,.06),0 12px 26px -12px rgba(70,45,20,.22)}
            h2{font-size:16px;margin:0 0 8px}ol{margin:0;padding-left:20px;color:var(--ink2)}li{margin:4px 0}
            a.b{display:flex;align-items:center;justify-content:center;height:52px;border-radius:16px;background:var(--sunken);color:var(--ink);font-weight:600;text-decoration:none;margin-top:12px}
            a.p{background:var(--accent);color:var(--onAccent)}code{display:block;font:600 13px/1.6 ui-monospace,Consolas,monospace;background:var(--sunken);border-radius:12px;padding:10px 12px;word-break:break-all}
            p{color:var(--ink2);margin:8px 0 0}
            </style></head><body><main>
            <div class="k">{{{E(branchName)}}}</div><h1>Application serveur</h1>
            <p>Une seule fois par téléphone : installez l'autorité locale de la caisse, puis ouvrez l'application.</p>
            <div class="card"><h2>1 · Vérifiez l'empreinte</h2><p>Elle doit être identique à celle affichée avec le code d'appairage.</p><code>{{{E(fp)}}}</code></div>
            <div class="card"><h2>2 · iPhone ou iPad</h2><ol><li>Touchez « Télécharger le profil », puis Autoriser.</li><li>Réglages › Profil téléchargé › Installer.</li>
            <li>Réglages › Général › Informations › Réglages des certificats : activez la confiance totale.</li></ol>
            <a class="b" href="/ca.mobileconfig">Télécharger le profil</a></div>
            <div class="card"><h2>2 · Android</h2><ol><li>Touchez « Télécharger le certificat ».</li><li>Paramètres › Sécurité › Chiffrement et identifiants › Installer un certificat › Certificat CA.</li></ol>
            <a class="b" href="/ca.crt">Télécharger le certificat</a></div>
            <div class="card"><h2>3 · Ouvrir l'application</h2><p>Ajoutez-la ensuite à l'écran d'accueil pour l'ouvrir en plein écran.</p><a class="b p" href="{{{E(app)}}}">Ouvrir {{{E(app)}}}</a></div>
            </main></body></html>
            """;
    }
}
