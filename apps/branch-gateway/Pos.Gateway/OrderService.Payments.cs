using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4A (doc 22): payments, discount and refunds. Every operation goes through <see cref="Execute"/> (single writer,
/// idempotent operation id, expected version, outbox event in the same transaction), so a payment can never be applied
/// twice and two tills can never together take more than the amount due: the check and the insert happen under the same
/// write lock, against the committed state.
/// </summary>
public sealed partial class OrderService
{
    /// <summary>Financial records of an order for its cloud event.</summary>
    internal sealed record SyncFinancials(SyncDiscount? Discount, IReadOnlyList<SyncPayment> Payments, IReadOnlyList<SyncRefund> Refunds);

    public OperationResult RecordPayment(TerminalSession session, OperatorRef? actor, string orderId, RecordPaymentRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireId(orderId, "order_not_found");
        if (!PaymentMethods.IsKnown(request.Method))
        {
            throw new GatewayException(400, "invalid_method", "Moyen de paiement non pris en charge (espèces ou carte).");
        }

        if (request.AmountMinor is < 1 or > GatewayProtocol.MaxAmountMinor)
        {
            throw new GatewayException(400, "invalid_amount", "Montant de paiement invalide.");
        }

        var tendered = request.TenderedMinor ?? request.AmountMinor;
        if (request.Method == PaymentMethods.Cash ? tendered < request.AmountMinor || tendered > GatewayProtocol.MaxAmountMinor : tendered != request.AmountMinor)
        {
            throw new GatewayException(400, "invalid_tendered", request.Method == PaymentMethods.Cash
                ? "Le montant reçu doit couvrir le montant encaissé."
                : "Un paiement par carte n'a pas de montant reçu distinct.");
        }

        ValidateAllocationShape(request);

        var paid = Execute(session, actor, SyncEventTypes.RecordPayment, orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            RequirePayable(order);
            RequireVersion(order, request.ExpectedVersion);
            var cashSession = RequireCashSession(connection, tx, session, order); // Phase 2.4B: no sale outside an open session
            var payments = order.Payments ?? [];
            if (payments.Count >= GatewayProtocol.MaxPaymentsPerOrder)
            {
                throw new GatewayException(409, "too_many_payments", $"Nombre maximal de paiements atteint ({GatewayProtocol.MaxPaymentsPerOrder}).", order);
            }

            var due = order.DueMinor;
            if (request.AmountMinor > due)
            {
                throw new GatewayException(409, "amount_exceeds_due",
                    $"Montant supérieur au reste dû de la commande n°{order.Number} ({Money.FormatTnd(due)} DT maximum).", order);
            }

            var (label, itemsJson, newSplit) = Allocate(order, request, due);
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO order_payments (id, order_id, seq, method, amount_minor, tendered_minor, change_minor, allocation, part_index, part_count,
                    items_json, label, operator_id, operator_name, terminal_id, operation_id, created_at, cash_session_id)
                VALUES ($id, $order, $seq, $method, $amount, $tendered, $change, $allocation, $partIndex, $partCount,
                    $items, $label, $opId, $opName, $terminal, $operation, $now, $cashSession);
                """))
            {
                insert.Parameters.AddWithValue("$cashSession", cashSession);
                insert.Parameters.AddWithValue("$id", Guid.NewGuid().ToString("D"));
                insert.Parameters.AddWithValue("$order", orderId);
                insert.Parameters.AddWithValue("$seq", payments.Count + 1);
                insert.Parameters.AddWithValue("$method", request.Method);
                insert.Parameters.AddWithValue("$amount", request.AmountMinor);
                insert.Parameters.AddWithValue("$tendered", tendered);
                insert.Parameters.AddWithValue("$change", tendered - request.AmountMinor);
                insert.Parameters.AddWithValue("$allocation", (object?)request.Allocation ?? DBNull.Value);
                insert.Parameters.AddWithValue("$partIndex", (object?)request.PartIndex ?? DBNull.Value); // shape checked: set for parts only
                insert.Parameters.AddWithValue("$partCount", (object?)request.PartCount ?? DBNull.Value);
                insert.Parameters.AddWithValue("$items", (object?)itemsJson ?? DBNull.Value);
                insert.Parameters.AddWithValue("$label", (object?)label ?? DBNull.Value);
                insert.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
                insert.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
                insert.Parameters.AddWithValue("$terminal", session.TerminalId);
                insert.Parameters.AddWithValue("$operation", request.OperationId);
                insert.Parameters.AddWithValue("$now", now);
                insert.ExecuteNonQuery();
            }

            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE shared_orders SET paid_at = CASE WHEN $settled THEN $now ELSE paid_at END,
                    split_parts = COALESCE(split_parts, $parts), split_base_minor = COALESCE(split_base_minor, $base) WHERE id = $id;
                """))
            {
                update.Parameters.AddWithValue("$settled", request.AmountMinor == due);
                update.Parameters.AddWithValue("$now", now);
                update.Parameters.AddWithValue("$parts", (object?)newSplit?.Parts ?? DBNull.Value);
                update.Parameters.AddWithValue("$base", (object?)newSplit?.BaseMinor ?? DBNull.Value);
                update.Parameters.AddWithValue("$id", orderId);
                update.ExecuteNonQuery();
            }

            // Phase 2.4G: a settled order deducts its tracked products, in this same transaction (once per order and product).
            if (request.AmountMinor == due)
            {
                if (Stock is not null) StockService.DeductSale(connection, tx, orderId, request.OperationId, actor, session.TerminalId, now);
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
        if (!paid.Replayed && paid.Order.PaidAt is not null)
        {
            Stock?.Notify();
        }

        return paid;
    }

    /// <summary>
    /// Sets, replaces or removes (null kind) the order discount, before the first payment only. Setting one needs the
    /// <c>discount</c> permission or a manager approval: <paramref name="approve"/> consumes the approval token inside the
    /// writer lock (only when the change is about to apply; a replay never consumes it).
    /// </summary>
    public OperationResult SetDiscount(TerminalSession session, OperatorRef actor, bool actorMayDiscount, string orderId, SetDiscountRequest request,
        Func<OperatorRef> approve)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(approve);
        RequireId(orderId, "order_not_found");
        string? reason = null;
        if (request.Kind is null)
        {
            if (request.Value != 0 || request.Reason is not null)
            {
                throw new GatewayException(400, "invalid_discount", "Retrait de remise invalide.");
            }
        }
        else
        {
            if (request.Kind == DiscountKinds.Percent ? request.Value is < 1 or >= CheckoutMath.PercentScale
                : request.Kind != DiscountKinds.Amount || request.Value is < 1 or > GatewayProtocol.MaxAmountMinor)
            {
                throw new GatewayException(400, "invalid_discount", "Remise invalide (pourcentage inférieur à 100 % ou montant positif).");
            }

            reason = ValidateReason(request.Reason, "Choisissez le motif de la remise");
        }

        return Execute(session, actor, SyncEventTypes.SetDiscount, orderId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            RequirePayable(order);
            RequireVersion(order, request.ExpectedVersion);
            if (order.Payments is { Count: > 0 })
            {
                throw new GatewayException(409, "discount_locked", "Remise impossible après un premier paiement.", order);
            }

            if (request.Kind is null && order.Discount is null)
            {
                throw new GatewayException(409, "no_discount", "Cette commande n'a pas de remise.", order);
            }

            OperatorRef? approver = null;
            if (request.Kind is not null)
            {
                var amount = CheckoutMath.DiscountAmount(order.TotalMinor, request.Kind, request.Value);
                if (amount >= order.TotalMinor)
                {
                    throw new GatewayException(409, "discount_too_large", "La remise doit rester inférieure au total.", order);
                }

                if (amount <= 0)
                {
                    throw new GatewayException(409, "discount_too_small", "Remise trop faible pour ce montant.", order);
                }

                // The design validates every discount with a PIN: a token, when given, is always consumed and recorded.
                approver = request.ApprovalToken is not null || !actorMayDiscount ? approve() : null;
            }

            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE shared_orders SET discount_kind = $kind, discount_value = $value, discount_reason = $reason,
                    discount_by_operator_id = $opId, discount_by_operator_name = $opName, discount_approved_by_id = $apId,
                    discount_approved_by_name = $apName, discount_at = $at WHERE id = $id;
                """))
            {
                var set = request.Kind is not null;
                update.Parameters.AddWithValue("$kind", (object?)request.Kind ?? DBNull.Value);
                update.Parameters.AddWithValue("$value", set ? request.Value : DBNull.Value);
                update.Parameters.AddWithValue("$reason", (object?)reason ?? DBNull.Value);
                update.Parameters.AddWithValue("$opId", set ? actor.Id : DBNull.Value);
                update.Parameters.AddWithValue("$opName", set ? actor.Name : DBNull.Value);
                update.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
                update.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
                update.Parameters.AddWithValue("$at", set ? now : DBNull.Value);
                update.Parameters.AddWithValue("$id", orderId);
                update.ExecuteNonQuery();
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    /// <summary>
    /// Records a refund (reason mandatory) of money received by the same method. Needs <c>refunds</c> or a manager approval.
    /// On a settled order the sale stays closed (the refund is a correction); on an unsettled one the amount due grows again.
    /// </summary>
    public OperationResult Refund(TerminalSession session, OperatorRef actor, bool actorMayRefund, string orderId, RefundRequest request, Func<OperatorRef> approve)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(approve);
        RequireId(orderId, "order_not_found");
        if (!PaymentMethods.IsKnown(request.Method))
        {
            throw new GatewayException(400, "invalid_method", "Moyen de remboursement non pris en charge (espèces ou carte).");
        }

        if (request.AmountMinor is < 1 or > GatewayProtocol.MaxAmountMinor)
        {
            throw new GatewayException(400, "invalid_amount", "Montant de remboursement invalide.");
        }

        var reason = ValidateReason(request.Reason, "Indiquez le motif du remboursement");
        return Execute(session, actor, SyncEventTypes.Refund, orderId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            if (order.Status == SharedOrderStatus.Cancelled)
            {
                throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} est annulée.", order);
            }

            RequireVersion(order, request.ExpectedVersion);
            var cashSession = RequireCashSession(connection, tx, session, order);
            var refunds = order.Refunds ?? [];
            if (refunds.Count >= GatewayProtocol.MaxRefundsPerOrder)
            {
                throw new GatewayException(409, "too_many_refunds", $"Nombre maximal de remboursements atteint ({GatewayProtocol.MaxRefundsPerOrder}).", order);
            }

            var refundable = (order.Payments ?? []).Where(p => p.Method == request.Method).Sum(p => p.AmountMinor)
                - refunds.Where(r => r.Method == request.Method).Sum(r => r.AmountMinor);
            if (request.AmountMinor > refundable)
            {
                throw new GatewayException(409, "refund_exceeds_paid", refundable > 0
                    ? $"Remboursement supérieur aux montants encaissés par ce moyen ({Money.FormatTnd(refundable)} DT maximum)."
                    : "Aucun montant encaissé par ce moyen n'est remboursable.", order);
            }

            if (request.Method == PaymentMethods.Cash && request.AmountMinor > CashSessionService.ExpectedCash(connection, tx, cashSession))
            {
                throw new GatewayException(409, "cash_insufficient", "Remboursement impossible : montant supérieur aux espèces du tiroir.", order);
            }

            var approver = request.ApprovalToken is not null || !actorMayRefund ? approve() : null;
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO order_refunds (id, order_id, seq, method, amount_minor, reason, operator_id, operator_name, approved_by_id, approved_by_name,
                    terminal_id, operation_id, created_at, cash_session_id)
                VALUES ($id, $order, $seq, $method, $amount, $reason, $opId, $opName, $apId, $apName, $terminal, $operation, $now, $cashSession);
                """))
            {
                insert.Parameters.AddWithValue("$cashSession", cashSession);
                insert.Parameters.AddWithValue("$id", Guid.NewGuid().ToString("D"));
                insert.Parameters.AddWithValue("$order", orderId);
                insert.Parameters.AddWithValue("$seq", refunds.Count + 1);
                insert.Parameters.AddWithValue("$method", request.Method);
                insert.Parameters.AddWithValue("$amount", request.AmountMinor);
                insert.Parameters.AddWithValue("$reason", reason);
                insert.Parameters.AddWithValue("$opId", actor.Id);
                insert.Parameters.AddWithValue("$opName", actor.Name);
                insert.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
                insert.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
                insert.Parameters.AddWithValue("$terminal", session.TerminalId);
                insert.Parameters.AddWithValue("$operation", request.OperationId);
                insert.Parameters.AddWithValue("$now", now);
                insert.ExecuteNonQuery();
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    private sealed record NewSplit(int Parts, long BaseMinor);

    private static void ValidateAllocationShape(RecordPaymentRequest request)
    {
        var ok = request.Allocation switch
        {
            null or PaymentAllocations.Custom => request.PartIndex is null && request.PartCount is null && request.Items is null,
            PaymentAllocations.Part => request.Items is null && request.PartCount is >= 2 and <= GatewayProtocol.MaxSplitParts
                && request.PartIndex >= 0 && request.PartIndex < request.PartCount,
            PaymentAllocations.Items => request.PartIndex is null && request.PartCount is null && request.Items is { Count: > 0 and <= SyncProtocol.MaxOrderLines } items
                && items.All(i => i.ProductId is { Length: > 0 and <= 64 } && i.Units is >= 1 and <= GatewayProtocol.MaxQuantity)
                && items.Select(i => i.ProductId).Distinct(StringComparer.Ordinal).Count() == items.Count,
            _ => false,
        };
        if (!ok)
        {
            throw new GatewayException(400, "invalid_allocation", "Répartition du paiement invalide.");
        }
    }

    /// <summary>Checks the split against the committed order and returns the payment label, its items and a new equal-split plan.</summary>
    private static (string? Label, string? ItemsJson, NewSplit? Split) Allocate(SharedOrder order, RecordPaymentRequest request, long due)
    {
        var payments = order.Payments ?? [];
        var hasRefunds = order.Refunds is { Count: > 0 };
        var partsPaid = payments.Where(p => p.PartIndex is not null).Select(p => p.PartIndex!.Value).ToHashSet();
        var itemsPaid = payments.Any(p => p.Allocation == PaymentAllocations.Items);
        if (request.Allocation is PaymentAllocations.Part or PaymentAllocations.Items && hasRefunds)
        {
            throw new GatewayException(409, "split_unavailable", "Après un remboursement, encaissez le reste sans partage.", order);
        }

        switch (request.Allocation)
        {
            case null:
                return (request.AmountMinor == due ? null : "Paiement partiel", null, null);

            case PaymentAllocations.Custom:
                return ($"Montant libre · {Money.FormatTnd(request.AmountMinor)} DT", null, null);

            case PaymentAllocations.Part:
            {
                if (itemsPaid)
                {
                    throw new GatewayException(409, "split_locked", "Des articles ont déjà été réglés séparément.", order);
                }

                var count = request.PartCount!.Value;
                var index = request.PartIndex!.Value;
                if (order.SplitParts is { } parts && parts != count)
                {
                    throw new GatewayException(409, "split_locked", $"Nombre de parts verrouillé ({parts}) : une part est déjà payée.", order);
                }

                if (partsPaid.Contains(index))
                {
                    throw new GatewayException(409, "part_already_paid", $"Part {index + 1} déjà payée.", order);
                }

                var baseMinor = order.SplitBaseMinor ?? due;
                var expected = Math.Min(CheckoutMath.EqualPartAmounts(baseMinor, count, partsPaid, due)[index], due);
                if (expected <= 0 || request.AmountMinor != expected)
                {
                    throw new GatewayException(409, "part_amount_mismatch",
                        $"La part {index + 1} sur {count} s'élève à {Money.FormatTnd(expected)} DT.", order);
                }

                return ($"Part {index + 1} sur {count}", null, order.SplitParts is null ? new NewSplit(count, baseMinor) : null);
            }

            default: // items
            {
                if (order.SplitParts is not null)
                {
                    throw new GatewayException(409, "split_locked", "Des parts égales ont déjà été réglées.", order);
                }

                var allocated = AllocatedUnits(payments);
                var selected = request.Items!.ToDictionary(i => i.ProductId, i => i.Units, StringComparer.Ordinal);
                long selectedGross = 0;
                var coversAll = true;
                var units = 0;
                foreach (var line in order.Lines)
                {
                    var left = line.Quantity - allocated.GetValueOrDefault(line.ProductId);
                    var take = selected.GetValueOrDefault(line.ProductId);
                    if (take > left)
                    {
                        throw new GatewayException(409, "items_exceed_order", $"« {line.Name} » : {Math.Max(0, left)} unité(s) restant à payer.", order);
                    }

                    selectedGross += line.UnitPriceMinor * take;
                    units += take;
                    coversAll &= take == left;
                }

                if (selected.Keys.Any(id => order.Lines.All(l => l.ProductId != id)))
                {
                    throw new GatewayException(409, "items_exceed_order", "Un article sélectionné n'est pas dans la commande.", order);
                }

                var expected = CheckoutMath.ItemsAmount(selectedGross, coversAll, order.TotalMinor, order.NetMinor, due);
                if (expected <= 0 || request.AmountMinor != expected)
                {
                    throw new GatewayException(409, "items_amount_mismatch",
                        $"Les articles sélectionnés s'élèvent à {Money.FormatTnd(expected)} DT.", order);
                }

                var s = units > 1 ? "s" : "";
                return ($"{units} article{s} sélectionné{s}", JsonSerializer.Serialize(request.Items, GatewayProtocol.Json), null);
            }
        }
    }

    /// <summary>Units already settled per product by "items" payments.</summary>
    internal static Dictionary<string, int> AllocatedUnits(IEnumerable<OrderPayment> payments)
    {
        var allocated = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var item in payments.SelectMany(p => p.Items ?? []))
        {
            allocated[item.ProductId] = allocated.GetValueOrDefault(item.ProductId) + item.Units;
        }

        return allocated;
    }

    /// <summary>Phase 2.4B: the open cash session of the terminal recording the money (sales are refused without one).</summary>
    private static string RequireCashSession(SqliteConnection connection, SqliteTransaction tx, TerminalSession session, SharedOrder order) =>
        CashSessionService.OpenSessionId(connection, tx, session.TerminalId)
        ?? throw new GatewayException(409, "cash_session_required", "Ouvrez la caisse de ce terminal avant d'encaisser (fond de caisse).", order);

    private static void RequirePayable(SharedOrder order)
    {
        if (order.Status is SharedOrderStatus.Merged or SharedOrderStatus.Discarded)
        {
            throw Closed(order);
        }

        if (order.Status == SharedOrderStatus.Cancelled)
        {
            throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} a été annulée.", order);
        }

        if (order.PaidAt is not null)
        {
            throw new GatewayException(409, "order_paid", $"La commande n°{order.Number} est déjà encaissée.", order);
        }

        if (order.Lines.Count == 0)
        {
            throw new GatewayException(409, "empty_order", "La commande est vide.", order);
        }
    }

    /// <summary>After a line change: a fixed discount must stay below the new total (otherwise remove it first).</summary>
    private static void RequireDiscountBelowTotal(SqliteConnection connection, SqliteTransaction tx, string orderId)
    {
        var order = LoadOrder(connection, tx, orderId)!;
        if (order.Discount is { } d && CheckoutMath.DiscountAmount(order.TotalMinor, d.Kind, d.Value) >= order.TotalMinor)
        {
            throw new GatewayException(409, "discount_exceeds_total", "La remise dépasserait le nouveau total : retirez-la d'abord.", order);
        }
    }

    private static string ValidateReason(string? value, string message)
    {
        var reason = value?.Trim() ?? "";
        if (reason.Length is 0 or > GatewayProtocol.MaxCancelReasonLength || reason.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_reason", $"{message} ({GatewayProtocol.MaxCancelReasonLength} caractères maximum).");
        }

        return reason;
    }

    private static List<OrderPayment> LoadPayments(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT p.id, p.seq, p.method, p.amount_minor, p.tendered_minor, p.change_minor, p.allocation, p.part_index, p.part_count, p.items_json,
                   p.label, p.operator_name, COALESCE(t.name, p.terminal_id), p.created_at
            FROM order_payments p LEFT JOIN terminals t ON t.id = p.terminal_id
            WHERE p.order_id = $id ORDER BY p.seq;
            """);
        query.Parameters.AddWithValue("$id", orderId);
        using var reader = query.ExecuteReader();
        var list = new List<OrderPayment>();
        while (reader.Read())
        {
            string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            int? Int(int i) => reader.IsDBNull(i) ? null : reader.GetInt32(i);
            var items = Text(9) is { } json ? JsonSerializer.Deserialize<List<PaymentItem>>(json, GatewayProtocol.Json) : null;
            list.Add(new OrderPayment(reader.GetString(0), reader.GetInt32(1), reader.GetString(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5),
                Text(6), Int(7), Int(8), items, Text(10), Text(11), reader.GetString(12), reader.GetString(13)));
        }

        return list;
    }

    private static List<OrderRefund> LoadRefunds(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT r.id, r.seq, r.method, r.amount_minor, r.reason, r.operator_name, r.approved_by_name, COALESCE(t.name, r.terminal_id), r.created_at
            FROM order_refunds r LEFT JOIN terminals t ON t.id = r.terminal_id
            WHERE r.order_id = $id ORDER BY r.seq;
            """);
        query.Parameters.AddWithValue("$id", orderId);
        using var reader = query.ExecuteReader();
        var list = new List<OrderRefund>();
        while (reader.Read())
        {
            list.Add(new OrderRefund(reader.GetString(0), reader.GetInt32(1), reader.GetString(2), reader.GetInt64(3), reader.GetString(4),
                reader.IsDBNull(5) ? null : reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), reader.GetString(7), reader.GetString(8)));
        }

        return list;
    }

    /// <summary>The order's financial records with operator ids and terminal ids, as the cloud receives them.</summary>
    internal static SyncFinancials LoadSyncFinancials(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        static SyncOperator? Op(SqliteDataReader r, int id, int name) =>
            r.IsDBNull(id) || r.IsDBNull(name) ? null : new SyncOperator(r.GetString(id), r.GetString(name));

        SyncDiscount? discount = null;
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT discount_kind, discount_value, discount_reason, discount_by_operator_id, discount_by_operator_name,
                   discount_approved_by_id, discount_approved_by_name, discount_at
            FROM shared_orders WHERE id = $id AND discount_kind IS NOT NULL;
            """))
        {
            query.Parameters.AddWithValue("$id", orderId);
            using var reader = query.ExecuteReader();
            if (reader.Read())
            {
                using var sum = GatewayStore.Command(connection, tx, "SELECT COALESCE(SUM(unit_price_minor * quantity), 0) FROM shared_order_lines WHERE order_id = $id;");
                sum.Parameters.AddWithValue("$id", orderId);
                var gross = Convert.ToInt64(sum.ExecuteScalar(), CultureInfo.InvariantCulture);
                var kind = reader.GetString(0);
                var value = reader.GetInt64(1);
                discount = new SyncDiscount(kind, value, Math.Min(gross, CheckoutMath.DiscountAmount(gross, kind, value)), reader.GetString(2),
                    Op(reader, 3, 4), Op(reader, 5, 6), reader.GetString(7));
            }
        }

        var payments = new List<SyncPayment>();
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT id, seq, method, amount_minor, tendered_minor, change_minor, allocation, part_index, part_count, label, operator_id, operator_name,
                   terminal_id, created_at, items_json, cash_session_id
            FROM order_payments WHERE order_id = $id ORDER BY seq;
            """))
        {
            query.Parameters.AddWithValue("$id", orderId);
            using var reader = query.ExecuteReader();
            while (reader.Read())
            {
                var items = reader.IsDBNull(14) ? null
                    : JsonSerializer.Deserialize<List<PaymentItem>>(reader.GetString(14), GatewayProtocol.Json)!.Select(i => new SyncPaymentItem(i.ProductId, i.Units)).ToList();
                payments.Add(new SyncPayment(reader.GetString(0), reader.GetInt32(1), reader.GetString(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5),
                    reader.IsDBNull(6) ? null : reader.GetString(6), reader.IsDBNull(7) ? null : reader.GetInt32(7), reader.IsDBNull(8) ? null : reader.GetInt32(8),
                    reader.IsDBNull(9) ? null : reader.GetString(9), Op(reader, 10, 11), reader.GetString(12), reader.GetString(13), items,
                    reader.IsDBNull(15) ? null : reader.GetString(15)));
            }
        }

        var refunds = new List<SyncRefund>();
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT id, seq, method, amount_minor, reason, operator_id, operator_name, approved_by_id, approved_by_name, terminal_id, created_at, cash_session_id
            FROM order_refunds WHERE order_id = $id ORDER BY seq;
            """))
        {
            query.Parameters.AddWithValue("$id", orderId);
            using var reader = query.ExecuteReader();
            while (reader.Read())
            {
                refunds.Add(new SyncRefund(reader.GetString(0), reader.GetInt32(1), reader.GetString(2), reader.GetInt64(3), reader.GetString(4),
                    Op(reader, 5, 6), Op(reader, 7, 8), reader.GetString(9), reader.GetString(10), reader.IsDBNull(11) ? null : reader.GetString(11)));
            }
        }

        return new SyncFinancials(discount, payments, refunds);
    }
}
