using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4A (doc 22): payments recorded by the gateway, authoritative across tills. This branch has no staff, so payments are
/// attributed to the terminal; discounts and refunds (which need a person) are covered with staff by the checkout E2E.
/// </summary>
public sealed class PaymentTests : IAsyncLifetime
{
    private readonly GatewayProcess _gateway = new();
    private SimTerminal _a = null!;
    private SimTerminal _b = null!;

    public async Task InitializeAsync()
    {
        await _gateway.StartAsync();
        _a = await SimTerminal.EnrolledAsync(_gateway, "Caisse A");
        _b = await SimTerminal.EnrolledAsync(_gateway, "Caisse B");
        // Phase 2.4B: money is only taken in an open cash session of the till.
        await _a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 100_000, null));
        await _b.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 100_000, null));
    }

    public async Task DisposeAsync()
    {
        await _a.DisposeAsync();
        await _b.DisposeAsync();
        await _gateway.DisposeAsync();
    }

    /// <summary>2 espresso (2,500) + 1 pizza (14,000) = 19,000.</summary>
    private async Task<SharedOrder> OrderAsync()
    {
        var id = (await _a.Client.CreateOrderAsync(Wait.NewId(), null)).Order.Id;
        await _a.Client.AddItemAsync(Wait.NewId(), id, "p-espresso", 2);
        return (await _a.Client.AddItemAsync(Wait.NewId(), id, "p-pizza", 1)).Order;
    }

    private static RecordPaymentRequest Pay(SharedOrder o, string method, long amount, long? tendered = null) =>
        new(Wait.NewId(), o.Version, method, amount, tendered);

    [Fact]
    public async Task Cash_with_change_settles_the_order()
    {
        var o = await OrderAsync();
        Assert.Equal((19_000L, 19_000L), (o.NetMinor, o.DueMinor));

        var paid = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 19_000, 20_000))).Order;

        Assert.Equal(SharedOrderStatus.Paid, paid.Status);
        Assert.NotNull(paid.PaidAt);
        Assert.Equal(0, paid.DueMinor);
        var p = Assert.Single(paid.Payments!);
        Assert.Equal((19_000L, 20_000L, 1_000L, "Caisse A"), (p.AmountMinor, p.TenderedMinor, p.ChangeMinor, p.TerminalName));
        await _b.WaitUntilAsync(() => _b.Client.Order(o.Id)?.Status == SharedOrderStatus.Paid, "B sees the settled order");
    }

    [Fact]
    public async Task Mixed_partial_payments_track_the_remaining_balance_exactly()
    {
        var o = await OrderAsync();
        var afterCard = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Card, 7_333))).Order;
        Assert.Equal((7_333L, 11_667L, SharedOrderStatus.Open), (afterCard.PaidMinor, afterCard.DueMinor, afterCard.Status));

        var afterCash = (await _b.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(afterCard, PaymentMethods.Cash, 11_667, 15_000))).Order;
        Assert.Equal((19_000L, 0L, SharedOrderStatus.Paid), (afterCash.PaidMinor, afterCash.DueMinor, afterCash.Status));
        Assert.Equal(["Caisse A", "Caisse B"], afterCash.Payments!.Select(x => x.TerminalName));
        Assert.Equal(2, _gateway.Count("SELECT COUNT(*) FROM order_payments WHERE order_id = $id;", ("$id", o.Id)));
    }

    [Fact]
    public async Task Overpayment_and_invalid_tenders_are_refused()
    {
        var o = await OrderAsync();
        await AssertCode("amount_exceeds_due", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Card, 19_001)));
        await AssertCode("invalid_tendered", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 19_000, 18_000)));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM order_payments WHERE order_id = $id;", ("$id", o.Id)));
    }

    [Fact]
    public async Task Concurrent_payments_from_two_tills_never_exceed_the_amount_due()
    {
        var o = await OrderAsync();
        await _b.WaitUntilAsync(() => _b.Client.Order(o.Id)?.Version == o.Version, "B up to date");

        // Both tills try to collect the full amount at the same time: exactly one wins.
        var outcomes = await Task.WhenAll(
            Settle(_a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 19_000))),
            Settle(_b.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Card, 19_000))));

        Assert.Single(outcomes, x => x is null);
        Assert.Equal(19_000, _gateway.Count("SELECT COALESCE(SUM(amount_minor), 0) FROM order_payments WHERE order_id = $id;", ("$id", o.Id)));
    }

    [Fact]
    public async Task A_replayed_payment_is_recorded_once()
    {
        var o = await OrderAsync();
        var key = Wait.NewId();
        var request = Pay(o, PaymentMethods.Cash, 5_000);
        var first = await _a.Client.RecordPaymentAsync(key, o.Id, request);
        var again = await _a.Client.RecordPaymentAsync(key, o.Id, request);

        Assert.Equal(first.Order.Version, again.Order.Version);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM order_payments WHERE order_id = $id;", ("$id", o.Id)));
        await AssertCode("idempotency_key_reused", () => _a.Client.RecordPaymentAsync(key, o.Id, request with { AmountMinor = 6_000 }));
    }

    [Fact]
    public async Task Equal_parts_are_fixed_at_the_first_part_and_settle_to_the_millime()
    {
        var o = await OrderAsync();
        // 19,000 / 3 = 6,334 + 6,333 + 6,333.
        var p1 = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Card, 6_334, null, PaymentAllocations.Part, 0, 3))).Order;
        Assert.Equal((3, 19_000L), (p1.SplitParts, p1.SplitBaseMinor));
        await AssertCode("part_already_paid", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), p1.Version, PaymentMethods.Card, 6_333, null, PaymentAllocations.Part, 0, 3)));
        await AssertCode("part_amount_mismatch", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), p1.Version, PaymentMethods.Card, 6_000, null, PaymentAllocations.Part, 1, 3)));
        await AssertCode("split_locked", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), p1.Version, PaymentMethods.Card, 4_750, null, PaymentAllocations.Part, 1, 4)));

        var p2 = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), p1.Version, PaymentMethods.Cash, 6_333, 10_000, PaymentAllocations.Part, 2, 3))).Order;
        var p3 = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), p2.Version, PaymentMethods.Cash, 6_333, null, PaymentAllocations.Part, 1, 3))).Order;
        Assert.Equal((SharedOrderStatus.Paid, 19_000L), (p3.Status, p3.PaidMinor));
        Assert.Equal(["Part 1 sur 3", "Part 3 sur 3", "Part 2 sur 3"], p3.Payments!.Select(x => x.Label));
    }

    [Fact]
    public async Task Items_payments_are_priced_by_the_gateway()
    {
        var o = await OrderAsync();
        await AssertCode("items_amount_mismatch", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Card, 2_000, null, PaymentAllocations.Items, Items: [new PaymentItem("p-espresso", 1)])));
        var one = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Card, 2_500, null, PaymentAllocations.Items, Items: [new PaymentItem("p-espresso", 1)]))).Order;
        await AssertCode("items_exceed_order", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), one.Version, PaymentMethods.Card, 5_000, null, PaymentAllocations.Items, Items: [new PaymentItem("p-espresso", 2)])));
        var rest = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), one.Version, PaymentMethods.Cash, 16_500, null, PaymentAllocations.Items,
                Items: [new PaymentItem("p-espresso", 1), new PaymentItem("p-pizza", 1)]))).Order;
        Assert.Equal(SharedOrderStatus.Paid, rest.Status);
    }

    [Fact]
    public async Task Paid_lines_are_frozen_and_financial_records_immutable()
    {
        var o = await OrderAsync();
        var paid = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 5_000))).Order;

        await AssertCode("order_has_payments", () => _a.Client.AddItemAsync(Wait.NewId(), o.Id, "p-espresso", 1));
        await AssertCode("order_has_payments", () => _a.Client.SetQuantityAsync(Wait.NewId(), o.Id, "p-pizza", 0, paid.Version));
        // Cancelling needs identified staff (refund_required with staff is covered by the checkout E2E).
        await AssertCode("staff_required", () => _a.Client.CancelOrderAsync(Wait.NewId(), o.Id, paid.Version, "Client parti", null));

        // The financial records are immutable in the database itself.
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM order_payments WHERE order_id = $id;", ("$id", o.Id)));
        Assert.Equal(4, _gateway.Count("SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'order_%_immutable_%';"));
        foreach (var sql in new[] { "UPDATE order_payments SET amount_minor = 1 WHERE order_id = $id;", "DELETE FROM order_payments WHERE order_id = $id;" })
        {
            using var connection = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(_gateway.DataDir, "gateway.db")};Pooling=False;Default Timeout=5");
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = sql;
            command.Parameters.AddWithValue("$id", o.Id);
            var ex = Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() => command.ExecuteNonQuery());
            Assert.Contains("financial_record_immutable", ex.Message, StringComparison.Ordinal);
        }

        // A sent, unpaid order stays payable.
        var submitted = (await _a.Client.SubmitAsync(Wait.NewId(), o.Id, paid.Version)).Order;
        var settled = (await _b.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(submitted, PaymentMethods.Card, 14_000))).Order;
        Assert.Equal(SharedOrderStatus.Paid, settled.Status);
        await AssertCode("order_paid", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(settled, PaymentMethods.Cash, 1)));
    }

    [Fact]
    public async Task Discounts_and_refunds_need_identified_staff()
    {
        var o = await OrderAsync();
        await AssertCode("staff_required", () => _a.Client.SetDiscountAsync(Wait.NewId(), o.Id,
            new SetDiscountRequest(Wait.NewId(), o.Version, DiscountKinds.Percent, 10_000, "Fidélité")));
        var paid = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 19_000))).Order;
        await AssertCode("staff_required", () => _a.Client.RefundAsync(Wait.NewId(), o.Id,
            new RefundRequest(Wait.NewId(), paid.Version, PaymentMethods.Cash, 1_000, "Réclamation client")));
    }

    [Fact]
    public async Task Payments_are_queued_for_the_cloud_with_the_settlement()
    {
        var o = await OrderAsync();
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, Pay(o, PaymentMethods.Cash, 19_000, 20_000));
        Assert.Equal(1, _gateway.Count(
            "SELECT COUNT(*) FROM sync_outbox WHERE type = 'record_payment' AND payload LIKE '%\"paidAt\"%' AND payload LIKE '%\"changeMinor\":1000%' AND payload LIKE $id;",
            ("$id", $"%{o.Id}%")));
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
}
