using System.Globalization;
using System.Text;
using Microsoft.Data.Sqlite;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4C (doc 24): service, tables and order history. Every operation goes through the same pipeline as the other
/// order operations (idempotent operation id, expected version, single writer, outbox event in the same transaction).
/// Rules: one active order per table; a transfer goes to a free table only; a merge only joins two unpaid orders without
/// payments or discount (same product at two prices is refused); what was sent to preparation is never taken back.
/// </summary>
public sealed partial class OrderService
{
    public const int MaxHistoryLimit = 100;

    /// <summary>Creates or updates an order as a whole (service and absolute line quantities), optionally sending a round.</summary>
    /// <param name="actorMayVoid">Phase 2.4D: the operator holds <c>orders.cancel</c> (corrections need no approval).</param>
    /// <param name="approveVoid">Consumes a manager's approval for a correction; null when the branch has no staff (refused).</param>
    /// <param name="within">Phase 2.4F: runs inside the same transaction, after the change (an accepted QR request is marked
    /// with it: both commit or neither does). Not run when the operation is a replay.</param>
    public OperationResult SaveOrder(TerminalSession session, OperatorRef? actor, SaveOrderRequest request, bool actorMayVoid = false,
        Func<OperatorRef>? approveVoid = null, Action<SqliteConnection, SqliteTransaction, string, string>? within = null)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (request.OrderId is not null)
        {
            RequireId(request.OrderId, "order_not_found");
        }

        if (!OrderModes.IsKnown(request.Mode))
        {
            throw new GatewayException(400, "invalid_mode", "Mode de service invalide.");
        }

        if (request.TableId is not null && !IsFloorId(request.TableId) || request.TableId is not null && request.Mode != OrderModes.DineIn)
        {
            throw new GatewayException(400, "invalid_table", "Table invalide (une table ne s'applique qu'au service sur place).");
        }

        if (request.Covers is not null && (request.Covers is < 1 or > FloorLimits.MaxCovers || request.Mode != OrderModes.DineIn))
        {
            throw new GatewayException(400, "invalid_covers", $"Nombre de couverts invalide (1 à {FloorLimits.MaxCovers}, sur place).");
        }

        var customer = ValidateCustomer(request.CustomerName);
        if (request.Lines is null || request.Lines.Count > SyncProtocol.MaxOrderLines
            || request.Lines.Any(l => l is null || string.IsNullOrWhiteSpace(l.ProductId) || l.ProductId.Length > 64 || l.Quantity is < 0 or > GatewayProtocol.MaxQuantity)
            || request.Lines.Select(l => l.ProductId).Distinct(StringComparer.Ordinal).Count() != request.Lines.Count)
        {
            throw new GatewayException(400, "invalid_lines", $"Lignes invalides (quantités de 0 à {GatewayProtocol.MaxQuantity}, un produit par ligne).");
        }

        if (request.Lines.Any(l => l.Note is { } n && (n.Trim().Length > GatewayProtocol.MaxNoteLength || n.Any(char.IsControl))))
        {
            throw new GatewayException(400, "invalid_note", $"Remarque trop longue ({GatewayProtocol.MaxNoteLength} caractères maximum).");
        }

        if (request.OrderId is not null && request.ExpectedVersion is null)
        {
            throw new GatewayException(400, "version_required", "Version attendue manquante.");
        }

