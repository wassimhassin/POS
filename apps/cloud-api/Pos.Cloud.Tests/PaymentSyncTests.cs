using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>Phase 2.4A (doc 22): payments recorded on the branch reach the cloud once, unchanged and immutable.</summary>
public sealed class PaymentSyncTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private Guid _organization;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _organization = _cloud.CreateOrganization("Groupe Test");
        _business = _cloud.CreateBusiness(_organization, "Café Test");
    }

    public Task DisposeAsync() => _cloud.DisposeAsync().AsTask();

    [Fact]
    public async Task Floor_plan_rounds_transfer_and_merge_sync_and_merged_orders_are_final()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var floor = await a.Client.FloorAsync();
        floor = await a.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", floor.Revision, [new("salle", "Salle"), new("terrasse", "Terrasse")],
            [new("t1", 1, "salle", TableShapes.Round, 40, 40, 84, 84, 2), new("t2", 2, "salle", TableShapes.Square, 160, 40, 100, 100, 4),
             new("t5", 5, "terrasse", TableShapes.Rect, 300, 40, 184, 96, 6)]));
        var target = (await a.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", null, null, OrderModes.DineIn, "t1", 2, null,
            [new("p-espresso", 2)], true))).Order;
        target = (await a.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", target.Id, target.Version, OrderModes.DineIn, "t1", 2, null,
            [new("p-espresso", 2), new("p-pizza", 1)], true))).Order; // round 2
        target = (await a.Client.TransferOrderAsync(Wait.NewId(), target.Id, target.Version, "t5")).Order;
        var source = (await a.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", null, null, OrderModes.DineIn, "t2", 3, null,
            [new("p-crepe", 1)], false))).Order;
        var merged = await a.Client.MergeOrderAsync(Wait.NewId(), source.Id, source.Version, target.Id, target.Version);
        var take = (await a.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", null, null, OrderModes.Takeaway, null, null, "Yasmine",
            [new("p-eau", 1)], false))).Order;

        await branch.WaitSyncedAsync(_cloud);
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM branch_floors WHERE branch_id = @p0 AND revision = @p1 AND table_count = 3 AND layout -> 'tables' -> 2 ->> 'spaceId' = 'terrasse'",
            branch.BranchId, floor.Revision));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM orders WHERE id = @p0 AND status = 'submitted' AND mode = 'dine_in' AND table_id = 't5' AND table_number = 5 AND space_name = 'Terrasse' AND covers = 5 AND rounds = 2",
            Guid.Parse(target.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_lines WHERE order_id = @p0 AND product_id = 'p-crepe' AND quantity = 1 AND sent_quantity = 0", Guid.Parse(target.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_lines WHERE order_id = @p0 AND product_id = 'p-pizza' AND sent_quantity = 1", Guid.Parse(target.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM orders WHERE id = @p0 AND status = 'merged' AND merged_into_id = @p1 AND merged_at IS NOT NULL",
            Guid.Parse(source.Id), Guid.Parse(target.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM orders WHERE id = @p0 AND mode = 'takeaway' AND customer_name = 'Yasmine' AND table_id IS NULL", Guid.Parse(take.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'order_merged' AND event_id = @p1",
            branch.BranchId, Guid.Parse(SyncProtocol.DerivedEventId(merged.OperationId, SyncEventTypes.OrderMerged))));

        // A merged order is final in the cloud database too.
        var ex = Assert.ThrowsAny<Exception>(() => PostgresCluster.Instance.Execute(_cloud.Database, $"UPDATE orders SET covers = 1 WHERE id = '{source.Id}'"));
        Assert.Contains("final", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Cash_sessions_sync_with_movements_counts_and_the_frozen_report()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var s = (await a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 100_000, "Fond standard"))).Session;
        var order = (await a.Client.CreateOrderAsync(Wait.NewId(), null)).Order;
        order = (await a.Client.AddItemAsync(Wait.NewId(), order.Id, "p-espresso", 2)).Order; // 5,000
        await a.Client.RecordPaymentAsync(Wait.NewId(), order.Id, new RecordPaymentRequest(Wait.NewId(), order.Version, PaymentMethods.Cash, 5_000, 10_000));
        s = (await a.Client.CurrentCashSessionAsync())!;
        s = (await a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.Out, 20_000, "Remise au coffre", null))).Session;
        s = (await a.Client.CountCashAsync(Wait.NewId(), s.Id, new CashCountRequest("", s.Version, CashCountModes.Denominations,
            new Dictionary<string, int> { ["b50"] = 1, ["b20"] = 1, ["b10"] = 1, ["p5"] = 1, ["p500"] = 1 }, null))).Session; // 85,500
        var closed = (await a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", s.Version, "Erreur de rendu"))).Session;
        Assert.Equal((85_000L, 85_500L), (closed.ExpectedMinor!.Value, closed.CountedMinor!.Value));

        await branch.WaitSyncedAsync(_cloud);

        var id = Guid.Parse(s.Id);
        Assert.Equal(1, _cloud.Count(
            "SELECT COUNT(*) FROM cash_sessions WHERE branch_id = @p0 AND id = @p1 AND number = 1 AND status = 'closed' AND float_minor = 100000 AND expected_minor = 85000 AND counted_minor = 85500 AND diff_reason = 'Erreur de rendu'",
            branch.BranchId, id));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM cash_movements WHERE session_id = @p0 AND kind = 'out' AND amount_minor = 20000", id));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM cash_counts WHERE session_id = @p0 AND mode = 'denom' AND counted_minor = 85500 AND expected_minor = 85000", id));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_payments WHERE branch_id = @p0 AND cash_session_id = @p1", branch.BranchId, id));

        var key = _cloud.ReportKey(_organization, _business, branch.BranchId);
        var reported = Assert.Single(await _cloud.CashSessionsAsync(key, branch.BranchId)).Session;
        Assert.Equal(closed.Report.CashSalesMinor, reported.Report!.CashSalesMinor);
        Assert.Equal(5_000, reported.Report.CashSalesMinor);
        Assert.Equal(20_000, reported.Report.OutsMinor);
        Assert.Equal(1, reported.Counts[0].Counts!["b50"]);

        // Final and immutable in the cloud database too, whoever asks.
        foreach (var sql in new[] { "UPDATE cash_sessions SET counted_minor = 85000", "DELETE FROM cash_sessions", "UPDATE cash_movements SET amount_minor = 1", "DELETE FROM cash_counts" })
        {
            var ex = Assert.ThrowsAny<Exception>(() => PostgresCluster.Instance.Execute(_cloud.Database, sql));
            Assert.Matches("immutable|final once closed", ex.Message);
        }
    }

    [Fact]
    public async Task Mixed_payments_sync_with_the_settlement_and_cannot_be_altered_in_the_cloud()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        await a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 50_000, null)); // Phase 2.4B: no sale outside a cash session
        var order = (await a.Client.CreateOrderAsync(Wait.NewId(), "Table 2")).Order;
        order = (await a.Client.AddItemAsync(Wait.NewId(), order.Id, "p-espresso", 2)).Order; // 5,000
        order = (await a.Client.RecordPaymentAsync(Wait.NewId(), order.Id,
            new RecordPaymentRequest(Wait.NewId(), order.Version, PaymentMethods.Card, 2_000))).Order;
        order = (await a.Client.RecordPaymentAsync(Wait.NewId(), order.Id,
            new RecordPaymentRequest(Wait.NewId(), order.Version, PaymentMethods.Cash, 3_000, 10_000))).Order;
        Assert.Equal(SharedOrderStatus.Paid, order.Status);

        await branch.WaitSyncedAsync(_cloud);

        var id = Guid.Parse(order.Id);
        Assert.Equal(1, _cloud.Count(
            "SELECT COUNT(*) FROM orders WHERE branch_id = @p0 AND id = @p1 AND status = 'paid' AND paid_at IS NOT NULL AND net_minor = 5000 AND paid_minor = 5000 AND refunded_minor = 0",
            branch.BranchId, id));
        Assert.Equal(2, _cloud.Count("SELECT COUNT(*) FROM order_payments WHERE branch_id = @p0 AND order_id = @p1", branch.BranchId, id));
        Assert.Equal(1, _cloud.Count(
            "SELECT COUNT(*) FROM order_payments WHERE order_id = @p0 AND seq = 2 AND method = 'cash' AND amount_minor = 3000 AND tendered_minor = 10000 AND change_minor = 7000",
            id));

        // Reports carry the payments; the paid filter works.
        var key = _cloud.ReportKey(_organization, _business, branch.BranchId);
        var paid = await _cloud.OrdersAsync(key, branch.BranchId, "paid");
        var reported = Assert.Single(paid).Order;
        Assert.Equal([2_000L, 3_000L], reported.Payments!.Select(p => p.AmountMinor));
        Assert.NotNull(reported.PaidAt);

        // Immutable in the cloud database too, whoever asks.
        foreach (var sql in new[] { "UPDATE order_payments SET amount_minor = 1", "DELETE FROM order_payments" })
        {
            var ex = Assert.ThrowsAny<Exception>(() => PostgresCluster.Instance.Execute(_cloud.Database, sql));
            Assert.Contains("financial records are immutable", ex.Message, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task Inconsistent_or_altered_settlements_are_rejected()
    {
        var branch = _cloud.CreateBranch(_business, "Nord");
        using var gateway = await RawGatewayClient.RegisterAsync(_cloud, branch);
        var e = TestEvents.Order(1, 1, quantity: 2); // 5,000
        var o = e.Order!;
        var now = o.CreatedAt;
        var terminal = Guid.NewGuid().ToString("D");
        const string precise = "2026-11-18T10:00:00.1234567+00:00"; // finer than PostgreSQL's microseconds, as the gateway writes them
        SyncPayment Payment(int seq, long amount, string method = "cash", long change = 0) =>
            new(Guid.NewGuid().ToString("D"), seq, method, amount, amount + change, change, null, null, null, null, null, terminal, precise);
        SyncEvent Paying(SyncOrder order, string type = SyncEventTypes.RecordPayment) => e with { EventId = Guid.NewGuid().ToString("D"), Type = type, Order = order };

        var paid = o with { Status = SyncOrderStatus.Paid, PaidAt = now, Payments = [Payment(1, 5_000, change: 5_000)] };
        SyncOrder[] invalid =
        [
            paid with { Payments = [Payment(1, 6_000)] }, // more than the total
            paid with { Payments = [Payment(2, 5_000)] }, // sequence gap
            paid with { Payments = [Payment(1, 5_000, "card", 100)] }, // change on a card
            paid with { Status = SyncOrderStatus.Open }, // paid_at without the paid status
            o, // a payment event without a payment
            paid with { Discount = new SyncDiscount("pct", 10_000, 400, "Fidélité", null, null, now) }, // 10 % of 5,000 is 500
        ];
        foreach (var order in invalid)
        {
            var result = await gateway.SendOkAsync(Paying(order));
            Assert.Equal(SyncRejectionCodes.EventRejected, result.Rejected?.Code);
        }

        var refundOnCard = paid with { Refunds = [new SyncRefund(Guid.NewGuid().ToString("D"), 1, "card", 1_000, "Erreur", null, null, terminal, now)] };
        Assert.Equal(SyncRejectionCodes.EventRejected, (await gateway.SendOkAsync(Paying(refundOnCard, SyncEventTypes.Refund))).Rejected?.Code);
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM order_payments WHERE branch_id = @p0", branch));

        // A valid settlement is accepted; a later snapshot that alters the recorded payment is refused.
        Assert.Null((await gateway.SendOkAsync(Paying(paid))).Rejected);
        // The same payment in a later snapshot (another batch, read back from PostgreSQL) is recognised as unchanged.
        var later = paid with { Version = 2, Label = "Table 1" };
        Assert.Null((await gateway.SendOkAsync(Paying(later) with { Sequence = 2 })).Rejected);
        var altered = paid with { Version = 3, Payments = [paid.Payments![0] with { AmountMinor = 4_000, TenderedMinor = 9_000 }] };
        var refused = await gateway.SendOkAsync(Paying(altered) with { Sequence = 3 });
        Assert.Equal(SyncRejectionCodes.EventRejected, refused.Rejected?.Code);
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_payments WHERE branch_id = @p0 AND amount_minor = 5000 AND change_minor = 5000", branch));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM orders WHERE branch_id = @p0 AND version = 2 AND label = 'Table 1' AND status = 'paid'", branch)); // refused event changed nothing
    }
}
