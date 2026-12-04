using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4C (doc 24): floor plan, dine-in/takeaway orders, rounds, transfer, merge, bill request, release, history and
/// the branch-wide report print counter, against a real gateway process with two tills (no staff: the terminal acts).
/// Permissions with staff are covered by the tables-orders E2E.
/// </summary>
public sealed class TablesOrdersTests : IAsyncLifetime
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

    private static readonly FloorSpace[] Spaces = [new("salle", "Salle"), new("terrasse", "Terrasse")];

    private static FloorTable[] Tables() =>
    [
        new("t1", 1, "salle", TableShapes.Round, 40, 40, 84, 84, 2),
        new("t2", 2, "salle", TableShapes.Square, 160, 40, 100, 100, 4),
        new("t3", 3, "salle", TableShapes.Rect, 300, 40, 184, 96, 6),
        new("t10", 10, "terrasse", TableShapes.Round, 40, 40, 84, 84, 2),
    ];

    private async Task<FloorLayout> SeedFloorAsync()
    {
        var current = await _a.Client.FloorAsync();
        return await _a.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", current.Revision, Spaces, Tables()));
    }

    private static Task<OperationResult> SaveAsync(SimTerminal t, SharedOrder? order, string mode, string? table, int? covers, bool send,
        params (string Product, int Quantity)[] lines) =>
        t.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", order?.Id, order?.Version, mode, table, covers, null,
            [.. lines.Select(l => new OrderLineQuantity(l.Product, l.Quantity))], send));

    [Fact]
    public async Task Floor_plan_is_versioned_validated_and_pushed_to_other_tills()
    {
        var initial = await _a.Client.FloorAsync();
        Assert.Equal(("salle", "Salle"), (initial.Spaces.Single().Id, initial.Spaces.Single().Name));
        Assert.Empty(initial.Tables);

        var saved = await SeedFloorAsync();
        Assert.Equal(initial.Revision + 1, saved.Revision);
        await _b.WaitUntilAsync(() => _b.Client.Floor?.Revision == saved.Revision, "floor pushed to B");
        Assert.Equal(4, _b.Client.Floor!.Tables.Count);

        // A second save at the old revision (another till editing at the same time) is refused with the current plan kept.
        await AssertCode("floor_conflict", () => _b.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", initial.Revision, Spaces, Tables())));
        await AssertCode("duplicate_table_number", () => _a.Client.SaveFloorAsync(Wait.NewId(),
            new SaveFloorRequest("", saved.Revision, Spaces, [.. Tables(), new FloorTable("t4", 1, "salle", TableShapes.Round, 600, 300, 84, 84, 2)])));
        await AssertCode("invalid_floor", () => _a.Client.SaveFloorAsync(Wait.NewId(),
            new SaveFloorRequest("", saved.Revision, Spaces, [new FloorTable("t1", 1, "salle", TableShapes.Round, 880, 40, 84, 84, 2)]))); // outside the plan

        // Idempotent: the same operation id returns the same revision without a second save.
        var op = Wait.NewId();
        var moved = Tables();
        moved[0] = moved[0] with { X = 60, Y = 60 };
        var first = await _a.Client.SaveFloorAsync(op, new SaveFloorRequest("", saved.Revision, Spaces, moved));
        var again = await _a.Client.SaveFloorAsync(op, new SaveFloorRequest("", saved.Revision, Spaces, moved));
        Assert.Equal(first.Revision, again.Revision);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM floor_revisions WHERE operation_id = $op;", ("$op", op)));
        Assert.Equal(2, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'floor_published';"));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'floor_published' AND payload LIKE '%\"x\":60%';"));
    }

    [Fact]
    public async Task One_active_order_per_table_with_rounds_sent_quantities_and_bill_request()
    {
        await SeedFloorAsync();
        var created = await SaveAsync(_a, null, OrderModes.DineIn, "t2", 3, false, ("p-espresso", 2), ("p-pizza", 1));
        var order = created.Order;
        Assert.Equal((OrderModes.DineIn, "t2", 2, "Salle", 3, SharedOrderStatus.Open, 1L), (order.Mode, order.TableId, order.TableNumber, order.SpaceName, order.Covers, order.Status, order.Version));
        Assert.All(order.Lines, l => Assert.Equal(0, l.SentQuantity));

        // Another till cannot open the same table (concurrent openings: exactly one wins).
        await AssertCode("table_occupied", () => SaveAsync(_b, null, OrderModes.DineIn, "t2", 2, false, ("p-eau", 1)));
        var race = await Task.WhenAll(Enumerable.Range(0, 4).Select(i => Settle(SaveAsync(i % 2 == 0 ? _a : _b, null, OrderModes.DineIn, "t3", 2, false, ("p-eau", 1)))));
        Assert.Equal(1, race.Count(e => e is null));
        Assert.All(race.Where(e => e is not null), e => Assert.Equal("table_occupied", e!.Code));

        // Round 1: everything; round 2: only what was added since.
        var sent = await SaveAsync(_a, order, OrderModes.DineIn, "t2", 3, true, ("p-espresso", 2), ("p-pizza", 1));
        Assert.Equal((SharedOrderStatus.Submitted, 1), (sent.Order.Status, sent.Order.Rounds));
        Assert.Equal(["bar", "kitchen"], sent.PrintIntents.Select(i => i.StationId).Order());
        Assert.All(sent.Order.Lines, l => Assert.Equal(l.Quantity, l.SentQuantity));

        await AssertCode("line_sent", () => SaveAsync(_b, sent.Order, OrderModes.DineIn, "t2", 3, false, ("p-espresso", 1), ("p-pizza", 1)));
        await AssertCode("nothing_to_send", () => SaveAsync(_b, sent.Order, OrderModes.DineIn, "t2", 3, true, ("p-espresso", 2), ("p-pizza", 1)));
        var second = await SaveAsync(_b, sent.Order, OrderModes.DineIn, "t2", 3, true, ("p-espresso", 3), ("p-pizza", 1), ("p-crepe", 1));
        Assert.Equal(2, second.Order.Rounds);
        Assert.Equal(["bar", "kitchen"], second.PrintIntents.Select(i => i.StationId).Order());
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_intents WHERE order_id = $o AND round = 2 AND station_id = 'bar';", ("$o", order.Id)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM print_jobs j JOIN print_intents i ON i.print_job_id = j.id WHERE i.order_id = $o AND i.round = 2 AND i.station_id = 'bar' AND json_extract(j.source_json, '$.prep.place') LIKE 'Table 2%' AND json_extract(j.source_json, '$.prep.round') = 2;", ("$o", order.Id)));

        // Stale version from till A → conflict with the current order; the same operation replayed → same result, nothing re-applied.
        await AssertCode("version_conflict", () => SaveAsync(_a, sent.Order, OrderModes.DineIn, "t2", 3, false, ("p-espresso", 4), ("p-pizza", 1), ("p-crepe", 1)));
        var op = Wait.NewId();
        var request = new SaveOrderRequest("", order.Id, second.Order.Version, OrderModes.DineIn, "t2", 3, null,
            [new("p-espresso", 3), new("p-pizza", 1), new("p-crepe", 1), new("p-eau", 2)], false);
        var once = await _a.Client.SaveOrderAsync(op, request);
        var twice = await _a.Client.SaveOrderAsync(op, request);
        Assert.True(twice.Replayed);
        Assert.Equal(once.Order.Version, twice.Order.Version);

        // Payment pending.
        var bill = await _b.Client.RequestBillAsync(Wait.NewId(), order.Id, once.Order.Version, true);
        Assert.NotNull(bill.Order.BillRequestedAt);
        await _a.WaitUntilAsync(() => _a.Client.Order(order.Id)?.BillRequestedAt is not null, "bill request pushed to A");
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'request_bill' AND payload LIKE '%\"billRequestedAt\":\"%';"));
    }

    [Fact]
    public async Task Transfer_goes_to_a_free_table_only_and_paid_orders_cannot_move_or_merge()
    {
        await SeedFloorAsync();
        var o1 = (await SaveAsync(_a, null, OrderModes.DineIn, "t1", 2, true, ("p-espresso", 2))).Order;
        var o2 = (await SaveAsync(_a, null, OrderModes.DineIn, "t2", 2, false, ("p-pizza", 1))).Order;

        await AssertCode("table_occupied", () => _a.Client.TransferOrderAsync(Wait.NewId(), o1.Id, o1.Version, "t2"));
        await AssertCode("same_table", () => _a.Client.TransferOrderAsync(Wait.NewId(), o1.Id, o1.Version, "t1"));
        var moved = (await _b.Client.TransferOrderAsync(Wait.NewId(), o1.Id, o1.Version, "t10")).Order;
        Assert.Equal((10, "Terrasse", o1.Number), (moved.TableNumber, moved.SpaceName, moved.Number));
        var reuse = (await SaveAsync(_a, null, OrderModes.DineIn, "t1", 1, false, ("p-eau", 1))).Order; // t1 is free again
        Assert.Equal("t1", reuse.TableId);

        // A table with an active order cannot be removed from the plan.
        var floor = await _a.Client.FloorAsync();
        await AssertCode("table_in_use", () => _a.Client.SaveFloorAsync(Wait.NewId(),
            new SaveFloorRequest("", floor.Revision, Spaces, [.. floor.Tables.Where(t => t.Id != "t10")])));

        // Paid: final, the table is free, no transfer or merge.
        await _a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 10_000, null));
        var paid = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o2.Id, new RecordPaymentRequest("", o2.Version, PaymentMethods.Card, 14_000))).Order;
        Assert.Equal(SharedOrderStatus.Paid, paid.Status);
        await AssertCode("order_paid", () => _a.Client.TransferOrderAsync(Wait.NewId(), paid.Id, paid.Version, "t3"));
        await AssertCode("order_paid", () => _a.Client.MergeOrderAsync(Wait.NewId(), reuse.Id, reuse.Version, paid.Id, paid.Version));
        await AssertCode("order_paid", () => _a.Client.MergeOrderAsync(Wait.NewId(), paid.Id, paid.Version, reuse.Id, reuse.Version));
        Assert.Equal("t2", (await SaveAsync(_b, null, OrderModes.DineIn, "t2", 2, false, ("p-eau", 1))).Order.TableId);

        // Partially paid: no merge (money stays with its order).
        var current = _a.Client.Order(moved.Id)!;
        var part = (await _a.Client.RecordPaymentAsync(Wait.NewId(), moved.Id, new RecordPaymentRequest("", current.Version, PaymentMethods.Cash, 1_000, 1_000))).Order;
        await AssertCode("merge_has_payments", () => _a.Client.MergeOrderAsync(Wait.NewId(), reuse.Id, reuse.Version, part.Id, part.Version));
        await AssertCode("order_has_payments", () => SaveAsync(_a, part, OrderModes.DineIn, "t10", 2, false, ("p-espresso", 3)));
    }

    [Fact]
    public async Task Merge_moves_lines_and_covers_keeps_the_target_number_and_refuses_price_conflicts()
    {
        await SeedFloorAsync();
        var target = (await SaveAsync(_a, null, OrderModes.DineIn, "t1", 2, true, ("p-espresso", 2), ("p-pizza", 1))).Order;
        var source = (await SaveAsync(_b, null, OrderModes.DineIn, "t3", 4, false, ("p-espresso", 1), ("p-crepe", 2))).Order;
        source = (await SaveAsync(_b, source, OrderModes.DineIn, "t3", 4, true, ("p-espresso", 1), ("p-crepe", 2))).Order;
        source = (await SaveAsync(_b, source, OrderModes.DineIn, "t3", 4, false, ("p-espresso", 1), ("p-crepe", 2), ("p-eau", 1))).Order; // unsent line

        await AssertCode("version_conflict", () => _a.Client.MergeOrderAsync(Wait.NewId(), source.Id, source.Version, target.Id, target.Version - 1));
        var op = Wait.NewId();
        var merged = await _a.Client.MergeOrderAsync(op, source.Id, source.Version, target.Id, target.Version);
        var t = merged.Order;
        Assert.Equal((target.Number, "t1", 6, SharedOrderStatus.Submitted), (t.Number, t.TableId, t.Covers, t.Status));
        Assert.Equal([("p-espresso", 3, 3), ("p-pizza", 1, 1), ("p-crepe", 2, 2), ("p-eau", 1, 0)], t.Lines.Select(l => (l.ProductId, l.Quantity, l.SentQuantity)));
        Assert.Equal(2_500 * 3 + 14_000 + 8_000 * 2 + 1_500, t.TotalMinor);
        var s = Assert.Single(merged.Related!);
        Assert.Equal((SharedOrderStatus.Merged, target.Id, target.Number), (s.Status, s.MergedIntoId, s.MergedIntoNumber));
        await _b.WaitUntilAsync(() => _b.Client.Order(source.Id)?.Status == SharedOrderStatus.Merged, "merge pushed to B");

        // One operation, two cloud events (the merged order's id is derived and stable); the table of the source is free.
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'merge_order' AND event_id = $op;", ("$op", op)));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'order_merged' AND event_id = $id;", ("$id", DerivedEventId(op, "order_merged"))));
        Assert.Equal("t3", (await SaveAsync(_a, null, OrderModes.DineIn, "t3", 1, false, ("p-eau", 1))).Order.TableId);
        await AssertCode("order_merged", () => SaveAsync(_a, s, OrderModes.DineIn, null, null, false, ("p-eau", 1)));

        // The same product at two prices (catalog changed between the orders) is refused.
        _gateway.Execute("UPDATE shared_order_lines SET unit_price_minor = 2700 WHERE order_id = $o AND product_id = 'p-espresso';", ("$o", t.Id));
        var other = (await SaveAsync(_b, null, OrderModes.Takeaway, null, null, false, ("p-espresso", 1))).Order;
        var fresh = await _a.Client.GetOrderAsync(t.Id);
        await AssertCode("merge_price_conflict", () => _a.Client.MergeOrderAsync(Wait.NewId(), other.Id, other.Version, fresh.Id, fresh.Version));
    }

    [Fact]
    public async Task Takeaway_discard_history_and_cross_terminal_report_copies()
    {
        await SeedFloorAsync();
        var take = (await _a.Client.SaveOrderAsync(Wait.NewId(), new SaveOrderRequest("", null, null, OrderModes.Takeaway, null, null, "Yasmine",
            [new("p-sandwich-thon", 2)], true))).Order;
        Assert.Equal((OrderModes.Takeaway, "Yasmine", (string?)null), (take.Mode, take.CustomerName, take.TableId));
        await AssertCode("invalid_table", () => SaveAsync(_a, null, OrderModes.Takeaway, "t1", null, false, ("p-eau", 1)));
        await AssertCode("table_required", () => SaveAsync(_a, null, OrderModes.DineIn, null, 2, true, ("p-eau", 1)));

        // An opened table left empty is released; a sent order needs a cancellation.
        var empty = (await SaveAsync(_b, null, OrderModes.DineIn, "t1", 2, false)).Order;
        Assert.Empty(empty.Lines);
        var released = (await _b.Client.DiscardOrderAsync(Wait.NewId(), empty.Id, empty.Version)).Order;
        Assert.Equal(SharedOrderStatus.Discarded, released.Status);
        await AssertCode("cancel_required", () => _a.Client.DiscardOrderAsync(Wait.NewId(), take.Id, take.Version));

        var h = await _a.Client.OrderHistoryAsync("yasmine", null, null, null, null, null, null);
        Assert.Equal(take.Id, Assert.Single(h.Orders).Id);
        Assert.Equal(take.Id, Assert.Single((await _a.Client.OrderHistoryAsync("thon", null, OrderModes.Takeaway, null, null, null, null)).Orders).Id);
        Assert.Equal(empty.Id, Assert.Single((await _a.Client.OrderHistoryAsync(null, SharedOrderStatus.Discarded, null, null, null, null, null)).Orders).Id);
        Assert.Equal(take.Id, Assert.Single((await _a.Client.OrderHistoryAsync("#" + take.Number.ToString(System.Globalization.CultureInfo.InvariantCulture), null, null, null, null, null, null)).Orders).Id);
        var page = await _a.Client.OrderHistoryAsync(null, null, null, null, null, 1, null);
        Assert.True(page.More);
        Assert.Empty((await _a.Client.OrderHistoryAsync(null, null, null, DateTimeOffset.UtcNow.AddDays(1).ToString("O"), null, null, null)).Orders);

        // Closing report copies are counted for the branch: the second till reprinting gets a DUPLICATA number.
        var session = (await _a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 10_000, null))).Session;
        await AssertCode("cash_session_open", () => _a.Client.RecordCashReportPrintAsync(Wait.NewId(), session.Id, false));
        var counted = (await _a.Client.CountCashAsync(Wait.NewId(), session.Id, new CashCountRequest("", session.Version, CashCountModes.Manual, null, 10_000))).Session;
        await _a.Client.CloseCashSessionAsync(Wait.NewId(), session.Id, new CloseCashSessionRequest("", counted.Version, null, null));
        var printOp = Wait.NewId();
        Assert.Equal(1, await _a.Client.RecordCashReportPrintAsync(printOp, session.Id, false));
        Assert.Equal(1, await _a.Client.RecordCashReportPrintAsync(printOp, session.Id, false)); // retry: same copy
        await AssertCode("duplicate_confirmation_required", () => _b.Client.RecordCashReportPrintAsync(Wait.NewId(), session.Id, false));
        Assert.Equal(2, await _b.Client.RecordCashReportPrintAsync(Wait.NewId(), session.Id, true));
    }

    /// <summary>Same derivation as <c>SyncProtocol.DerivedEventId</c> (this project does not reference the sync contracts).</summary>
    private static string DerivedEventId(string operationId, string eventType)
    {
        var hash = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(operationId + "\n" + eventType));
        hash[6] = (byte)((hash[6] & 0x0F) | 0x50);
        hash[8] = (byte)((hash[8] & 0x3F) | 0x80);
        return new Guid(hash.AsSpan(0, 16), bigEndian: true).ToString("D");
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