        // The approval token is single-use and not part of the request identity (like a cancellation).
        var result = Execute(session, actor, SyncEventTypes.SaveOrder, request.OrderId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var isNew = request.OrderId is null;
            SharedOrder order;
            if (isNew)
            {
                if (request.Lines.All(l => l.Quantity == 0) && request.TableId is null)
                {
                    throw new GatewayException(409, "empty_order", "Ajoutez un article ou choisissez une table.");
                }

                order = InsertOrder(connection, tx, session, actor, request.Mode, now);
            }
            else
            {
                order = LoadOrder(connection, tx, request.OrderId!) ?? throw NotFound();
                RequireActive(order);
                RequireVersion(order, request.ExpectedVersion!.Value);
            }

            // Checked before any write: once paid in part, the lines are frozen (the database refuses it too).
            if (order.Payments is { Count: > 0 } && LinesDiffer(order, request.Lines))
            {
                throw new GatewayException(409, "order_has_payments",
                    $"Des paiements sont enregistrés sur la commande n°{order.Number} : ses articles ne peuvent plus être modifiés.", order);
            }

            // Phase 2.5: an expired subscription stops new sales (a new order, more items, a round sent); removing items does not.
            if (Licensing is { } licensing && (isNew || request.Send
                || request.Lines.Any(l => l.Quantity > (order.Lines.FirstOrDefault(x => x.ProductId == l.ProductId)?.Quantity ?? 0))))
            {
                licensing.EnsureCanSell();
            }

            // Phase 2.4D: sent units taken back are a correction, sent with the round (and approved like a cancellation).
            var voids = Voids(order, request.Lines);
            if (voids.Count > 0)
            {
                if (!request.Send)
                {
                    var first = voids[0];
                    throw new GatewayException(409, "line_sent",
                        $"« {first.Name} » : déjà envoyé en préparation. Envoyez la correction pour le retirer.", order);
                }

                if (approveVoid is null)
                {
                    throw new GatewayException(409, "staff_required",
                        "Retirer un article déjà envoyé nécessite le personnel de la succursale (configuré dans le cloud) : un responsable doit pouvoir l'autoriser.");
                }

                var approver = actorMayVoid ? null : approveVoid();
                ApplyVoids(connection, tx, order, request.Lines, actor, approver, request.OperationId, now);
                order = LoadOrder(connection, tx, order.Id)!;
            }

            if (Stock is not null) StockService.CheckOversell(connection, tx, isNew ? null : order.Id, order.Lines, request.Lines); // Phase 2.4G
            ApplyLines(connection, tx, order, request.Lines);

            // The table: assigned once (moving it is a transfer); leaving "sur place" releases it.
            var tableId = order.TableId;
            if (request.Mode != OrderModes.DineIn)
            {
                tableId = null;
            }
            else if (request.TableId is not null && request.TableId != order.TableId)
            {
                if (order.TableId is not null)
                {
                    throw new GatewayException(409, "transfer_required", $"La commande n°{order.Number} est déjà à une table : utilisez « Transférer ».", order);
                }

                RequireFreeTable(connection, tx, request.TableId, order.Id);
                tableId = request.TableId;
            }

            if (tableId is not null && order.Payments is { Count: > 0 } && tableId != order.TableId)
            {
                throw new GatewayException(409, "order_has_payments", "Une commande déjà réglée en partie garde sa table.", order);
            }

            UpdateService(connection, tx, order.Id, request.Mode, tableId, request.Mode == OrderModes.DineIn ? request.Covers : null, customer);
            RequireDiscountBelowTotal(connection, tx, order.Id);

            IReadOnlyList<PrintIntent> intents = [];
            IReadOnlyList<string> unrouted = [];
            if (request.Send)
            {
                var current = LoadOrder(connection, tx, order.Id)!;
                (intents, unrouted) = SendRound(connection, tx, session, actor, current, request.OperationId, now, voids);
            }

            if (!isNew)
            {
                BumpVersion(connection, tx, order.Id, session.TerminalId, actor, now);
            }

            within?.Invoke(connection, tx, order.Id, now);
            return new Applied(order.Id, request.ExpectedVersion, intents, unrouted);
        });

        if (!result.Replayed && request.Send)
        {
            PrintJobsCreated?.Invoke();
            PrepChanged?.Invoke([result.Order.Id]);
        }

        return result;
    }

    /// <summary>Sent units the request takes back (absolute quantity below what was sent).</summary>
    private static List<PrepLine> Voids(SharedOrder order, IReadOnlyList<OrderLineQuantity> wanted)
    {
        var desired = wanted.ToDictionary(l => l.ProductId, l => l.Quantity, StringComparer.Ordinal);
        return order.Lines.Where(l => desired.GetValueOrDefault(l.ProductId) < l.SentQuantity)
            .Select(l => new PrepLine(l.Name, l.SentQuantity - desired.GetValueOrDefault(l.ProductId), l.Note, l.StationId, l.UnitPriceMinor))
            .ToList();
    }

    /// <summary>Records each correction (append-only) and takes the units back: sent and voided move together (trigger).</summary>
    private static void ApplyVoids(SqliteConnection connection, SqliteTransaction tx, SharedOrder order, IReadOnlyList<OrderLineQuantity> wanted,
        OperatorRef? actor, OperatorRef? approver, string operationId, string now)
    {
        var desired = wanted.ToDictionary(l => l.ProductId, l => l.Quantity, StringComparer.Ordinal);
        foreach (var line in order.Lines)
        {
            var quantity = desired.GetValueOrDefault(line.ProductId);
            if (quantity >= line.SentQuantity)
            {
                continue;
            }

            var taken = line.SentQuantity - quantity;
            using (var log = GatewayStore.Command(connection, tx, """
                INSERT INTO order_line_voids (order_id, product_id, product_name, unit_price_minor, quantity, station_id, operation_id,
                                              operator_id, operator_name, approved_by_id, approved_by_name, at)
                VALUES ($order, $product, $name, $price, $qty, $station, $op, $opId, $opName, $apId, $apName, $now);
                """))
            {
                log.Parameters.AddWithValue("$order", order.Id);
                log.Parameters.AddWithValue("$product", line.ProductId);
                log.Parameters.AddWithValue("$name", line.Name);
                log.Parameters.AddWithValue("$price", line.UnitPriceMinor);
                log.Parameters.AddWithValue("$qty", taken);
                log.Parameters.AddWithValue("$station", (object?)line.StationId ?? DBNull.Value);
                log.Parameters.AddWithValue("$op", operationId);
                log.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
                log.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
                log.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
                log.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
                log.Parameters.AddWithValue("$now", now);
                log.ExecuteNonQuery();
            }

            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE shared_order_lines SET sent_quantity = sent_quantity - $taken, voided_quantity = voided_quantity + $taken,
                    quantity = CASE WHEN $quantity > 0 THEN $quantity ELSE quantity END
                WHERE order_id = $order AND product_id = $product;
                """))
            {
                update.Parameters.AddWithValue("$taken", taken);
                update.Parameters.AddWithValue("$quantity", quantity);
                update.Parameters.AddWithValue("$order", order.Id);
                update.Parameters.AddWithValue("$product", line.ProductId);
                update.ExecuteNonQuery();
            }

            if (quantity == 0)
            {
                // Nothing left of the line: it goes (its history stays in order_line_voids and the preparation tickets).
                using var delete = GatewayStore.Command(connection, tx, "DELETE FROM shared_order_lines WHERE order_id = $order AND product_id = $product;");
                delete.Parameters.AddWithValue("$order", order.Id);
                delete.Parameters.AddWithValue("$product", line.ProductId);
                delete.ExecuteNonQuery();
            }
        }
    }

    /// <summary>Moves an active order to another, free table (the order keeps its number, lines and payments).</summary>
    public OperationResult Transfer(TerminalSession session, OperatorRef? actor, string orderId, TransferOrderRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        RequireId(orderId, "order_not_found");
        if (!IsFloorId(request.TableId))
        {
            throw new GatewayException(400, "invalid_table", "Table invalide.");
        }

        return Execute(session, actor, SyncEventTypes.TransferOrder, orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            RequireActive(order);
            RequireVersion(order, request.ExpectedVersion);
            if (order.TableId == request.TableId)
            {
                throw new GatewayException(409, "same_table", $"La commande n°{order.Number} est déjà à cette table.", order);
            }

            RequireFreeTable(connection, tx, request.TableId, order.Id);
            UpdateService(connection, tx, order.Id, OrderModes.DineIn, request.TableId, order.Covers, order.CustomerName);
            BumpVersion(connection, tx, order.Id, session.TerminalId, actor, now);
            return new Applied(order.Id, request.ExpectedVersion, [], []);
        });
    }

    /// <summary>
    /// Merges <paramref name="orderId"/> into the target order: lines (quantities and what was sent) and covers move to the
    /// target, which keeps its number and table; the source becomes "merged" (final, kept in the history).
    /// </summary>
    public OperationResult Merge(TerminalSession session, OperatorRef? actor, string orderId, MergeOrderRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        RequireId(orderId, "order_not_found");
        RequireId(request.TargetOrderId, "order_not_found");
        if (orderId == request.TargetOrderId)
        {
            throw new GatewayException(400, "same_order", "Choisissez une autre commande.");
        }

        return Execute(session, actor, SyncEventTypes.MergeOrder, orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var source = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            var target = LoadOrder(connection, tx, request.TargetOrderId) ?? throw NotFound();
            foreach (var o in new[] { source, target })
            {
                RequireActive(o);
                if (o.Payments is { Count: > 0 } || o.Refunds is { Count: > 0 } || o.Discount is not null)
                {
                    throw new GatewayException(409, "merge_has_payments",
                        $"La commande n°{o.Number} a déjà une remise ou un paiement : encaissez-la séparément.", o);
                }
            }

            RequireVersion(source, request.ExpectedVersion);
            RequireVersion(target, request.TargetExpectedVersion);
            foreach (var line in source.Lines)
            {
                var existing = target.Lines.FirstOrDefault(l => l.ProductId == line.ProductId);
                if (existing is not null && existing.UnitPriceMinor != line.UnitPriceMinor)
                {
                    throw new GatewayException(409, "merge_price_conflict",
                        $"« {line.Name} » a deux prix différents dans ces commandes : encaissez-les séparément.", target);
                }

                if ((existing?.Quantity ?? 0) + line.Quantity > GatewayProtocol.MaxQuantity)
                {
                    throw new GatewayException(409, "quantity_limit", $"Quantité maximale atteinte ({GatewayProtocol.MaxQuantity}).", target);
                }
            }

            if (target.Lines.Count + source.Lines.Count(l => target.Lines.All(t => t.ProductId != l.ProductId)) > SyncProtocol.MaxOrderLines)
            {
                throw new GatewayException(409, "too_many_lines", "Trop de lignes pour regrouper ces commandes.", target);
            }

            foreach (var line in source.Lines)
            {
                using var merge = GatewayStore.Command(connection, tx, target.Lines.Any(l => l.ProductId == line.ProductId)
                    ? """
                      UPDATE shared_order_lines SET quantity = quantity + $qty, sent_quantity = sent_quantity + $sent,
                          sent_at = CASE WHEN $sentAt IS NULL THEN sent_at WHEN sent_at IS NULL OR sent_at < $sentAt THEN $sentAt ELSE sent_at END
                      WHERE order_id = $order AND product_id = $product;
                      """
                    : """
                      INSERT INTO shared_order_lines (order_id, product_id, line_no, product_name, unit_price_minor, quantity, sent_quantity, sent_at)
                      VALUES ($order, $product, (SELECT COALESCE(MAX(line_no), 0) + 1 FROM shared_order_lines WHERE order_id = $order), $name, $price, $qty, $sent, $sentAt);
                      """);
                merge.Parameters.AddWithValue("$order", target.Id);
                merge.Parameters.AddWithValue("$product", line.ProductId);
                merge.Parameters.AddWithValue("$name", line.Name);
                merge.Parameters.AddWithValue("$price", line.UnitPriceMinor);
                merge.Parameters.AddWithValue("$qty", line.Quantity);
                merge.Parameters.AddWithValue("$sent", line.SentQuantity);
                merge.Parameters.AddWithValue("$sentAt", (object?)line.SentAt ?? DBNull.Value);
                merge.ExecuteNonQuery();
            }

            var covers = (target.Covers ?? 0) + (source.Covers ?? 0);
            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE shared_orders SET covers = $covers,
                    status = CASE WHEN status = 'submitted' OR $submitted IS NOT NULL THEN 'submitted' ELSE status END,
                    submitted_at = COALESCE(submitted_at, $submitted), submitted_by = COALESCE(submitted_by, $submittedBy),
                    submitted_by_operator_id = COALESCE(submitted_by_operator_id, (SELECT submitted_by_operator_id FROM shared_orders WHERE id = $source)),
                    submitted_by_operator_name = COALESCE(submitted_by_operator_name, (SELECT submitted_by_operator_name FROM shared_orders WHERE id = $source))
                WHERE id = $id;
                """))
            {
                update.Parameters.AddWithValue("$id", target.Id);
                update.Parameters.AddWithValue("$source", source.Id);
                update.Parameters.AddWithValue("$covers", covers == 0 ? DBNull.Value : Math.Min(covers, FloorLimits.MaxCovers));
                update.Parameters.AddWithValue("$submitted", (object?)source.SubmittedAt ?? DBNull.Value);
                update.Parameters.AddWithValue("$submittedBy", source.SubmittedAt is null ? DBNull.Value : SubmittedTerminal(connection, tx, source.Id));
                update.ExecuteNonQuery();
            }

            BumpVersion(connection, tx, target.Id, session.TerminalId, actor, now);
            BumpVersion(connection, tx, source.Id, session.TerminalId, actor, now);
            using (var close = GatewayStore.Command(connection, tx, "UPDATE shared_orders SET merged_into_id = $target, merged_at = $now WHERE id = $id;"))
            {
                close.Parameters.AddWithValue("$id", source.Id);
                close.Parameters.AddWithValue("$target", target.Id);
                close.Parameters.AddWithValue("$now", now);
                close.ExecuteNonQuery();
            }

            return new Applied(target.Id, request.ExpectedVersion, [], [], [(source.Id, SyncEventTypes.OrderMerged)]);
        });
    }

    /// <summary>The design's "Addition demandée" (payment pending), or its withdrawal.</summary>
    public OperationResult RequestBill(TerminalSession session, OperatorRef? actor, string orderId, BillRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        RequireId(orderId, "order_not_found");
        return Execute(session, actor, SyncEventTypes.RequestBill, orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            RequireActive(order);
            RequireVersion(order, request.ExpectedVersion);
            if (request.Requested && order.Lines.Count == 0)
            {
                throw new GatewayException(409, "empty_order", "La commande est vide.", order);
            }

            using var update = GatewayStore.Command(connection, tx, "UPDATE shared_orders SET bill_requested_at = $at WHERE id = $id;");
            update.Parameters.AddWithValue("$id", orderId);
            update.Parameters.AddWithValue("$at", request.Requested ? now : DBNull.Value);
            update.ExecuteNonQuery();
            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    /// <summary>Releases an order nothing was sent or paid for (an opened table left empty, a draft abandoned).</summary>
    public OperationResult Discard(TerminalSession session, OperatorRef? actor, string orderId, DiscardOrderRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        RequireId(orderId, "order_not_found");
        return Execute(session, actor, SyncEventTypes.DiscardOrder, orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            RequireActive(order);
            RequireVersion(order, request.ExpectedVersion);
            if (order.Lines.Any(l => l.SentQuantity > 0) || order.Payments is { Count: > 0 })
            {
                throw new GatewayException(409, "cancel_required",
                    $"La commande n°{order.Number} a été envoyée ou encaissée : annulez-la avec un motif.", order);
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            using var update = GatewayStore.Command(connection, tx, "UPDATE shared_orders SET discarded_at = $now WHERE id = $id;");
            update.Parameters.AddWithValue("$id", orderId);
            update.Parameters.AddWithValue("$now", now);
            update.ExecuteNonQuery();
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    /// <summary>
    /// The order history, newest first: free-text search (number, table, customer, operator, product), status, mode and
    /// period filters, paged by order number (<paramref name="before"/>).
    /// </summary>
    public OrderHistory History(string? q, string? status, string? mode, string? from, string? to, int? limit, int? before)
    {
        var size = Math.Clamp(limit ?? 50, 1, MaxHistoryLimit);
        var sql = new StringBuilder("""
            SELECT o.id FROM shared_orders o
            WHERE 1 = 1
            """);
        using var connection = store.Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        using var query = GatewayStore.Command(connection, tx, "");
        const string Status = """
            (CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.paid_at IS NOT NULL THEN 'paid' WHEN o.merged_at IS NOT NULL THEN 'merged'
                  WHEN o.discarded_at IS NOT NULL THEN 'discarded' ELSE o.status END)
            """;
        if (!string.IsNullOrWhiteSpace(status))
        {
            if (status == "active")
            {
                sql.Append(" AND o.cancelled_at IS NULL AND o.paid_at IS NULL AND o.merged_at IS NULL AND o.discarded_at IS NULL");
            }
            else if (status is SharedOrderStatus.Open or SharedOrderStatus.Submitted or SharedOrderStatus.Paid or SharedOrderStatus.Cancelled
                or SharedOrderStatus.Merged or SharedOrderStatus.Discarded)
            {
                sql.Append(CultureInfo.InvariantCulture, $" AND {Status} = $status");
                query.Parameters.AddWithValue("$status", status);
            }
            else
            {
                throw new GatewayException(400, "invalid_filter", "Statut invalide.");
            }
        }

        if (!string.IsNullOrWhiteSpace(mode))
        {
            if (!OrderModes.IsKnown(mode))
            {
                throw new GatewayException(400, "invalid_filter", "Mode de service invalide.");
            }

            sql.Append(" AND o.mode = $mode");
            query.Parameters.AddWithValue("$mode", mode);
        }

        foreach (var (value, op, name) in new[] { (from, ">=", "$from"), (to, "<", "$to") })
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                continue;
            }

            if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at))
            {
                throw new GatewayException(400, "invalid_filter", "Date invalide.");
            }

            sql.Append(CultureInfo.InvariantCulture, $" AND o.created_at {op} {name}");
            query.Parameters.AddWithValue(name, at.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
        }

        if (before is { } b)
        {
            sql.Append(" AND o.number < $before");
            query.Parameters.AddWithValue("$before", b);
        }

        var text = q?.Trim();
        if (!string.IsNullOrEmpty(text))
        {
            if (text.Length > 60 || text.Any(char.IsControl))
            {
                throw new GatewayException(400, "invalid_filter", "Recherche invalide.");
            }

            // "#12" / "n°12" → order 12; "T4" / "table 4" → table 4; "12" → either.
            var tableOnly = text.StartsWith('T') || text.StartsWith('t');
            var numberOnly = text.StartsWith('#') || text.StartsWith('n') || text.StartsWith('N');
            var digits = new string([.. text.Where(char.IsAsciiDigit)]);
            sql.Append("""
                 AND ((NOT $tableOnly AND CAST(o.number AS TEXT) = $num) OR (NOT $numberOnly AND CAST(o.table_number AS TEXT) = $num)
                      OR o.customer_name LIKE $like ESCAPE '\' OR o.label LIKE $like ESCAPE '\'
                      OR o.created_by_operator_name LIKE $like ESCAPE '\' OR o.updated_by_operator_name LIKE $like ESCAPE '\'
                      OR EXISTS (SELECT 1 FROM shared_order_lines l WHERE l.order_id = o.id AND l.product_name LIKE $like ESCAPE '\'))
                """);
            query.Parameters.AddWithValue("$num", digits.TrimStart('0') is { Length: > 0 } n ? n : digits.Length > 0 ? "0" : "-");
            query.Parameters.AddWithValue("$tableOnly", tableOnly && digits.Length > 0);
            query.Parameters.AddWithValue("$numberOnly", numberOnly && !tableOnly && digits.Length > 0);
            query.Parameters.AddWithValue("$like", "%" + text.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal)
                .Replace("_", "\\_", StringComparison.Ordinal) + "%");
        }

        sql.Append(CultureInfo.InvariantCulture, $" ORDER BY o.number DESC LIMIT {size + 1};");
        query.CommandText = sql.ToString();
        var ids = new List<string>();
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                ids.Add(reader.GetString(0));
            }
        }

        var orders = ids.Take(size).Select(id => LoadOrder(connection, tx, id)!).ToList();
        tx.Commit();
        return new OrderHistory(orders, ids.Count > size);
    }

    internal static bool IsFloorId(string? id) =>
        id is { Length: >= 1 and <= 40 } && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    private static void RequireActive(SharedOrder order)
    {
        switch (order.Status)
        {
            case SharedOrderStatus.Cancelled:
                throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} a été annulée.", order);
            case SharedOrderStatus.Paid:
                throw new GatewayException(409, "order_paid", $"La commande n°{order.Number} est déjà encaissée.", order);
            case SharedOrderStatus.Merged or SharedOrderStatus.Discarded:
                throw Closed(order);
        }
    }

    private static string? ValidateCustomer(string? name)
    {
        var value = name?.Trim();
        if (string.IsNullOrEmpty(value))
        {
            return null;
        }

        if (value.Length > FloorLimits.MaxCustomerName || value.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_customer", $"Nom du client invalide ({FloorLimits.MaxCustomerName} caractères maximum).");
        }

        return value;
    }

    private static SharedOrder InsertOrder(SqliteConnection connection, SqliteTransaction tx, TerminalSession session, OperatorRef? actor, string mode, string now)
    {
        var id = Guid.NewGuid().ToString("D");
        var number = Convert.ToInt32(GatewayStore.Scalar(connection, tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM shared_orders;"), CultureInfo.InvariantCulture);
        var currency = GatewayStore.Scalar(connection, tx, """
            SELECT COALESCE((SELECT currency FROM catalog_state WHERE id = 1 AND mode = 'cloud'), (SELECT currency FROM products ORDER BY sort_order LIMIT 1));
            """) as string ?? "TND";
        using (var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO shared_orders (id, branch_id, number, status, version, currency, created_by, created_at, updated_by, updated_at,
                created_by_operator_id, created_by_operator_name, updated_by_operator_name, mode)
            VALUES ($id, $branch, $number, 'open', 1, $currency, $terminal, $now, $terminal, $now, $opId, $opName, $opName, $mode);
            """))
        {
            insert.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$branch", session.BranchId);
            insert.Parameters.AddWithValue("$number", number);
            insert.Parameters.AddWithValue("$currency", currency);
            insert.Parameters.AddWithValue("$terminal", session.TerminalId);
            insert.Parameters.AddWithValue("$now", now);
            insert.Parameters.AddWithValue("$mode", mode);
            insert.ExecuteNonQuery();
        }

        return LoadOrder(connection, tx, id)!;
    }

    private static bool LinesDiffer(SharedOrder order, IReadOnlyList<OrderLineQuantity> wanted)
    {
        var desired = wanted.Where(l => l.Quantity > 0).ToDictionary(l => l.ProductId, l => l.Quantity, StringComparer.Ordinal);
        return desired.Count != order.Lines.Count || order.Lines.Any(l => desired.GetValueOrDefault(l.ProductId) != l.Quantity);
    }

    /// <summary>Applies absolute quantities (absent = 0). Returns whether anything changed. Sent units cannot be removed.</summary>
    private static bool ApplyLines(SqliteConnection connection, SqliteTransaction tx, SharedOrder order, IReadOnlyList<OrderLineQuantity> wanted)
    {
        var desired = wanted.ToDictionary(l => l.ProductId, l => l.Quantity, StringComparer.Ordinal);
        var notes = wanted.ToDictionary(l => l.ProductId, l => string.IsNullOrWhiteSpace(l.Note) ? null : l.Note.Trim(), StringComparer.Ordinal);
        var changed = false;
        foreach (var line in order.Lines)
        {
            var quantity = desired.GetValueOrDefault(line.ProductId);
            var note = notes.GetValueOrDefault(line.ProductId);
            if (quantity > 0 && note != line.Note)
            {
                // Phase 2.4D: the remark applies to the units still to send (tickets already sent keep theirs).
                using var setNote = GatewayStore.Command(connection, tx, "UPDATE shared_order_lines SET note = $note WHERE order_id = $order AND product_id = $product;");
                setNote.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
                setNote.Parameters.AddWithValue("$order", order.Id);
                setNote.Parameters.AddWithValue("$product", line.ProductId);
                setNote.ExecuteNonQuery();
                changed = true;
            }

            if (quantity == line.Quantity)
            {
                continue;
            }

            if (quantity < line.SentQuantity)
            {
                throw new GatewayException(409, "line_sent",
                    $"« {line.Name} » : {line.SentQuantity} déjà envoyé(s) en préparation. Pour le retirer, annulez la commande avec un motif.", order);
            }

            SetLineQuantity(connection, tx, order.Id, line.ProductId, quantity);
            changed = true;
        }

        foreach (var add in wanted.Where(l => l.Quantity > 0 && order.Lines.All(x => x.ProductId != l.ProductId)))
        {
            // A new line takes the catalog price now; lines already on the order keep theirs (historical price).
            using var product = GatewayStore.Command(connection, tx, "SELECT name, price_minor FROM products WHERE id = $id AND is_active = 1;");
            product.Parameters.AddWithValue("$id", add.ProductId);
            using var reader = product.ExecuteReader();
            if (!reader.Read())
            {
                throw new GatewayException(409, "unknown_product", "Un produit de la commande est inconnu ou indisponible.", order);
            }

            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO shared_order_lines (order_id, product_id, line_no, product_name, unit_price_minor, quantity, note)
                VALUES ($order, $product, (SELECT COALESCE(MAX(line_no), 0) + 1 FROM shared_order_lines WHERE order_id = $order), $name, $price, $qty, $note);
                """);
            insert.Parameters.AddWithValue("$note", (object?)notes.GetValueOrDefault(add.ProductId) ?? DBNull.Value);
            insert.Parameters.AddWithValue("$order", order.Id);
            insert.Parameters.AddWithValue("$product", add.ProductId);
            insert.Parameters.AddWithValue("$name", reader.GetString(0));
            insert.Parameters.AddWithValue("$price", reader.GetInt64(1));
            insert.Parameters.AddWithValue("$qty", add.Quantity);
            insert.ExecuteNonQuery();
            changed = true;
        }

        return changed;
    }

    private static void RequireFreeTable(SqliteConnection connection, SqliteTransaction tx, string tableId, string orderId)
    {
        using (var table = GatewayStore.Command(connection, tx, "SELECT number FROM floor_tables WHERE id = $id AND archived = 0;"))
        {
            table.Parameters.AddWithValue("$id", tableId);
            if (table.ExecuteScalar() is null)
            {
                throw new GatewayException(409, "table_not_found", "Cette table n'existe plus sur le plan.");
            }
        }

        using var busy = GatewayStore.Command(connection, tx, """
            SELECT id FROM shared_orders WHERE table_id = $table AND id <> $order
                AND cancelled_at IS NULL AND paid_at IS NULL AND merged_at IS NULL AND discarded_at IS NULL;
            """);
        busy.Parameters.AddWithValue("$table", tableId);
        busy.Parameters.AddWithValue("$order", orderId);
        if (busy.ExecuteScalar() is string other)
        {
            var current = LoadOrder(connection, tx, other)!;
            throw new GatewayException(409, "table_occupied", $"La table {current.TableNumber} est occupée (commande n°{current.Number}).", current);
        }
    }

    /// <summary>Records the service; the table number and room are copied so the history keeps them if the plan changes.</summary>
    private static void UpdateService(SqliteConnection connection, SqliteTransaction tx, string orderId, string mode, string? tableId, int? covers, string? customer)
    {
        using var update = GatewayStore.Command(connection, tx, """
            UPDATE shared_orders SET mode = $mode, table_id = $table, covers = $covers, customer_name = $customer,
                table_number = (SELECT number FROM floor_tables WHERE id = $table),
                space_name = (SELECT s.name FROM floor_tables t JOIN floor_spaces s ON s.id = t.space_id WHERE t.id = $table),
                bill_requested_at = CASE WHEN $table IS NULL THEN NULL ELSE bill_requested_at END
            WHERE id = $id;
            """);
        update.Parameters.AddWithValue("$id", orderId);
        update.Parameters.AddWithValue("$mode", mode);
        update.Parameters.AddWithValue("$table", (object?)tableId ?? DBNull.Value);
        update.Parameters.AddWithValue("$covers", (object?)covers ?? DBNull.Value);
        update.Parameters.AddWithValue("$customer", (object?)customer ?? DBNull.Value);
        update.ExecuteNonQuery();
    }

    private static object SubmittedTerminal(SqliteConnection connection, SqliteTransaction tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, "SELECT submitted_by FROM shared_orders WHERE id = $id;");
        query.Parameters.AddWithValue("$id", orderId);
        return query.ExecuteScalar() ?? DBNull.Value;
    }
}
