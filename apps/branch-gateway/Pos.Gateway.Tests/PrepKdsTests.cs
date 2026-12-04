using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4D (doc 25): preparation tickets per station, the preparation workflow from tills and kitchen displays, the
/// printer registry (printer-only, display-only and combined stations), print failures and alerts, duplicate requests and
/// restart recovery, against a real gateway process (no staff: the terminal acts). Corrections and cancellation tickets
/// with staff and approvals are covered by the kitchen E2E.
/// </summary>
public sealed partial class PrepKdsTests : IAsyncLifetime
{
    private readonly GatewayProcess _gateway = new();
    private SimTerminal _a = null!;
    private SimTerminal _b = null!;

    public async Task InitializeAsync()
    {
        await _gateway.StartAsync();
        _a = await SimTerminal.EnrolledAsync(_gateway, "Caisse A");
        _b = await SimTerminal.EnrolledAsync(_gateway, "Caisse B");
    }

    public async Task DisposeAsync()
    {
        await _a.DisposeAsync();
        await _b.DisposeAsync();
        await _gateway.DisposeAsync();
    }

    private static Task<OperationResult> SaveAsync(SimTerminal t, SharedOrder? order, bool send, params (string Product, int Quantity, string? Note)[] lines) =>
        t.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", order?.Id, order?.Version, OrderModes.Takeaway, null, null, "Leila",
            [.. lines.Select(l => new OrderLineQuantity(l.Product, l.Quantity, l.Note))], send));

    private static SavePrinterRequest Printer(string name, int port, params string[] dests) =>
        new(Wait.NewId(), null, null, name, "TM-T20III", PrinterConnections.Lan, "127.0.0.1", port, dests, true, 80, 1, true);

    [Fact]
    public async Task Rounds_create_one_ticket_per_station_with_notes_operator_and_only_new_items()
    {
        var first = await SaveAsync(_a, null, true, ("p-espresso", 2, "Bien chaud"), ("p-pizza", 1, "Sans piment"));
        var order = first.Order;
        Assert.Equal(["bar", "kitchen"], order.Prep!.Select(s => s.StationId).Order());
        Assert.All(order.Prep!, s => Assert.Equal(PrepStatuses.Todo, s.Status));
        Assert.Equal("Bien chaud", order.Lines.Single(l => l.ProductId == "p-espresso").Note);

        var tickets = await _a.Client.PrepTicketsAsync(null);
        var bar = tickets.Single(t => t.OrderId == order.Id && t.StationId == "bar");
        Assert.Equal((PrepKinds.Order, 1, 2), (bar.Kind, bar.Round, bar.ItemCount));
        Assert.Equal(new PrepTicketLine("Café express", 2, "Bien chaud"), bar.Lines.Single());
        Assert.Equal("Leila", bar.CustomerName);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o AND station_id = 'kitchen' AND terminal_name = 'Caisse A';", ("$o", order.Id)));

        // Till B is told (prepChanged / orderChanged) without reloading.
        await _b.WaitUntilAsync(() => _b.Client.Snapshot().Orders.FirstOrDefault(o => o.Id == order.Id)?.Prep?.Count == 2, "prep pushed to B");

        // Round 2: only what was added since; the kitchen ticket of round 1 is untouched.
        var second = await SaveAsync(_b, order, true, ("p-espresso", 3, "Bien chaud"), ("p-pizza", 1, "Sans piment"));
        var round2 = (await _b.Client.PrepTicketsAsync("bar")).Single(t => t.OrderId == order.Id && t.Round == 2);
        Assert.Equal(1, round2.Lines.Single().Quantity);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o AND station_id = 'kitchen';", ("$o", order.Id)));
        Assert.Equal(3, second.Order.Prep!.Single(s => s.StationId == "bar").Items);

        // Bad notes are refused; a note on unsent units changes them only.
        await AssertCode("invalid_note", () => SaveAsync(_a, second.Order, false, ("p-espresso", 3, new string('x', 81)), ("p-pizza", 1, null)));
    }

    [Fact]
    public async Task Status_workflow_is_versioned_idempotent_and_recorded()
    {
        var order = (await SaveAsync(_a, null, true, ("p-espresso", 1, null), ("p-pizza", 1, null))).Order;
        var kitchen = (await _a.Client.PrepTicketsAsync("kitchen")).Single(t => t.OrderId == order.Id);

        var op = Wait.NewId();
        var preparing = await _a.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(op, kitchen.Version, PrepStatuses.Preparing));
        Assert.Equal((PrepStatuses.Preparing, kitchen.Version + 1), (preparing.Status, preparing.Version));
        Assert.NotNull(preparing.StartedAt);

        // The same operation replayed changes nothing; reused for another request it is refused.
        var again = await _a.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(op, kitchen.Version, PrepStatuses.Preparing));
        Assert.Equal(preparing.Version, again.Version);
        await AssertCode("idempotency_key_reused", () => _a.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(op, preparing.Version, PrepStatuses.Ready)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_events WHERE ticket_id = $t AND event = 'preparing';", ("$t", kitchen.Id)));

        // A stale screen is refused; two steps back is not a recall.
        await AssertCode("version_conflict", () => _b.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(Wait.NewId(), kitchen.Version, PrepStatuses.Ready)));
        var ready = await _b.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(Wait.NewId(), preparing.Version, PrepStatuses.Ready));
        await AssertCode("invalid_transition", () => _b.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(Wait.NewId(), ready.Version, PrepStatuses.Todo)));
        var recalled = await _b.Client.SetTicketStatusAsync(kitchen.Id, new PrepStatusRequest(Wait.NewId(), ready.Version, PrepStatuses.Preparing));
        Assert.Null(recalled.ReadyAt);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_events WHERE ticket_id = $t AND event = 'recalled' AND actor_name = 'Caisse B';", ("$t", kitchen.Id)));

        // The order is as advanced as its slowest station; "Marquer prête / servie" moves every station.
        await _a.WaitUntilAsync(() => _a.Client.Snapshot().Orders.Single(o => o.Id == order.Id).Prep!.Single(s => s.StationId == "kitchen").Status == PrepStatuses.Preparing, "A merged");
        var readyAll = await _a.Client.SetOrderPrepAsync(order.Id, new OrderPrepRequest(Wait.NewId(), PrepStatuses.Ready));
        Assert.All(readyAll.Stations, s => Assert.Equal(PrepStatuses.Ready, s.Status));
        var served = await _a.Client.SetOrderPrepAsync(order.Id, new OrderPrepRequest(Wait.NewId(), PrepStatuses.Served));
        Assert.All(served.Stations, s => Assert.NotNull(s.ServedAt));
        await AssertCode("nothing_to_update", () => _a.Client.SetOrderPrepAsync(order.Id, new OrderPrepRequest(Wait.NewId(), PrepStatuses.Served)));
        await _b.WaitUntilAsync(() => _b.Client.Snapshot().Orders.Single(o => o.Id == order.Id).Prep!.All(s => s.Status == PrepStatuses.Served), "served pushed to B");

        // History is append-only in the database itself.
        Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() => _gateway.Execute("DELETE FROM prep_events WHERE ticket_id = $t;", ("$t", kitchen.Id)));
        Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() => _gateway.Execute("UPDATE prep_tickets SET lines_json = '[]' WHERE id = $t;", ("$t", kitchen.Id)));
    }

    [Fact]
    public async Task Sent_units_cannot_vanish_and_corrections_need_staff()
    {
        var sent = (await SaveAsync(_a, null, true, ("p-espresso", 2, null), ("p-pizza", 1, null))).Order;
        await AssertCode("line_sent", () => SaveAsync(_a, sent, false, ("p-espresso", 1, null), ("p-pizza", 1, null)));
        await AssertCode("staff_required", () => SaveAsync(_a, sent, true, ("p-espresso", 1, null), ("p-pizza", 1, null)));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM order_line_voids;"));
        Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() =>
            _gateway.Execute("UPDATE shared_order_lines SET sent_quantity = 1, quantity = 1 WHERE order_id = $o AND product_id = 'p-espresso';", ("$o", sent.Id)));
        Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() =>
            _gateway.Execute("DELETE FROM shared_order_lines WHERE order_id = $o AND product_id = 'p-espresso';", ("$o", sent.Id)));
    }

    [Fact]
    public async Task Registry_routes_to_printers_supports_display_only_stations_and_tests_printers()
    {
        using var kitchenPrinter = new FakePrinter();
        var registered = await _a.Client.SavePrinterAsync(Printer("Cuisine", kitchenPrinter.Port, PrinterDestinations.Kitchen, PrinterDestinations.Counter));
        Assert.Equal(["kitchen", "counter"], registered.Destinations);
        await _b.WaitUntilAsync(() => _b.Client.Printers?.Printers.Count == 1, "registry pushed to B");

        // Validation: public address, duplicate name, no destination, bad port.
        await AssertCode("invalid_address", () => _a.Client.SavePrinterAsync(Printer("Ext", 9100, PrinterDestinations.Bar) with { Address = "8.8.8.8" }));
        await AssertCode("printer_name_taken", () => _a.Client.SavePrinterAsync(Printer("cuisine", 9100, PrinterDestinations.Bar)));
        await AssertCode("invalid_destinations", () => _a.Client.SavePrinterAsync(Printer("Bar", 9100)));
        await AssertCode("invalid_port", () => _a.Client.SavePrinterAsync(Printer("Bar", 0, PrinterDestinations.Bar)));
        await AssertCode("version_conflict", () => _a.Client.SavePrinterAsync(Printer("Cuisine", kitchenPrinter.Port, PrinterDestinations.Kitchen) with
        {
            PrinterId = registered.Id, ExpectedVersion = registered.Version - 1,
        }));

        // Test page.
        var test = await _a.Client.TestPrinterAsync(registered.Id);
        Assert.True(test.Ok, test.Error);
        await Wait.UntilAsync(() => kitchenPrinter.Text.Contains("Impression de test", StringComparison.Ordinal), "test page received");

        // Kitchen: printed on the registry printer. Bar: no printer → display only (ticket, no job).
        var order = (await SaveAsync(_a, null, true, ("p-espresso", 1, null), ("p-pizza", 2, "Sans oignon"))).Order;
        await Wait.UntilAsync(() => kitchenPrinter.Text.Contains("Sans oignon", StringComparison.Ordinal), "kitchen ticket printed");
        Assert.Contains("Pizza margherita", kitchenPrinter.Text, StringComparison.Ordinal);
        Assert.Contains("Par : Caisse A", kitchenPrinter.Text, StringComparison.Ordinal);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o AND printer_id = $p AND status = 'sent';", ("$o", order.Id), ("$p", registered.Id)));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o AND destination_id = 'bar';", ("$o", order.Id)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o AND station_id = 'bar';", ("$o", order.Id)));
        await Wait.UntilAsync(() => _gateway.Count("SELECT COUNT(*) FROM printers WHERE id = $p AND health = 'ok';", ("$p", registered.Id)) == 1, "health ok");

        // Archived: no longer used; its audit trail stays.
        var current = (await _a.Client.PrintersAsync()).Printers.Single();
        await _a.Client.DeletePrinterAsync(registered.Id, new DeletePrinterRequest(Wait.NewId(), current.Version));
        Assert.Empty((await _a.Client.PrintersAsync()).Printers);
        Assert.Equal(2, _gateway.Count("SELECT COUNT(*) FROM printer_revisions WHERE printer_id = $p;", ("$p", registered.Id)));
    }

    [Fact]
    public async Task Printer_failures_raise_alerts_and_retry_prints_once_the_printer_is_back()
    {
        var port = FakePrinter.FreePort();
        var printer = await _a.Client.SavePrinterAsync(Printer("Bar", port, PrinterDestinations.Bar));
        var order = (await SaveAsync(_a, null, true, ("p-espresso", 2, null))).Order;

        // Nothing listens: the job fails its first attempt, an alert appears, the printer shows an error.
        await Wait.UntilAsync(() => _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o AND attempts > 0 AND status <> 'printing';", ("$o", order.Id)) == 1, "first attempt failed");
        var alerts = (await _a.Client.PrintersAsync()).Alerts;
        var alert = Assert.Single(alerts);
        Assert.Equal(("bar", "Bar"), (alert.StationId, alert.PrinterName));
        Assert.Equal("error", (await _a.Client.PrintersAsync()).Printers.Single().Health);
        // The preparation itself is not blocked: the bar display has the ticket.
        Assert.Single(await _a.Client.PrepTicketsAsync("bar"), t => t.OrderId == order.Id);

        // The printer comes back; "Réessayer" prints it once; the alert goes.
        using var back = new FakePrinter(port);
        var op = Wait.NewId();
        await _a.Client.PrintJobActionAsync(alert.JobId, new PrintJobActionRequest(op, "retry"));
        await Wait.UntilAsync(() => back.Text.Contains("Café express", StringComparison.Ordinal), "printed after retry");
        await Wait.UntilAsync(() => _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE id = $j AND status = 'sent';", ("$j", alert.JobId)) == 1, "sent");
        Assert.Empty((await _a.Client.PrintersAsync()).Alerts);
        Assert.Equal(1, Regex.Count(back.Text, "Café express"));

        // A reprint needs confirmation and is queued once per operation (DUPLICATA).
        await AssertCode("duplicate_confirmation_required", () => _a.Client.PrintJobActionAsync(alert.JobId, new PrintJobActionRequest(Wait.NewId(), "reprint")));
        var reprint = Wait.NewId();
        await _a.Client.PrintJobActionAsync(alert.JobId, new PrintJobActionRequest(reprint, "reprint", true));
        await _a.Client.PrintJobActionAsync(alert.JobId, new PrintJobActionRequest(reprint, "reprint", true));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE reprint_of = $j;", ("$j", alert.JobId)));
        await Wait.UntilAsync(() => back.Text.Contains("REIMPRESSION", StringComparison.Ordinal), "duplicate printed");
        _ = printer;
    }

    [Fact]
    public async Task Duplicate_and_concurrent_sends_never_duplicate_tickets()
    {
        var order = (await SaveAsync(_a, null, false, ("p-pizza", 1, null))).Order;
        var op = Wait.NewId();
        var request = new SaveOrderRequest("", order.Id, order.Version, OrderModes.Takeaway, null, null, "Leila", [new OrderLineQuantity("p-pizza", 2)], true);
        var results = await Task.WhenAll(
            Settle(_a.Client.SaveOrderAsync(op, request)),
            Settle(_a.Client.SaveOrderAsync(op, request)),
            Settle(_b.Client.SaveOrderAsync(Wait.NewId(), request)));
        Assert.True(results.Count(r => r is null) >= 2, string.Join(", ", results.Select(r => r?.Code)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE order_id = $o;", ("$o", order.Id)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o;", ("$o", order.Id)));
    }

    [Fact]
    public async Task Pending_tickets_and_print_jobs_survive_a_gateway_crash()
    {
        var port = FakePrinter.FreePort();
        await _a.Client.SavePrinterAsync(Printer("Cuisine", port, PrinterDestinations.Kitchen));
        var order = (await SaveAsync(_a, null, true, ("p-pizza", 1, null), ("p-espresso", 1, null))).Order;
        var before = await _a.Client.PrepTicketsAsync(null);
        await _gateway.KillAsync();
        await _gateway.StartAsync();
        await _a.WaitConnectedAsync();

        var after = await _a.Client.PrepTicketsAsync(null);
        Assert.Equal(before.Select(t => (t.Id, t.Status)).Order(), after.Select(t => (t.Id, t.Status)).Order());
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o;", ("$o", order.Id)));
        await Wait.UntilAsync(() => _gateway.Count("SELECT COUNT(*) FROM print_jobs WHERE order_id = $o AND status <> 'printing' AND (attempts > 0 OR status = 'uncertain');", ("$o", order.Id)) == 1,
            "attempted after restart");
        using var printer = new FakePrinter(port);
        var alert = (await _a.Client.PrintersAsync()).Alerts.Single();
        await _a.Client.PrintJobActionAsync(alert.JobId, alert.Status == "uncertain"
            ? new PrintJobActionRequest(Wait.NewId(), "reprint", true)
            : new PrintJobActionRequest(Wait.NewId(), "retry"));
        await Wait.UntilAsync(() => printer.Text.Contains("Pizza margherita", StringComparison.Ordinal), "printed after restart");
    }

    [Fact]
    public async Task Kitchen_display_pairing_cookie_station_scope_and_revocation()
    {
        var order = (await SaveAsync(_a, null, true, ("p-espresso", 1, null), ("p-pizza", 1, null))).Order;
        var output = _gateway.Run("kds-pair", "--name", "Écran cuisine", "--stations", "kitchen");
        var code = CodeLine().Match(output).Groups[1].Value;
        Assert.Matches("^[A-Z2-9]{4}-[A-Z2-9]{4}$", code);
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM kds_devices WHERE pairing_hash LIKE '%' || $c || '%';", ("$c", code.Replace("-", "", StringComparison.Ordinal))));

        var cookies = new CookieContainer();
        using var http = Kds(cookies);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("kds/api/tickets")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(http, "kds/api/pair", new KdsPairRequest("AAAA-AAAA"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(http, "kds/api/pair", new KdsPairRequest(code), csrf: false)).StatusCode);

        using (var paired = await Post(http, "kds/api/pair", new KdsPairRequest(code.ToLowerInvariant())))
        {
            Assert.Equal(HttpStatusCode.OK, paired.StatusCode);
            var setCookie = paired.Headers.GetValues("Set-Cookie").Single();
            Assert.Contains("httponly", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("secure", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=strict", setCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("path=/kds", setCookie, StringComparison.OrdinalIgnoreCase);
        }

        // Single use.
        using (var other = Kds(new CookieContainer()))
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await Post(other, "kds/api/pair", new KdsPairRequest(code))).StatusCode);
        }

        // Its own station only.
        var list = (await http.GetFromJsonAsync<KdsTicketsResponse>("kds/api/tickets", GatewayProtocol.Json))!;
        var ticket = Assert.Single(list.Tickets);
        Assert.Equal(("kitchen", order.Id), (ticket.StationId, ticket.OrderId));
        var barTicket = (await _a.Client.PrepTicketsAsync("bar")).Single(t => t.OrderId == order.Id);
        Assert.Equal(HttpStatusCode.NotFound,
            (await Post(http, $"kds/api/tickets/{barTicket.Id}/status", new PrepStatusRequest(Wait.NewId(), barTicket.Version, PrepStatuses.Ready))).StatusCode);

        // Bump: attributed to the display; tills see it.
        using (var bump = await Post(http, $"kds/api/tickets/{ticket.Id}/status", new PrepStatusRequest(Wait.NewId(), ticket.Version, PrepStatuses.Ready)))
        {
            Assert.Equal(HttpStatusCode.OK, bump.StatusCode);
        }

        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_events WHERE ticket_id = $t AND actor_kind = 'kds' AND actor_name = 'Écran cuisine';", ("$t", ticket.Id)));
        await _b.WaitUntilAsync(() => _b.Client.Snapshot().Orders.Single(o => o.Id == order.Id).Prep!.Single(s => s.StationId == "kitchen").Status == PrepStatuses.Ready,
            "display bump pushed to tills");

        // Revoked from the gateway: cut off at once.
        var device = Regex.Match(_gateway.Run("kds-list"), @"^(\S+)\s+actif", RegexOptions.Multiline).Groups[1].Value;
        _gateway.Run("kds-revoke", "--device", device);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("kds/api/tickets")).StatusCode);
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM kds_devices WHERE token_hash IS NOT NULL;"));
    }

    // --- helpers ---

    private HttpClient Kds(CookieContainer cookies) => new(new SocketsHttpHandler
    {
        CookieContainer = cookies,
        UseCookies = true,
        SslOptions = { RemoteCertificateValidationCallback = (_, cert, _, _) => cert is not null && Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(cert.GetRawCertData())) == _gateway.Fingerprint },
    })
    {
        BaseAddress = new Uri(_gateway.Url),
        Timeout = TimeSpan.FromSeconds(10),
    };

    private static Task<HttpResponseMessage> Post<T>(HttpClient http, string path, T body, bool csrf = true)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, options: GatewayProtocol.Json) };
        if (csrf)
        {
            request.Headers.Add("X-KDS-Request", "1");
        }

        return http.SendAsync(request);
    }

    private static async Task AssertCode(string code, Func<Task> call) =>
        Assert.Equal(code, (await Assert.ThrowsAsync<PosValidationException>(call)).Code);

    private static async Task<PosValidationException?> Settle(Task task)
    {
        try
        {
            await task;
            return null;
        }
        catch (PosValidationException ex)
        {
            return ex;
        }
    }

    [GeneratedRegex(@"Code d'appairage : (\S+)")]
    private static partial Regex CodeLine();

    /// <summary>A network ticket printer (raw TCP, port 9100 style): keeps what it received as text.</summary>
    internal sealed class FakePrinter : IDisposable
    {
        private readonly TcpListener _listener;
        private readonly ConcurrentQueue<byte[]> _received = new();
        private readonly CancellationTokenSource _stop = new();

        public FakePrinter(int port = 0)
        {
            _listener = new TcpListener(IPAddress.Loopback, port);
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _ = AcceptAsync();
        }

        public int Port { get; }

        public string Text => string.Join("\n", _received.Select(b => Pos.Core.Printing.TicketRenderer.CreateEncoding().GetString(b)));

        public static int FreePort()
        {
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            var port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();
            return port;
        }

        private async Task AcceptAsync()
        {
            try
            {
                while (!_stop.IsCancellationRequested)
                {
                    using var client = await _listener.AcceptTcpClientAsync(_stop.Token);
                    using var buffer = new MemoryStream();
                    await client.GetStream().CopyToAsync(buffer, _stop.Token);
                    _received.Enqueue(buffer.ToArray());
                }
            }
            catch (Exception ex) when (ex is OperationCanceledException or ObjectDisposedException or SocketException)
            {
                // stopped
            }
        }

        public void Dispose()
        {
            _stop.Cancel();
            _listener.Stop();
            _stop.Dispose();
        }
    }
}
