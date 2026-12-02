using Microsoft.Data.Sqlite;
using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4B (doc 23): cash sessions held by the gateway. This branch has no staff (the terminal acts and may see the
/// expected cash); the blind view and manager approvals with staff are covered by the cash-session E2E.
/// </summary>
public sealed class CashSessionTests : IAsyncLifetime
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

    /// <summary>2 espresso (2,500) + 1 pizza (14,000) = 19,000.</summary>
    private static async Task<SharedOrder> OrderAsync(SimTerminal t)
    {
        var id = (await t.Client.CreateOrderAsync(Wait.NewId(), null)).Order.Id;
        await t.Client.AddItemAsync(Wait.NewId(), id, "p-espresso", 2);
        return (await t.Client.AddItemAsync(Wait.NewId(), id, "p-pizza", 1)).Order;
    }

    private static Task<CashSession> OpenAsync(SimTerminal t, long floatMinor = 150_000) =>
        t.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", floatMinor, "Fond complété en pièces de 1 DT")).ContinueWith(r => r.Result.Session);

    [Fact]
    public async Task No_sale_outside_an_open_session_and_one_session_per_terminal()
    {
        var o = await OrderAsync(_a);
        await AssertCode("cash_session_required", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id,
            new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Card, 19_000)));
        Assert.Null(await _a.Client.CurrentCashSessionAsync());

        // Two concurrent openings on the same till: exactly one session.
        var attempts = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Settle(OpenAsync(_a))));
        Assert.Equal(1, attempts.Count(e => e is null));
        Assert.All(attempts.Where(e => e is not null), e => Assert.Equal("cash_session_open", e!.Code));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM cash_sessions WHERE status = 'open';"));

        var session = (await _a.Client.CurrentCashSessionAsync())!;
        Assert.Equal(("Z-0001", "Caisse A", 150_000L, "Fond complété en pièces de 1 DT"), (session.Code, session.TerminalName, session.FloatMinor, session.OpenNote));
        Assert.Null(await _b.Client.CurrentCashSessionAsync()); // per terminal
        Assert.Equal("Z-0002", (await OpenAsync(_b)).Code);

        var paid = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Card, 19_000))).Order;
        Assert.Equal(SharedOrderStatus.Paid, paid.Status);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM order_payments WHERE cash_session_id = $s;", ("$s", session.Id)));
    }

    [Fact]
    public async Task Expected_cash_is_exact_in_millimes()
    {
        var session = await OpenAsync(_a);
        var o1 = await OrderAsync(_a);
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o1.Id, new RecordPaymentRequest(Wait.NewId(), o1.Version, PaymentMethods.Cash, 19_000, 20_000));
        var o2 = await OrderAsync(_a);
        var part = (await _a.Client.RecordPaymentAsync(Wait.NewId(), o2.Id, new RecordPaymentRequest(Wait.NewId(), o2.Version, PaymentMethods.Card, 7_333))).Order;
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o2.Id, new RecordPaymentRequest(Wait.NewId(), part.Version, PaymentMethods.Cash, 11_667, 12_000));
        var o3 = await OrderAsync(_a); // partially paid, in cash
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o3.Id, new RecordPaymentRequest(Wait.NewId(), o3.Version, PaymentMethods.Cash, 4_005, 5_000));

        session = (await _a.Client.CurrentCashSessionAsync())!;
        session = (await _a.Client.CashMovementAsync(Wait.NewId(), session.Id,
            new CashMovementRequest("", session.Version, CashMovementKinds.In, 20_000, "Monnaie", "Pièces de 1 et 2 DT"))).Session;
        session = (await _a.Client.CashMovementAsync(Wait.NewId(), session.Id,
            new CashMovementRequest("", session.Version, CashMovementKinds.Out, 25_000, "Achat fournisseur", "Pain"))).Session;

        // 150,000 float + 19,000 + 11,667 + 4,005 cash (change given back is not kept) + 20,000 in − 25,000 out.
        Assert.Equal(179_672, session.ExpectedMinor);
        var r = session.Report;
        Assert.Equal((2, 19_000L + 7_333 + 11_667 + 4_005), (r.OrdersCount, r.SalesMinor));
        Assert.Equal((34_672L, 3, 7_333L, 1), (r.CashSalesMinor, r.CashPayments, r.CardSalesMinor, r.CardPayments));
        Assert.Equal((1, 4_005L, 4_005L), (r.PartialOrders, r.PartialMinor, r.PartialCashMinor));
        Assert.Equal((20_000L, 25_000L), (r.InsMinor, r.OutsMinor));
        Assert.Equal(["Monnaie", "Achat fournisseur"], session.Movements.Select(m => m.Reason));
        Assert.False(session.Masked);
    }

    [Fact]
    public async Task Movements_need_a_reason_and_withdrawals_never_exceed_the_drawer()
    {
        var s = await OpenAsync(_a, 10_000);
        await AssertCode("invalid_reason", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.In, 1_000, " ", null)));
        await AssertCode("note_required", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.In, 1_000, "Autre", null)));
        await AssertCode("invalid_amount", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.In, 0, "Monnaie", null)));
        await AssertCode("cash_insufficient", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id,
            new CashMovementRequest("", s.Version, CashMovementKinds.Out, 10_001, "Remise au coffre", null)));
        await AssertCode("version_conflict", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id,
            new CashMovementRequest("", s.Version + 1, CashMovementKinds.In, 1_000, "Monnaie", null)));
        var after = (await _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.Out, 10_000, "Remise au coffre", null))).Session;
        Assert.Equal(0, after.ExpectedMinor);

        // Another till cannot act on this session.
        await AssertCode("cash_session_other_terminal", () => _b.Client.CashMovementAsync(Wait.NewId(), s.Id,
            new CashMovementRequest("", after.Version, CashMovementKinds.In, 1_000, "Monnaie", null)));
    }

    [Fact]
    public async Task Duplicate_requests_apply_once_and_concurrent_withdrawals_cannot_overdraw()
    {
        var s = await OpenAsync(_a, 30_000);
        var id = Wait.NewId();
        var request = new CashMovementRequest("", s.Version, CashMovementKinds.In, 5_000, "Monnaie", null);
        var first = await _a.Client.CashMovementAsync(id, s.Id, request);
        var again = await _a.Client.CashMovementAsync(id, s.Id, request);
        Assert.True(again.Replayed);
        Assert.Equal(first.Session.Version, again.Session.Version);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM cash_movements WHERE session_id = $s;", ("$s", s.Id)));
        await AssertCode("idempotency_key_reused", () => _a.Client.CashMovementAsync(id, s.Id, request with { AmountMinor = 6_000 }));

        // 35,000 in the drawer; three withdrawals of 20,000 at once (same version): at most one passes.
        var v = first.Session.Version;
        var outs = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ =>
            Settle(_a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", v, CashMovementKinds.Out, 20_000, "Remise au coffre", null)))));
        Assert.Equal(1, outs.Count(e => e is null));
        Assert.Equal(15_000, (await _a.Client.CurrentCashSessionAsync())!.ExpectedMinor);
    }

    [Fact]
    public async Task Blind_count_discrepancy_and_closing()
    {
        var s = await OpenAsync(_a, 100_000);
        var o = await OrderAsync(_a);
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Cash, 19_000, 50_000));
        s = (await _a.Client.CurrentCashSessionAsync())!;
        Assert.Equal(119_000, s.ExpectedMinor);

        await AssertCode("count_required", () => _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", s.Version, null)));
        await AssertCode("invalid_count", () => _a.Client.CountCashAsync(Wait.NewId(), s.Id,
            new CashCountRequest("", s.Version, CashCountModes.Denominations, new Dictionary<string, int> { ["b30"] = 1 }, null)));
        await AssertCode("count_mismatch", () => _a.Client.CountCashAsync(Wait.NewId(), s.Id,
            new CashCountRequest("", s.Version, CashCountModes.Denominations, new Dictionary<string, int> { ["b50"] = 2 }, 99_999)));

        // Denominations: 2×50 + 1×10 + 4×2 + 1×500m + 3×100m = 118,800 (the gateway computes the total).
        var counted = (await _a.Client.CountCashAsync(Wait.NewId(), s.Id, new CashCountRequest("", s.Version, CashCountModes.Denominations,
            new Dictionary<string, int> { ["b50"] = 2, ["b10"] = 1, ["p2"] = 4, ["p500"] = 1, ["p100"] = 3, ["p20"] = 0 }, null))).Session;
        Assert.Equal((118_800L, 119_000L, -200L), (counted.LastCount!.CountedMinor, counted.LastCount.ExpectedMinor, counted.LastCount.DiffMinor));

        await AssertCode("reason_required", () => _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", counted.Version, null)));

        // Money recorded after the count makes it stale: recount.
        var moved = (await _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", counted.Version, CashMovementKinds.In, 1_000, "Monnaie", null))).Session;
        await AssertCode("count_stale", () => _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", moved.Version, "Erreur de rendu")));
        var recount = (await _a.Client.CountCashAsync(Wait.NewId(), s.Id, new CashCountRequest("", moved.Version, CashCountModes.Manual, null, 119_800))).Session;
        Assert.Equal(1, recount.Recounts);

        var closed = (await _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", recount.Version, "Erreur de rendu · client pressé"))).Session;
        Assert.Equal((CashSessionStatus.Closed, 119_800L, 120_000L, -200L, false), (closed.Status, closed.CountedMinor, closed.ExpectedMinor, closed.DiffMinor, closed.Balanced));
        Assert.Equal(("Erreur de rendu · client pressé", CashCountModes.Manual, 1), (closed.DiffReason, closed.CountMode, closed.Recounts));
        Assert.Equal((1, 19_000L, 1_000L), (closed.Report.OrdersCount, closed.Report.CashSalesMinor, closed.Report.InsMinor));

        // Closed is final: no more movements, no sales on this till until a new session.
        await AssertCode("cash_session_closed", () => _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", closed.Version, CashMovementKinds.In, 1, "Monnaie", null)));
        var o2 = await OrderAsync(_a);
        await AssertCode("cash_session_required", () => _a.Client.RecordPaymentAsync(Wait.NewId(), o2.Id, new RecordPaymentRequest(Wait.NewId(), o2.Version, PaymentMethods.Cash, 1_000)));
        Assert.Null(await _a.Client.CurrentCashSessionAsync());
        Assert.Equal("Z-0002", (await OpenAsync(_a)).Code);

        var history = (await _b.Client.CashSessionsAsync()).Sessions;
        Assert.Equal(["Z-0002", "Z-0001"], history.Select(x => x.Code));
        Assert.Equal(closed.Report, (await _b.Client.CashSessionAsync(s.Id)).Report); // frozen at closing
    }

    [Fact]
    public async Task Balanced_closing_needs_no_reason_and_records_are_immutable()
    {
        var s = await OpenAsync(_a, 50_000);
        s = (await _a.Client.CashMovementAsync(Wait.NewId(), s.Id, new CashMovementRequest("", s.Version, CashMovementKinds.In, 5_000, "Monnaie", null))).Session;
        s = (await _a.Client.CountCashAsync(Wait.NewId(), s.Id, new CashCountRequest("", s.Version, CashCountModes.Manual, null, 55_000))).Session;
        Assert.Equal(0, s.LastCount!.DiffMinor);
        var closed = (await _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", s.Version, null))).Session;
        Assert.Equal((true, (string?)null), (closed.Balanced, closed.DiffReason));

        foreach (var sql in new[]
        {
            "UPDATE cash_sessions SET counted_minor = 1 WHERE id = $id;",
            "DELETE FROM cash_sessions WHERE id = $id;",
            "UPDATE cash_movements SET amount_minor = 1 WHERE session_id = $id;",
            "DELETE FROM cash_counts WHERE session_id = $id;",
            "INSERT INTO cash_movements (id, session_id, seq, kind, amount_minor, reason, terminal_id, operation_id, created_at) VALUES ('x', $id, 9, 'in', 1, 'x', 't', 'x', 'now');",
        })
        {
            using var connection = new SqliteConnection($"Data Source={Path.Combine(_gateway.DataDir, "gateway.db")};Pooling=False;Default Timeout=5");
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = sql;
            command.Parameters.AddWithValue("$id", s.Id);
            var ex = Assert.Throws<SqliteException>(() => command.ExecuteNonQuery());
            Assert.Matches("cash_session_closed|cash_session_immutable|financial_record_immutable", ex.Message);
        }
    }

    [Fact]
    public async Task Cash_events_are_queued_for_the_cloud_with_the_session_snapshot()
    {
        var s = await OpenAsync(_a, 20_000);
        var o = await OrderAsync(_a);
        await _a.Client.RecordPaymentAsync(Wait.NewId(), o.Id, new RecordPaymentRequest(Wait.NewId(), o.Version, PaymentMethods.Cash, 19_000));
        s = (await _a.Client.CurrentCashSessionAsync())!;
        s = (await _a.Client.CountCashAsync(Wait.NewId(), s.Id, new CashCountRequest("", s.Version, CashCountModes.Manual, null, 39_000))).Session;
        await _a.Client.CloseCashSessionAsync(Wait.NewId(), s.Id, new CloseCashSessionRequest("", s.Version, null));

        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'cash_session_opened' AND payload LIKE '%\"floatMinor\":20000%';"));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'cash_count' AND payload LIKE '%\"countedMinor\":39000%';"));
        Assert.Equal(1, _gateway.Count(
            "SELECT COUNT(*) FROM sync_outbox WHERE type = 'cash_session_closed' AND payload LIKE '%\"status\":\"closed\"%' AND payload LIKE '%\"cashSalesMinor\":19000%';"));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'record_payment' AND payload LIKE $s;", ("$s", $"%\"cashSessionId\":\"{s.Id}\"%")));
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
        catch (AggregateException ex) when (ex.InnerException is PosValidationException inner)
        {
            return inner;
        }
    }
}
