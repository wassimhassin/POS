using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4F (doc 27): customer QR requests on the gateway (the cloud relay is covered by the cloud's QrOrderingTests).
/// Requests are inserted as the relay stores them; tills and phones decide them through their real endpoints. Checked:
/// staff only (D3), the lines merged into the table's order and sent once (submission id = operation id), only the new
/// units on the tickets, concurrent decisions, refusal reasons, and availability re-checked at acceptance.
/// </summary>
public sealed partial class WaiterTests
{
    private const string Espresso = "p-espresso";
    private const string Pizza = "p-pizza";

    private string QrRequest(string table, params (string Product, string Name, long Price, int Quantity, string? Note)[] lines)
    {
        var id = Wait.NewId();
        var json = JsonSerializer.Serialize(lines.Select(l => new QrRequestLine(l.Product, l.Name, l.Price, l.Quantity, l.Note)), GatewayProtocol.Json);
        var now = DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        _gateway.Execute("""
            INSERT INTO qr_requests (id, seq, table_id, table_number, customer_name, lines_json, total_minor, currency, submitted_at, received_at, status)
            VALUES ($id, (SELECT COUNT(*) + 1 FROM qr_requests), $table, 1, 'Nour', $lines, $total, 'TND', $now, $now, 'pending');
            """, ("$id", id), ("$table", table), ("$lines", json), ("$total", lines.Sum(l => l.Price * l.Quantity)), ("$now", now));
        return id;
    }

    private void QrMenu(params string[] products) =>
        _gateway.Execute($"UPDATE products SET qr_enabled = CASE WHEN id IN ({string.Join(',', products.Select(p => $"'{p}'"))}) THEN 1 ELSE 0 END, unavailable = 0;");

    private long Tickets(string operationId) => _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE operation_id = $op", ("$op", operationId));

    private static async Task<string> FailsAsync(Func<Task> action) => (await Assert.ThrowsAsync<PosValidationException>(action)).Code;

    [Fact]
    public async Task Qr_requests_are_accepted_by_staff_into_the_table_order_and_sent_once()
    {
        QrMenu(Espresso, Pizza);
        var existing = (await _till.Client.SaveOrderAsync(Wait.NewId(), NewOrder("t1", (Espresso, 1)))).Order;
        var id = QrRequest("t1", (Espresso, "Café express", 2_500, 2, "Bien chaud"), (Pizza, "Pizza margherita", 14_000, 1, null));

        // A cashier without the orders permission cannot decide (D3); the staff list shows the request to every till.
        await _till.Client.LockOperatorAsync("test");
        await _till.Client.LoginOperatorAsync(CashierPin);
        Assert.Equal("operator_forbidden", await FailsAsync(() => _till.Client.AcceptQrAsync(id)));
        await _till.Client.LockOperatorAsync("test");
        await _till.Client.LoginOperatorAsync(ManagerPin);

        var decision = await _till.Client.AcceptQrAsync(id);
        Assert.Equal(QrRequestStatuses.Accepted, decision.Request.Status);
        Assert.Equal("Nadia", decision.Request.DecidedByName);
        Assert.Equal("staff", decision.Request.DecidedVia);
        Assert.Equal(existing.Id, decision.Order!.Id); // merged into the table's active order
        Assert.Equal(existing.Number, decision.Request.OrderNumber);
        var espresso = decision.Order.Lines.Single(l => l.ProductId == Espresso);
        Assert.Equal((3, 3, "Bien chaud"), (espresso.Quantity, espresso.SentQuantity, espresso.Note));
        Assert.Equal(1, decision.Order.Lines.Single(l => l.ProductId == Pizza).SentQuantity);

        // One round, under the request's id, recorded as "Commande QR client"; its tickets hold only the new units.
        var tickets = Tickets(id);
        Assert.True(tickets >= 1);
        Assert.Equal(tickets, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE operation_id = $op AND terminal_name = 'Commande QR client'", ("$op", id)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE operation_id = $op AND lines_json LIKE '%\"quantity\":2%' AND lines_json LIKE '%Bien chaud%'", ("$op", id)));
        Assert.Equal(2, _gateway.Count("SELECT version FROM qr_requests WHERE id = $id", ("$id", id)));

        // Decided once: a second acceptance (another device, a retry) changes nothing.
        Assert.Equal("qr_already_decided", await FailsAsync(() => _till.Client.AcceptQrAsync(id)));
        Assert.Equal(tickets, Tickets(id));
        var listed = Assert.Single((await RawQrAsync()).Requests, r => r.Id == id);
        Assert.Equal(QrRequestStatuses.Accepted, listed.Status);
    }

    [Fact]
    public async Task Qr_requests_are_decided_from_phones_once_even_concurrently()
    {
        QrMenu(Espresso);
        var waiter = await PairedAsync("Téléphone QR", WaiterPin);
        var other = await PairedAsync("Téléphone 2", ManagerPin);
        var id = QrRequest("t2", (Espresso, "Café express", 2_500, 1, null));

        using (var list = await waiter.Http.GetAsync("waiter/api/qr/requests"))
        {
            Assert.Equal(HttpStatusCode.OK, list.StatusCode);
            var snapshot = (await list.Content.ReadFromJsonAsync<QrRequestsSnapshot>(GatewayProtocol.Json))!;
            Assert.Equal(QrRequestStatuses.Pending, Assert.Single(snapshot.Requests, r => r.Id == id).Status);
        }

        // Two phones accept at the same moment: exactly one wins, the round is sent once.
        var both = await Task.WhenAll(waiter.PostAsync($"waiter/api/qr/requests/{id}/accept", new { }), other.PostAsync($"waiter/api/qr/requests/{id}/accept", new { }));
        Assert.Equal(1, both.Count(r => r.StatusCode == HttpStatusCode.OK));
        var loser = both.Single(r => r.StatusCode != HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.Conflict, loser.StatusCode);
        Assert.Equal("qr_already_decided", (await Phone.ErrorAsync(loser)).Code);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(DISTINCT round) FROM prep_tickets WHERE operation_id = $op", ("$op", id)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't2' AND paid_at IS NULL AND cancelled_at IS NULL"));

        // Without the CSRF header a page elsewhere cannot decide.
        var second = QrRequest("t2", (Espresso, "Café express", 2_500, 1, null));
        using var forged = await waiter.PostAsync($"waiter/api/qr/requests/{second}/accept", new { }, csrf: false);
        Assert.Equal(HttpStatusCode.Forbidden, forged.StatusCode);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM qr_requests WHERE id = $id AND status = 'pending'", ("$id", second)));
    }

    [Fact]
    public async Task Qr_refusals_need_a_reason_and_availability_is_checked_again_at_acceptance()
    {
        QrMenu(Espresso, Pizza);
        await _till.Client.LoginOperatorAsync(ManagerPin);
        var refused = QrRequest("t3", (Pizza, "Pizza margherita", 14_000, 1, null));
        Assert.Equal("invalid_reason", await FailsAsync(() => _till.Client.RejectQrAsync(refused, "  ")));
        var rejected = await _till.Client.RejectQrAsync(refused, "Produit indisponible");
        Assert.Equal((QrRequestStatuses.Rejected, "Produit indisponible", "Nadia"), (rejected.Status, rejected.Reason, rejected.DecidedByName));
        Assert.Equal("qr_already_decided", await FailsAsync(() => _till.Client.AcceptQrAsync(refused)));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't3'"));

        // Sold out since the customer ordered, or no longer offered by QR: refused, the request stays pending.
        var soldOut = QrRequest("t3", (Pizza, "Pizza margherita", 14_000, 1, null));
        _gateway.Execute("UPDATE products SET unavailable = 1 WHERE id = 'p-pizza';");
        Assert.Equal("product_unavailable", await FailsAsync(() => _till.Client.AcceptQrAsync(soldOut)));
        QrMenu(Espresso);
        Assert.Equal("product_unavailable", await FailsAsync(() => _till.Client.AcceptQrAsync(soldOut)));
        var gone = QrRequest("t-removed", (Espresso, "Café express", 2_500, 1, null));
        Assert.Equal("table_not_found", await FailsAsync(() => _till.Client.AcceptQrAsync(gone)));
        Assert.Equal(2, _gateway.Count("SELECT COUNT(*) FROM qr_requests WHERE status = 'pending'"));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't3'"));

        // Phase 2.4G: a branch price different from the one the customer confirmed is never applied silently.
        var priced = QrRequest("t3", (Espresso, "Café express", 2_500, 1, null));
        _gateway.Execute("UPDATE products SET price_minor = 2700 WHERE id = 'p-espresso';");
        Assert.Equal("price_changed", await FailsAsync(() => _till.Client.AcceptQrAsync(priced)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM qr_requests WHERE id = $id AND status = 'pending'", ("$id", priced)));
        _gateway.Execute("UPDATE products SET price_minor = 2500 WHERE id = 'p-espresso';");

        // What the customer asked is immutable on the gateway too.
        Assert.ThrowsAny<Exception>(() => _gateway.Execute("UPDATE qr_requests SET total_minor = 0 WHERE id = $id;", ("$id", soldOut)));
    }

    private async Task<QrRequestsSnapshot> RawQrAsync()
    {
        using var http = RawGateway.Http(_gateway);
        var token = await RawGateway.LoginAsync(http, _till, _gateway.BranchId);
        var (status, body) = await RawGateway.SendAsync(http, HttpMethod.Get, $"v1/branches/{_gateway.BranchId}/qr/requests", token);
        Assert.Equal(HttpStatusCode.OK, status);
        return JsonSerializer.Deserialize<QrRequestsSnapshot>(body, GatewayProtocol.Json)!;
    }
}
