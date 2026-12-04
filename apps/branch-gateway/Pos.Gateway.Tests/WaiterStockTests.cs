using System.Net;
using Pos.Core;
using Pos.Core.Gateway;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.4G (doc 28): stock on a real gateway process with branch staff. Manual movements (reasons, operator, approval
/// for sensitive ones, idempotent replays), sales deducted once at payment (never for cancelled orders, never restocked by
/// a refund), the oversell policy across orders, the shared inventory, the immutable ledger and the cloud events.
/// </summary>
public sealed partial class WaiterTests
{
    private const string Croissant = "p-croissant";

    private async Task TrackAsync(string product, int quantity, int threshold = 3)
    {
        await _till.Client.StockSettingsAsync(new StockSettingsRequest(Wait.NewId(), product, true, threshold, "pièce"));
        if (quantity > 0)
        {
            await _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), product, "in", quantity, "Livraison", null));
        }
    }

    private long Movements(string product, string kind) =>
        _gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE product_id = $p AND kind = $k", ("$p", product), ("$k", kind));

    private long Quantity(string product) => _gateway.Count("SELECT quantity FROM stock_items WHERE product_id = $p", ("$p", product));

    [Fact]
    public async Task Stock_movements_need_reasons_attribute_operators_and_ask_a_manager_for_sensitive_ones()
    {
        // Tracking settings are sensitive: the cashier needs a manager's approval (a waiter: orders, no stock.adjust); the manager does not.
        await _till.Client.LockOperatorAsync("test");
        await _till.Client.LoginOperatorAsync(WaiterPin);
        Assert.Equal("approval_required", await FailsAsync(() => _till.Client.StockSettingsAsync(new StockSettingsRequest(Wait.NewId(), Croissant, true, 3, "pièce"))));
        var token = (await _till.Client.AuthorizeAsync(ManagerPin, "stock.adjust", null)).Token;
        var tracked = await _till.Client.StockSettingsAsync(new StockSettingsRequest(Wait.NewId(), Croissant, true, 3, "pièce", token));
        Assert.True(tracked.Tracked);

        // An entry is ordinary: reason from the list, attributed to the cashier; replays are idempotent.
        Assert.Equal("reason_required", await FailsAsync(() => _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "in", 5, "Cadeau", null))));
        Assert.Equal("reason_required", await FailsAsync(() => _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "in", 5, "Autre", null))));
        var op = Wait.NewId();
        var entry = new StockMoveRequest(op, Croissant, "in", 20, "Livraison", "Boulangerie");
        Assert.Equal(20, (await _till.Client.StockMoveAsync(entry)).Quantity);
        Assert.Equal(20, (await _till.Client.StockMoveAsync(entry)).Quantity);
        Assert.Equal(1, Movements(Croissant, "in"));
        Assert.Equal("idempotency_key_reused", await FailsAsync(() => _till.Client.StockMoveAsync(entry with { Quantity = 21 })));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE by_name = 'Amine' AND reason = 'Livraison' AND note = 'Boulangerie'"));

        // Withdrawals of 10 or more and adjustments ask a manager; never below zero.
        Assert.Equal("approval_required", await FailsAsync(() => _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "out", 10, "Péremption", null))));
        Assert.Equal(17, (await _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "out", 3, "Casse / perte", null))).Quantity);
        Assert.Equal("approval_required", await FailsAsync(() => _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "adj", 15, "Erreur de comptage", null))));
        token = (await _till.Client.AuthorizeAsync(ManagerPin, "stock.adjust", null)).Token;
        Assert.Equal(15, (await _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "adj", 15, "Erreur de comptage", null, token))).Quantity);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE kind = 'adj' AND by_name = 'Amine' AND approved_by_name = 'Nadia' AND prev = 17 AND next = 15"));
        token = (await _till.Client.AuthorizeAsync(ManagerPin, "stock.adjust", null)).Token;
        Assert.Equal("stock_negative", await FailsAsync(() => _till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), Croissant, "out", 16, "Offert", null, token))));

        // The ledger is append-only, and every change is queued for the cloud.
        Assert.ThrowsAny<Exception>(() => _gateway.Execute("UPDATE stock_movements SET delta = 0;"));
        Assert.ThrowsAny<Exception>(() => _gateway.Execute("DELETE FROM stock_movements;"));
        Assert.True(_gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'stock_changed'") >= 4);
        await _till.Client.LockOperatorAsync("test");
        await _till.Client.LoginOperatorAsync(ManagerPin);
    }

    [Fact]
    public async Task Sales_are_deducted_once_at_payment_and_orders_cannot_exceed_the_available_stock()
    {
        await _till.Client.LoginOperatorAsync(ManagerPin);
        await _till.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 100_000, null));
        await TrackAsync(Espresso, 5);

        // Another order reserves 3: this one cannot take more than the 2 left (oversell policy on by default).
        var first = (await _till.Client.SaveOrderAsync(Wait.NewId(), NewOrder("t1", (Espresso, 3)))).Order;
        Assert.Equal("stock_insufficient", await FailsAsync(() => _till.Client.SaveOrderAsync(Wait.NewId(), NewOrder("t2", (Espresso, 3)))));
        var second = (await _till.Client.SaveOrderAsync(Wait.NewId(), NewOrder("t2", (Espresso, 2)))).Order;
        Assert.Equal(0, (await _till.Client.StockAsync()).Items.Single(i => i.ProductId == Espresso).Available);

        // Nothing is deducted before payment; the paid order once, even if the payment is replayed.
        Assert.Equal(5, Quantity(Espresso));
        var pay = new RecordPaymentRequest(Wait.NewId(), first.Version, PaymentMethods.Card, first.TotalMinor);
        var paid = (await _till.Client.RecordPaymentAsync(pay.OperationId, first.Id, pay)).Order;
        Assert.NotNull(paid.PaidAt);
        await _till.Client.RecordPaymentAsync(pay.OperationId, first.Id, pay);
        Assert.Equal(2, Quantity(Espresso));
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE kind = 'sale' AND order_id = $o", ("$o", first.Id)));

        // A refund does not restock by itself; a cancelled order is never deducted (its reservation is released).
        await _till.Client.RefundAsync(Wait.NewId(), first.Id, new RefundRequest(Wait.NewId(), paid.Version, PaymentMethods.Card, 2_500, "Erreur de saisie"));
        Assert.Equal(2, Quantity(Espresso));
        await _till.Client.CancelOrderAsync(Wait.NewId(), second.Id, second.Version, "Client parti", null);
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE kind = 'sale' AND order_id = $o", ("$o", second.Id)));
        Assert.Equal(2, (await _till.Client.StockAsync()).Items.Single(i => i.ProductId == Espresso).Available);
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'stock_changed' AND payload LIKE '%\"kind\":\"sale\"%'"));
    }

    [Fact]
    public async Task An_inventory_is_shared_by_the_tills_and_validated_once_as_inventory_movements()
    {
        await _till.Client.LoginOperatorAsync(ManagerPin);
        await TrackAsync(Croissant, 12);
        await TrackAsync(Pizza, 4);
        var draft = await _till.Client.StockInventoryStartAsync(new StockInventoryStartRequest(Wait.NewId(), "all"));
        Assert.Equal("inventory_open", await FailsAsync(() => _till.Client.StockInventoryStartAsync(new StockInventoryStartRequest(Wait.NewId(), "all"))));
        await _till.Client.StockInventoryCountAsync(new StockInventoryCountRequest(draft.Id, Croissant, 10));
        await _till.Client.StockInventoryCountAsync(new StockInventoryCountRequest(draft.Id, Pizza, 4));
        var close = new StockInventoryCloseRequest(Wait.NewId(), draft.Id);
        var done = await _till.Client.StockInventoryValidateAsync(close);
        Assert.Equal("validated", done.Status);
        var line = Assert.Single(done.Lines);
        Assert.Equal((Croissant, 12, 10, -2), (line.ProductId, line.Expected, line.Counted, line.Diff));
        Assert.Equal("validated", (await _till.Client.StockInventoryValidateAsync(close)).Status); // replay
        Assert.Equal(1, Movements(Croissant, "inv"));
        Assert.Equal(10, Quantity(Croissant));
        Assert.Equal("inventory_closed", await FailsAsync(() => _till.Client.StockInventoryCountAsync(new StockInventoryCountRequest(draft.Id, Croissant, 1))));
    }
}
