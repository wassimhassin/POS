using System.Net;
using System.Net.Http.Json;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4E (doc 26): waiter phones against a real gateway process with branch staff: the local authority and its
/// trust port, pairing (single-use code, HttpOnly cookies, CSRF), PIN sessions bound to the phone, permissions enforced by
/// the gateway, orders shared with tills and stations (replays, concurrent tables, version conflicts), live events,
/// provisional bills printed once, and revocation.
/// </summary>
public sealed partial class WaiterTests : IAsyncLifetime
{
    // Test PINs only (never real ones); the gateway stores HMAC verifiers.
    private const string ManagerPin = "4826";
    private const string WaiterPin = "3917";
    private const string CashierPin = "5170";
    private const string BusinessId = "7d1c2f55-8a8e-4bd9-9c1f-6b0a7a7c2e11";

    private readonly GatewayProcess _gateway = new();
    private readonly int _waiterPort = FreePort();
    private readonly int _trustPort = FreePort();
    private readonly List<Phone> _phones = [];
    private SimTerminal _till = null!;
    private X509Certificate2 _ca = null!;

    public async Task InitializeAsync()
    {
        SeedStaff();
        _gateway.RunArguments.AddRange(["--waiter-listen", $"https://127.0.0.1:{_waiterPort}", "--trust-port", _trustPort.ToString(System.Globalization.CultureInfo.InvariantCulture)]);
        await _gateway.StartAsync();
        _ca = X509CertificateLoader.LoadCertificateFromFile(Path.Combine(_gateway.DataDir, "waiter-ca.crt"));
        _till = await SimTerminal.EnrolledAsync(_gateway, "Caisse A");
        await _till.Client.LoginOperatorAsync(ManagerPin);
        var floor = await _till.Client.FloorAsync();
        await _till.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", floor.Revision, [new FloorSpace("salle", "Salle")],
        [
            new FloorTable("t1", 1, "salle", TableShapes.Round, 40, 40, 84, 84, 2),
            new FloorTable("t2", 2, "salle", TableShapes.Square, 160, 40, 100, 100, 4),
            new FloorTable("t3", 3, "salle", TableShapes.Rect, 300, 40, 184, 96, 6),
        ]));
    }

    public async Task DisposeAsync()
    {
        foreach (var phone in _phones)
        {
            phone.Dispose();
        }

        _ca?.Dispose();
        await _till.DisposeAsync();
        await _gateway.DisposeAsync();
    }

    [Fact]
    public async Task Phones_trust_the_local_authority_and_the_trust_port_serves_only_it()
    {
        using var plain = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{_trustPort}/"), Timeout = TimeSpan.FromSeconds(10) };
        var fingerprint = Convert.ToHexString(SHA256.HashData(_ca.RawData));
        using (var page = await plain.GetAsync(""))
        {
            Assert.Equal(HttpStatusCode.OK, page.StatusCode);
            Assert.Contains("default-src 'none'", page.Headers.GetValues("Content-Security-Policy").Single(), StringComparison.Ordinal);
            var html = await page.Content.ReadAsStringAsync();
            Assert.Contains(string.Join(' ', fingerprint.Chunk(4).Select(c => new string(c))), html, StringComparison.Ordinal);
            Assert.Contains($"https://127.0.0.1:{_waiterPort}/waiter/", html, StringComparison.Ordinal);
        }

        Assert.Equal(_ca.RawData, await plain.GetByteArrayAsync("ca.crt"));
        var profile = await plain.GetStringAsync("ca.mobileconfig");
        Assert.Contains("com.apple.security.root", profile, StringComparison.Ordinal);
        Assert.Contains(Convert.ToBase64String(_ca.RawData), profile, StringComparison.Ordinal);
        // Nothing else: no app, no API, no change.
        Assert.Equal(HttpStatusCode.NotFound, (await plain.GetAsync("waiter/")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await plain.GetAsync("waiter/api/session")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await plain.PostAsync("ca.crt", new StringContent(""))).StatusCode);

        // The authority: a CA for one level only, name-constrained, without its private key on disk in clear.
        Assert.False(_ca.HasPrivateKey);
        var basic = _ca.Extensions.OfType<X509BasicConstraintsExtension>().Single();
        Assert.True(basic is { CertificateAuthority: true, HasPathLengthConstraint: true, PathLengthConstraint: 0, Critical: true });
        Assert.True(_ca.Extensions["2.5.29.30"]!.Critical);
        var stored = File.ReadAllBytes(Path.Combine(_gateway.DataDir, "waiter-ca.pfx.dpapi"));
        Assert.Throws<CryptographicException>(() => X509CertificateLoader.LoadPkcs12(stored, null));

        // The waiter port presents a certificate issued by it, for the address the phone uses.
        X509Certificate2? leaf = null;
        using (var http = Phone.Client(_waiterPort, new CookieContainer(), _ca, c => leaf = c))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("waiter/api/session")).StatusCode);
            using var app = await http.GetAsync("waiter/");
            Assert.Equal(HttpStatusCode.OK, app.StatusCode);
            Assert.Contains("manifest-src 'self'", app.Headers.GetValues("Content-Security-Policy").Single(), StringComparison.Ordinal);
            Assert.Equal("no-store", app.Headers.CacheControl?.ToString());
        }

        Assert.NotNull(leaf);
        Assert.Equal(_ca.Subject, leaf!.Issuer);
        Assert.Contains("127.0.0.1", leaf.Extensions.OfType<X509SubjectAlternativeNameExtension>().Single().EnumerateIPAddresses().Select(a => a.ToString()));
        Assert.True(leaf.NotAfter - leaf.NotBefore <= TimeSpan.FromDays(398));
        Assert.NotEqual(_gateway.Fingerprint, Convert.ToHexString(SHA256.HashData(leaf.RawData)));
    }

    [Fact]
    public async Task Pairing_cookies_csrf_and_operator_sessions_bound_to_the_phone()
    {
        var phone = NewPhone();
        Assert.Equal(("waiter_unpaired", HttpStatusCode.Unauthorized), await Phone.ErrorAsync(await phone.Http.GetAsync("waiter/api/session")));
        var code = Code(_gateway.Run("waiter-pair", "--name", "Téléphone Amine"));
        Assert.Matches("^[A-Z2-9]{4}-[A-Z2-9]{4}$", code);

        Assert.Equal("pairing_invalid", (await Phone.ErrorAsync(await phone.PostAsync("waiter/api/pair", new { code = "AAAA-AAAA" }))).Code);
        Assert.Equal("csrf", (await Phone.ErrorAsync(await phone.PostAsync("waiter/api/pair", new { code }, csrf: false))).Code);
        Assert.Equal("csrf", (await Phone.ErrorAsync(await phone.PostAsync("waiter/api/pair", new { code }, origin: "https://evil.example"))).Code);

        using (var paired = await phone.PostAsync("waiter/api/pair", new { code = code.ToLowerInvariant() }))
        {
            Assert.Equal(HttpStatusCode.OK, paired.StatusCode);
            var cookie = paired.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("pos_waiter=", StringComparison.Ordinal));
            foreach (var flag in new[] { "httponly", "secure", "samesite=strict", "path=/waiter", "max-age=" })
            {
                Assert.Contains(flag, cookie, StringComparison.OrdinalIgnoreCase);
            }
        }

        Assert.Equal("pairing_invalid", (await Phone.ErrorAsync(await NewPhone().PostAsync("waiter/api/pair", new { code }))).Code); // single use
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM terminals WHERE kind = 'waiter' AND status = 'active' AND length(public_key) = 0 AND name = 'Téléphone Amine';"));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM waiter_devices WHERE pairing_hash IS NOT NULL OR token_hash LIKE '%' || $c || '%';", ("$c", code.Replace("-", "", StringComparison.Ordinal))));

        var session = await phone.GetAsync<WaiterSessionDto>("waiter/api/session");
        Assert.True(session.StaffRequired);
        Assert.Null(session.Operator);
        Assert.Equal(GatewayProcess.BranchName, session.BranchName);

        // Nothing without a staff member; a header slipped in by the page is ignored.
        Assert.Equal("operator_required", (await Phone.ErrorAsync(await phone.Http.GetAsync("waiter/api/state"))).Code);
        using (var forged = new HttpRequestMessage(HttpMethod.Get, "waiter/api/state"))
        {
            forged.Headers.Add(GatewayProtocol.OperatorHeader, Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
            Assert.Equal("operator_required", (await Phone.ErrorAsync(await phone.Http.SendAsync(forged))).Code);
        }

        Assert.Equal("pin_invalid", (await Phone.ErrorAsync(await phone.PostAsync("waiter/api/operator/login", new { pin = "8250" }))).Code);
        using (var login = await phone.PostAsync("waiter/api/operator/login", new { pin = WaiterPin }))
        {
            Assert.Equal(HttpStatusCode.OK, login.StatusCode);
            var cookie = login.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("pos_waiter_op=", StringComparison.Ordinal));
            Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("expires", cookie, StringComparison.OrdinalIgnoreCase); // a session cookie
            Assert.DoesNotContain("max-age", cookie, StringComparison.OrdinalIgnoreCase);
        }

        Assert.Equal("Amine", (await phone.GetAsync<WaiterSessionDto>("waiter/api/session")).Operator!.Name);
        var state = await phone.GetAsync<WaiterStateDto>("waiter/api/state");
        Assert.Equal(3, state.Floor.Tables.Count);
        Assert.NotEmpty((await phone.GetAsync<BranchCatalog>("waiter/api/catalog")).Products);

        // The operator session is bound to this phone: replayed from another phone it is worthless.
        var other = await PairedAsync("Téléphone 2");
        var stolen = phone.Cookies.GetCookies(new Uri($"https://127.0.0.1:{_waiterPort}/waiter/api/"))["pos_waiter_op"]!.Value;
        other.Cookies.Add(new Cookie("pos_waiter_op", stolen, "/waiter", "127.0.0.1"));
        Assert.Equal("operator_required", (await Phone.ErrorAsync(await other.Http.GetAsync("waiter/api/state"))).Code);

        // A staff member without the orders permission is refused by the gateway, whatever the screen shows.
        await other.LoginAsync(CashierPin);
        Assert.Equal("operator_forbidden", (await Phone.ErrorAsync(await other.Http.GetAsync("waiter/api/state"))).Code);
        Assert.Equal("operator_forbidden", (await Phone.ErrorAsync(await other.SaveAsync(NewOrder("t1", ("p-espresso", 1))))).Code);

        // Locking ends the session.
        Assert.Equal(HttpStatusCode.NoContent, (await phone.PostAsync("waiter/api/operator/lock", new { })).StatusCode);
        Assert.Equal("operator_required", (await Phone.ErrorAsync(await phone.Http.GetAsync("waiter/api/state"))).Code);

        // Secrets never reach the log.
        var log = string.Join('\n', _gateway.Log);
        foreach (var secret in new[] { code, code.Replace("-", "", StringComparison.Ordinal), WaiterPin, CashierPin, stolen })
        {
            Assert.DoesNotContain(secret, log, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task Waiter_orders_reach_tills_and_stations_without_duplicates_or_lost_updates()
    {
        var a = await PairedAsync("Téléphone A", WaiterPin);
        var b = await PairedAsync("Téléphone B", ManagerPin);
        using var events = await b.EventsAsync();

        // Sent from the phone: on the tills, attributed to the waiter, routed to both stations.
        var request = NewOrder("t1", ("p-espresso", 2, "Bien chaud"), ("p-pizza", 1, null));
        var first = await Phone.ReadAsync<OperationResult>(await a.SaveAsync(request));
        Assert.False(first.Replayed);
        var order = first.Order;
        Assert.Equal((OrderModes.DineIn, "t1", "Amine"), (order.Mode, order.TableId, order.CreatedByOperatorName));
        Assert.Equal(["bar", "kitchen"], order.Prep!.Select(s => s.StationId).Order());
        await _till.WaitUntilAsync(() => _till.Client.Snapshot().Orders.Any(o => o.Id == order.Id), "waiter order on the till");
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o AND station_id = 'bar' AND operator_name = 'Amine';", ("$o", order.Id)));
        await events.WaitForAsync("orders");

        // A lost answer resent with the same operation id: the same order, nothing applied twice.
        var replay = await Phone.ReadAsync<OperationResult>(await a.SaveAsync(request));
        Assert.True(replay.Replayed);
        Assert.Equal(order.Id, replay.Order.Id);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't1';"));
        Assert.Equal(2, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o;", ("$o", order.Id)));

        // Two waiters open the same free table at once: one order, the other is told the table is taken.
        var both = await Task.WhenAll(a.SaveAsync(NewOrder("t2", ("p-espresso", 1))), b.SaveAsync(NewOrder("t2", ("p-pizza", 1))));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], both.Select(r => r.StatusCode).Order());
        Assert.Equal("table_occupied", (await Phone.ErrorAsync(both.Single(r => !r.IsSuccessStatusCode))).Code);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't2';"));

        // The till changed the order meanwhile: the phone's stale save is refused, never silently overwriting it.
        var tillChange = await _till.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", order.Id, order.Version, OrderModes.DineIn, "t1", 2, null,
            [new OrderLineQuantity("p-espresso", 2, "Bien chaud"), new OrderLineQuantity("p-pizza", 1), new OrderLineQuantity("p-the-menthe", 1)], false));
        var stale = request with { OperationId = Wait.NewId(), OrderId = order.Id, ExpectedVersion = order.Version, Lines = [new("p-espresso", 3, "Bien chaud"), new("p-pizza", 1)] };
        Assert.Equal("version_conflict", (await Phone.ErrorAsync(await a.SaveAsync(stale))).Code);
        var merged = await Phone.ReadAsync<OperationResult>(await a.SaveAsync(stale with
        {
            OperationId = Wait.NewId(),
            ExpectedVersion = tillChange.Order.Version,
            Lines = [new("p-espresso", 3, "Bien chaud"), new("p-pizza", 1), new("p-the-menthe", 1)],
        }));
        Assert.Equal(3, merged.Order.Lines.Single(l => l.ProductId == "p-espresso").Quantity);
        Assert.Equal(1, merged.Order.Lines.Single(l => l.ProductId == "p-the-menthe").Quantity);

        // Ready at the stations, seen on the phone, then served from the phone.
        await _till.Client.SetOrderPrepAsync(order.Id, new OrderPrepRequest(Wait.NewId(), PrepStatuses.Ready));

        await events.WaitForAsync("prep");
        var seen = (await a.GetAsync<WaiterStateDto>("waiter/api/state")).Orders.Single(o => o.Id == order.Id);
        Assert.All(seen.Prep!, s => Assert.Equal(PrepStatuses.Ready, s.Status));
        var served = await Phone.ReadAsync<OrderPrepState>(await a.PostAsync($"waiter/api/orders/{order.Id}/served", new { operationId = Wait.NewId() }));
        Assert.All(served.Stations, s => Assert.Equal(PrepStatuses.Served, s.Status));
        Assert.True(_gateway.Count("SELECT COUNT(*) FROM prep_events WHERE actor_name = 'Amine' AND to_status = 'served';") >= 2);

        // Payments and the like are not part of the phone's API (no such endpoint: refused by the deny-by-default policy).
        Assert.Contains((await a.PostAsync($"waiter/api/orders/{order.Id}/payments", new { })).StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.Unauthorized });
        Assert.Contains((await a.PostAsync("waiter/api/printers", new { })).StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.Unauthorized });
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM order_payments;"));
    }

    [Fact]
    public async Task Bills_are_requested_from_the_phone_and_printed_once_on_the_network_ticket_printer()
    {
        var phone = await PairedAsync("Téléphone A", WaiterPin);
        var order = (await Phone.ReadAsync<OperationResult>(await phone.SaveAsync(NewOrder("t3", ("p-pizza", 2))))).Order;

        // No network ticket printer: the bill is flagged for the tills, nothing printed by the gateway.
        var asked = await Phone.ReadAsync<WaiterBillDto>(await phone.PostAsync($"waiter/api/orders/{order.Id}/bill", new { operationId = Wait.NewId(), expectedVersion = order.Version, print = true }));
        Assert.False(asked.Printed);
        Assert.NotNull(asked.Order.BillRequestedAt);
        await _till.WaitUntilAsync(() => _till.Client.Snapshot().Orders.Single(o => o.Id == order.Id).BillRequestedAt is not null, "bill request on the till");

        using var printer = new PrepKdsTests.FakePrinter();
        await _till.Client.SavePrinterAsync(new SavePrinterRequest(Wait.NewId(), null, null, "Ticket salle", "TM-T20III", PrinterConnections.Lan, "127.0.0.1",
            printer.Port, [PrinterDestinations.Ticket], true, 80, 1, true));
        var op = Wait.NewId();
        var body = new { operationId = op, expectedVersion = asked.Order.Version, print = true };
        var printed = await Phone.ReadAsync<WaiterBillDto>(await phone.PostAsync($"waiter/api/orders/{order.Id}/bill", body));
        Assert.True(printed.Printed);
        Assert.Equal("Ticket salle", printed.PrinterName);
        var again = await Phone.ReadAsync<WaiterBillDto>(await phone.PostAsync($"waiter/api/orders/{order.Id}/bill", body)); // double tap
        Assert.True(again.Printed);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o;", ("$o", order.Id + "#addition")));
        await Wait.UntilAsync(() => printer.Text.Contains("Pizza margherita", StringComparison.Ordinal), "provisional bill printed");
        Assert.Contains("ADDITION", printer.Text.ToUpperInvariant(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Revoked_phones_are_cut_off_at_once()
    {
        var phone = await PairedAsync("Téléphone perdu", WaiterPin);
        Assert.Equal(HttpStatusCode.OK, (await phone.Http.GetAsync("waiter/api/state")).StatusCode);
        var device = Regex.Match(_gateway.Run("waiter-list"), @"^(\S+)\s+actif\s+Téléphone perdu", RegexOptions.Multiline).Groups[1].Value;
        Assert.NotEmpty(device);
        Assert.Contains("révoqué", _gateway.Run("waiter-revoke", "--device", device), StringComparison.Ordinal);

        Assert.Equal(("waiter_unpaired", HttpStatusCode.Unauthorized), await Phone.ErrorAsync(await phone.Http.GetAsync("waiter/api/state")));
        Assert.Equal(("waiter_unpaired", HttpStatusCode.Unauthorized), await Phone.ErrorAsync(await phone.SaveAsync(NewOrder("t1", ("p-espresso", 1)))));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM terminals WHERE id = $id AND status = 'revoked';", ("$id", device)));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM waiter_devices WHERE token_hash IS NOT NULL AND id = $id;", ("$id", device)));

        // A phone can also forget itself (Dissocier).
        var other = await PairedAsync("Téléphone 2", WaiterPin);
        Assert.Equal(HttpStatusCode.NoContent, (await other.PostAsync("waiter/api/unpair", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await other.Http.GetAsync("waiter/api/session")).StatusCode);
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM terminals WHERE kind = 'waiter' AND status = 'active';"));
    }

    // ------------------------------------------------------------------ helpers

    private void SeedStaff()
    {
        var key = RandomNumberGenerator.GetBytes(32);
        string Verifier(string pin) => Convert.ToHexString(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"pos-staff-pin-v1\n{BusinessId}\n{pin}")));
        var members = new (string Id, string Name, string Role, string[] Permissions, string Pin)[]
        {
            ("11111111-1111-4111-8111-111111111111", "Nadia", "manager", ["orders", "orders.cancel", "payments", "refunds", "discount", "reports", "terminals", "stock.adjust"], ManagerPin),
            ("22222222-2222-4222-8222-222222222222", "Amine", "serveur", ["orders"], WaiterPin),
            ("33333333-3333-4333-8333-333333333333", "Salma", "caissier", ["payments"], CashierPin),
        };
        foreach (var m in members)
        {
            _gateway.Execute("INSERT INTO staff_members (id, display_name, role, permissions, pin_verifier) VALUES ($id, $name, $role, $perms, $verifier);",
                ("$id", m.Id), ("$name", m.Name), ("$role", m.Role), ("$perms", JsonSerializer.Serialize(m.Permissions)), ("$verifier", Verifier(m.Pin)));
        }

        _gateway.Execute("UPDATE staff_state SET business_id = $b, revision = 1, content_hash = 'test', pin_key = $k, applied_at = $now WHERE id = 1;",
            ("$b", BusinessId), ("$k", ProtectedData.Protect(key, "PosSaaS.Gateway.StaffPin.v1"u8.ToArray(), DataProtectionScope.CurrentUser)),
            ("$now", DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture)));
        CryptographicOperations.ZeroMemory(key);
    }

    private Phone NewPhone()
    {
        var phone = new Phone(_waiterPort, _ca);
        _phones.Add(phone);
        return phone;
    }

    private async Task<Phone> PairedAsync(string name, string? pin = null)
    {
        var phone = NewPhone();
        var code = Code(_gateway.Run("waiter-pair", "--name", name));
        using (var paired = await phone.PostAsync("waiter/api/pair", new { code }))
        {
            Assert.Equal(HttpStatusCode.OK, paired.StatusCode);
        }

        if (pin is not null)
        {
            await phone.LoginAsync(pin);
        }

        return phone;
    }

    private static SaveOrderRequest NewOrder(string table, params (string Product, int Quantity)[] lines) =>
        NewOrder(table, [.. lines.Select(l => (l.Product, l.Quantity, (string?)null))]);

    private static SaveOrderRequest NewOrder(string table, params (string Product, int Quantity, string? Note)[] lines) =>
        new(Wait.NewId(), null, null, OrderModes.DineIn, table, 2, null, [.. lines.Select(l => new OrderLineQuantity(l.Product, l.Quantity, l.Note))], true);

    private static string Code(string output) => CodeLine().Match(output).Groups[1].Value;

    private static int FreePort()
    {
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        return port;
    }

    [GeneratedRegex(@"Code d'appairage : (\S+)")]
    private static partial Regex CodeLine();

    private sealed record WaiterSessionDto(string DeviceId, string DeviceName, string BranchName, bool StaffRequired, int PinLength, OperatorInfo? Operator,
        int LockAfterSeconds, string ServerTime);

    private sealed record WaiterStateDto(long Position, string ServerTime, IReadOnlyList<SharedOrder> Orders, FloorLayout Floor);

    private sealed record WaiterBillDto(SharedOrder Order, bool Printed, string? PrinterName);

    /// <summary>A phone's browser: its own cookie jar, trusting only the gateway's local authority.</summary>
    private sealed class Phone : IDisposable
    {
        private readonly int _port;

        public Phone(int port, X509Certificate2 ca)
        {
            _port = port;
            Http = Client(port, Cookies, ca, null);
        }

        public CookieContainer Cookies { get; } = new();

        public HttpClient Http { get; }

        public static HttpClient Client(int port, CookieContainer cookies, X509Certificate2 ca, Action<X509Certificate2>? seen) => new(new SocketsHttpHandler
        {
            CookieContainer = cookies,
            UseCookies = true,
            SslOptions =
            {
                RemoteCertificateValidationCallback = (_, cert, _, errors) =>
                {
                    if (cert is null || (errors & ~SslPolicyErrors.RemoteCertificateChainErrors) != SslPolicyErrors.None)
                    {
                        return false; // the name must match: only the chain is checked against our own trust store
                    }

                    using var leaf = X509CertificateLoader.LoadCertificate(cert.GetRawCertData());
                    using var chain = new X509Chain();
                    chain.ChainPolicy.TrustMode = X509ChainTrustMode.CustomRootTrust;
                    chain.ChainPolicy.CustomTrustStore.Add(ca);
                    chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
                    var ok = chain.Build(leaf);
                    seen?.Invoke(X509CertificateLoader.LoadCertificate(leaf.RawData));
                    return ok;
                },
            },
        })
        {
            BaseAddress = new Uri($"https://127.0.0.1:{port}/"),
            Timeout = TimeSpan.FromSeconds(15),
        };

        public Task<HttpResponseMessage> PostAsync<T>(string path, T body, bool csrf = true, string? origin = null)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, options: GatewayProtocol.Json) };
            if (csrf)
            {
                request.Headers.Add("X-Waiter-Request", "1");
            }

            request.Headers.Add("Origin", origin ?? $"https://127.0.0.1:{_port}");
            return Http.SendAsync(request);
        }

        public Task<HttpResponseMessage> SaveAsync(SaveOrderRequest request) => PostAsync("waiter/api/orders/save", request);

        public async Task LoginAsync(string pin)
        {
            using var login = await PostAsync("waiter/api/operator/login", new { pin });
            Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        }

        public async Task<T> GetAsync<T>(string path)
        {
            using var response = await Http.GetAsync(path);
            return await Phone.ReadAsync<T>(response);
        }

        public static async Task<T> ReadAsync<T>(HttpResponseMessage response)
        {
            using (response)
            {
                if (!response.IsSuccessStatusCode)
                {
                    Assert.Fail($"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
                }

                return (await response.Content.ReadFromJsonAsync<T>(GatewayProtocol.Json))!;
            }
        }

        public static async Task<(string Code, HttpStatusCode Status)> ErrorAsync(HttpResponseMessage response)
        {
            using (response)
            {
                Assert.False(response.IsSuccessStatusCode, "expected a refusal");
                using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                return (doc.RootElement.GetProperty("code").GetString()!, response.StatusCode);
            }
        }

        public async Task<EventStream> EventsAsync()
        {
            var response = await Http.GetAsync("waiter/api/events", HttpCompletionOption.ResponseHeadersRead);
            Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.MediaType);
            var stream = new EventStream(response, await response.Content.ReadAsStreamAsync());
            await stream.WaitForAsync("hello");
            return stream;
        }

        public void Dispose() => Http.Dispose();
    }

    private sealed class EventStream(HttpResponseMessage response, Stream body) : IDisposable
    {
        private readonly StreamReader _reader = new(body);

        public async Task WaitForAsync(string name)
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            while (await _reader.ReadLineAsync(timeout.Token) is { } line)
            {
                if (line == $"event: {name}")
                {
                    return;
                }
            }

            Assert.Fail($"event {name} not received");
        }

        public void Dispose()
        {
            _reader.Dispose();
            response.Dispose();
        }
    }
}
