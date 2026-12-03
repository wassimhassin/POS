using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Core.Printing;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>A rejected request. <see cref="StatusCode"/> is the HTTP status; <see cref="Current"/> is set on conflicts.</summary>
public sealed class GatewayException : Exception
{
    public GatewayException(int statusCode, string code, string message, SharedOrder? current = null) : base(message)
    {
        StatusCode = statusCode;
        Code = code;
        Current = current;
    }

    public GatewayException() : this(400, "bad_request", "Requête invalide.") { }

    public GatewayException(string message) : this(400, "bad_request", message) { }

    public GatewayException(string message, Exception innerException) : base(message, innerException)
    {
        StatusCode = 400;
        Code = "bad_request";
    }

    public int StatusCode { get; }

    public string Code { get; }

    public SharedOrder? Current { get; }
}

/// <summary>
/// Authoritative shared-order state for the branch. Single serialized writer: every mutation runs in
/// one SQLite transaction that (1) checks the idempotency key, (2) validates and applies the change
/// with optimistic concurrency, (3) appends to the operation journal, (4) stores the response for
/// replay and, for a submission, (5) creates one print intent + durable print job per station.
/// The client is acknowledged only after commit.
/// </summary>
public sealed partial class OrderService(GatewayStore store, PrintQueue printQueue, ILogger<OrderService> logger)
{
    public const int MaxAddQuantity = 99;
    private static readonly TimeSpan SubmittedVisibleFor = TimeSpan.FromHours(24);

    private Lock _writer => store.WriteLock; // shared with cloud catalog application (doc 19)

    /// <summary>Called after a submission committed print jobs (wakes the print worker).</summary>
    public Action? PrintJobsCreated { get; set; }

    /// <summary>Called after a commit appended a cloud outbox event (wakes the sync worker).</summary>
    public Action? OutboxAppended { get; set; }

#if DEBUG
    /// <summary>Test-only fault injection (Debug builds): kill the process right after a commit of this operation type.</summary>
    public string? CrashAfterCommitOf { get; set; }
#endif

    public OrdersSnapshot Snapshot()
    {
        using var connection = store.Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        var position = Convert.ToInt64(GatewayStore.Scalar(connection, tx, "SELECT COALESCE(MAX(position), 0) FROM operations;"), CultureInfo.InvariantCulture);
        using var query = GatewayStore.Command(connection, tx, """
            SELECT id FROM shared_orders
            WHERE (cancelled_at IS NULL AND paid_at IS NULL AND merged_at IS NULL AND discarded_at IS NULL)
               OR submitted_at >= $since OR cancelled_at >= $since OR paid_at >= $since OR merged_at >= $since
            ORDER BY number DESC LIMIT 100;
            """);
        query.Parameters.AddWithValue("$since", DateTimeOffset.UtcNow.Subtract(SubmittedVisibleFor).ToString("O", CultureInfo.InvariantCulture));
        var ids = new List<string>();
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                ids.Add(reader.GetString(0));
            }
        }

        var orders = ids.Select(id => LoadOrder(connection, tx, id)!).ToList();
        tx.Commit();
        return new OrdersSnapshot(position, orders);
    }

    public SharedOrder Get(string orderId)
    {
        RequireId(orderId, "order_not_found");
        using var connection = store.Database.OpenConnection();
        return LoadOrder(connection, null, orderId) ?? throw NotFound();
    }

    public IReadOnlyList<PrintIntent> PrintIntents(string orderId)
    {
        RequireId(orderId, "order_not_found");
        using var connection = store.Database.OpenConnection();
        return LoadIntents(connection, null, orderId);
    }

    public OperationResult CreateOrder(TerminalSession session, OperatorRef? actor, CreateOrderRequest request)
    {
        var label = ValidateLabel(request.Label);
        return Execute(session, actor, "create_order", null, request.OperationId, request, (connection, tx, now) =>
        {
            var id = Guid.NewGuid().ToString("D");
            var number = Convert.ToInt32(GatewayStore.Scalar(connection, tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM shared_orders;"), CultureInfo.InvariantCulture);
            var currency = GatewayStore.Scalar(connection, tx, """
                SELECT COALESCE((SELECT currency FROM catalog_state WHERE id = 1 AND mode = 'cloud'), (SELECT currency FROM products ORDER BY sort_order LIMIT 1));
                """) as string ?? "TND";
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO shared_orders (id, branch_id, number, label, status, version, currency, created_by, created_at, updated_by, updated_at,
                    created_by_operator_id, created_by_operator_name, updated_by_operator_name)
                VALUES ($id, $branch, $number, $label, 'open', 1, $currency, $terminal, $now, $terminal, $now, $opId, $opName, $opName);
                """);
            insert.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$branch", session.BranchId);
            insert.Parameters.AddWithValue("$number", number);
            insert.Parameters.AddWithValue("$label", (object?)label ?? DBNull.Value);
            insert.Parameters.AddWithValue("$currency", currency);
            insert.Parameters.AddWithValue("$terminal", session.TerminalId);
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
            return new Applied(id, null, [], []);
        });
    }

    public OperationResult AddItem(TerminalSession session, OperatorRef? actor, string orderId, AddItemRequest request)
    {
        RequireId(orderId, "order_not_found");
        if (string.IsNullOrWhiteSpace(request.ProductId) || request.ProductId.Length > 64)
        {
            throw new GatewayException(400, "invalid_product", "Produit invalide.");
        }

        if (request.Quantity is < 1 or > MaxAddQuantity)
        {
            throw new GatewayException(400, "invalid_quantity", $"La quantité doit être comprise entre 1 et {MaxAddQuantity}.");
        }

        return Execute(session, actor, "add_item", orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = RequireOpen(connection, tx, orderId);
            var existing = order.Lines.FirstOrDefault(l => l.ProductId == request.ProductId);
            if (existing is not null)
            {
                var quantity = existing.Quantity + request.Quantity;
                if (quantity > GatewayProtocol.MaxQuantity)
                {
                    throw new GatewayException(409, "quantity_limit", $"Quantité maximale atteinte ({GatewayProtocol.MaxQuantity}).", order);
                }

                SetLineQuantity(connection, tx, orderId, request.ProductId, quantity);
            }
            else
            {
                using var product = GatewayStore.Command(connection, tx, "SELECT name, price_minor FROM products WHERE id = $id AND is_active = 1;");
                product.Parameters.AddWithValue("$id", request.ProductId);
                using var reader = product.ExecuteReader();
                if (!reader.Read())
                {
                    throw new GatewayException(400, "unknown_product", "Produit inconnu ou indisponible.");
                }

                using var insert = GatewayStore.Command(connection, tx, """
                    INSERT INTO shared_order_lines (order_id, product_id, line_no, product_name, unit_price_minor, quantity)
                    VALUES ($order, $product, (SELECT COALESCE(MAX(line_no), 0) + 1 FROM shared_order_lines WHERE order_id = $order), $name, $price, $qty);
                    """);
                insert.Parameters.AddWithValue("$order", orderId);
                insert.Parameters.AddWithValue("$product", request.ProductId);
                insert.Parameters.AddWithValue("$name", reader.GetString(0));
                insert.Parameters.AddWithValue("$price", reader.GetInt64(1));
                insert.Parameters.AddWithValue("$qty", request.Quantity);
                insert.ExecuteNonQuery();
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, null, [], []);
        });
    }

    public OperationResult SetQuantity(TerminalSession session, OperatorRef? actor, string orderId, SetQuantityRequest request)
    {
        RequireId(orderId, "order_not_found");
        if (request.Quantity is < 0 or > GatewayProtocol.MaxQuantity)
        {
            throw new GatewayException(400, "invalid_quantity", $"La quantité doit être comprise entre 0 et {GatewayProtocol.MaxQuantity}.");
        }

        return Execute(session, actor, "set_quantity", orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = RequireOpen(connection, tx, orderId);
            RequireVersion(order, request.ExpectedVersion);
            if (order.Lines.All(l => l.ProductId != request.ProductId))
            {
                throw new GatewayException(409, "line_not_found", "Cet article n'est plus dans la commande.", order);
            }

            SetLineQuantity(connection, tx, orderId, request.ProductId, request.Quantity);
            RequireDiscountBelowTotal(connection, tx, orderId);
            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    public OperationResult Submit(TerminalSession session, OperatorRef? actor, string orderId, SubmitRequest request)
    {
        RequireId(orderId, "order_not_found");
        var result = Execute(session, actor, "submit", orderId, request.OperationId, request, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            if (order.Status == SharedOrderStatus.Cancelled)
            {
                throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} a été annulée.", order);
            }

            if (order.SubmittedAt is not null)
            {
                throw new GatewayException(409, "order_already_submitted", $"La commande n°{order.Number} a déjà été envoyée en préparation.", order);
            }

            RequireVersion(order, request.ExpectedVersion);
            if (order.Lines.Count == 0)
            {
                throw new GatewayException(409, "empty_order", "Impossible d'envoyer une commande vide.", order);
            }

            var (intents, unrouted) = SendRound(connection, tx, session, actor, order, request.OperationId, now);
            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, intents, unrouted);
        });

        if (!result.Replayed && result.PrintIntents.Count > 0)
        {
            PrintJobsCreated?.Invoke();
        }

        return result;
    }

    /// <summary>
    /// Phase 2.2C: cancels an open or sent order with a reason (final). <paramref name="approve"/> is called only when the
    /// operator lacks orders.cancel, inside the writer lock and only if the cancellation is about to apply (a replay never
    /// consumes an approval); it returns the approving manager or throws.
    /// </summary>
    public OperationResult Cancel(TerminalSession session, OperatorRef actor, bool actorMayCancel, string orderId, CancelOrderRequest request,
        Func<OperatorRef> approve)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(approve);
        RequireId(orderId, "order_not_found");
        var reason = request.Reason?.Trim() ?? "";
        if (reason.Length is 0 or > GatewayProtocol.MaxCancelReasonLength || reason.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_reason", $"Indiquez le motif de l'annulation ({GatewayProtocol.MaxCancelReasonLength} caractères maximum).");
        }

        // The approval token is single-use and not part of the request identity: a retry with the same operation id replays.
        return Execute(session, actor, SyncEventTypes.CancelOrder, orderId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
            if (order.Status == SharedOrderStatus.Cancelled)
            {
                throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} est déjà annulée.", order);
            }

            if (order.Status is SharedOrderStatus.Merged or SharedOrderStatus.Discarded)
            {
                throw Closed(order);
            }

            RequireVersion(order, request.ExpectedVersion);
            if (order.PaidMinor - order.RefundedMinor > 0)
            {
                // Phase 2.4A: money received is never silently kept or lost: it is refunded (with its reason) first.
                throw new GatewayException(409, "refund_required",
                    $"La commande n°{order.Number} a {Money.FormatTnd(order.PaidMinor - order.RefundedMinor)} DT encaissés : remboursez-les avant d'annuler.", order);
            }

            var approver = actorMayCancel ? null : approve();
            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE shared_orders SET cancelled_at = $now, cancelled_by_operator_id = $opId, cancelled_by_operator_name = $opName,
                    cancel_reason = $reason, cancel_approved_by_id = $apId, cancel_approved_by_name = $apName WHERE id = $id;
                """))
            {
                update.Parameters.AddWithValue("$id", orderId);
                update.Parameters.AddWithValue("$now", now);
                update.Parameters.AddWithValue("$opId", actor.Id);
                update.Parameters.AddWithValue("$opName", actor.Name);
                update.Parameters.AddWithValue("$reason", reason);
                update.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
                update.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
                update.ExecuteNonQuery();
            }

            BumpVersion(connection, tx, orderId, session.TerminalId, actor, now);
            return new Applied(orderId, request.ExpectedVersion, [], []);
        });
    }

    /// <summary>
    /// Settles an operation whose response the terminal never received. If it was applied, returns its
    /// result. Otherwise the ID is burned ("abandoned") inside the writer lock, so a delayed duplicate
    /// can never apply it later: the outcome becomes definitive either way.
    /// </summary>
    public OperationResolution Resolve(TerminalSession session, string operationId)
    {
        RequireId(operationId, "invalid_operation_id");
        lock (_writer)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var existing = FindOperation(connection, tx, operationId);
            if (existing is not null)
            {
                if (existing.TerminalId != session.TerminalId)
                {
                    throw new GatewayException(404, "operation_not_found", "Opération inconnue.");
                }

                // Phase 2.4B: a cash-session operation has no order result (its outcome is the session, read again by the till).
                return existing.Status == OperationStatus.Applied
                    ? new OperationResolution(operationId, OperationStatus.Applied, SyncEventTypes.CashEvents.Contains(existing.Type) ? null : Replay(existing))
                    : new OperationResolution(operationId, OperationStatus.Abandoned, null);
            }

            // During a recovery an unknown id may be an operation the cloud confirmed but this database does not have
            // yet: burning it now would contradict the cloud. It stays unresolved (pending on the terminal) until then.
            GatewayStore.RequireNormal(connection, tx);
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO operations (operation_id, terminal_id, type, status, at) VALUES ($op, $terminal, 'resolve', 'abandoned', $now);
                """);
            insert.Parameters.AddWithValue("$op", operationId);
            insert.Parameters.AddWithValue("$terminal", session.TerminalId);
            insert.Parameters.AddWithValue("$now", store.Now());
            insert.ExecuteNonQuery();
            tx.Commit();
            LogAbandoned(logger, operationId, session.TerminalId);
            return new OperationResolution(operationId, OperationStatus.Abandoned, null);
        }
    }

    private sealed record Applied(string OrderId, long? ExpectedVersion, IReadOnlyList<PrintIntent> Intents, IReadOnlyList<string> Unrouted,
        IReadOnlyList<(string OrderId, string EventType)>? Related = null);

    private sealed record StoredOperation(long Position, string TerminalId, string Type, string Status, string? RequestHash, string? ResponseJson);

    private OperationResult Execute(
        TerminalSession session,
        OperatorRef? actor,
        string type,
        string? orderId,
        string operationId,
        object request,
        Func<SqliteConnection, SqliteTransaction, string, Applied> apply)
    {
        RequireId(operationId, "invalid_operation_id");
        var requestHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{type}\n{orderId}\n{JsonSerializer.Serialize(request, request.GetType(), GatewayProtocol.Json)}")));

        OperationResult result;
        lock (_writer)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction(); // BEGIN IMMEDIATE: single writer

            var existing = FindOperation(connection, tx, operationId);
            if (existing is not null)
            {
                // RequestHash NULL = operation imported from the cloud during a recovery (request body unknown): same
                // id from the same terminal is a replay of that confirmed operation.
                if (existing.TerminalId != session.TerminalId
                    || existing.Status == OperationStatus.Applied && existing.RequestHash is not null && existing.RequestHash != requestHash)
                {
                    throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                }

                if (SyncEventTypes.CashEvents.Contains(existing.Type))
                {
                    throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                }

                if (existing.Status == OperationStatus.Abandoned)
                {
                    throw new GatewayException(409, "operation_abandoned", "Cette opération a été annulée après une interruption ; elle n'a pas été appliquée.");
                }

                LogReplayed(logger, operationId, type, session.TerminalId);
                return Replay(existing);
            }

            GatewayStore.RequireNormal(connection, tx); // shared writes wait for a verified recovery
            var now = store.Now();
            long position;
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO operations (operation_id, terminal_id, type, status, request_hash, at, operator_id)
                VALUES ($op, $terminal, $type, 'applied', $hash, $now, $operator) RETURNING position;
                """))
            {
                insert.Parameters.AddWithValue("$operator", (object?)actor?.Id ?? DBNull.Value);
                insert.Parameters.AddWithValue("$op", operationId);
                insert.Parameters.AddWithValue("$terminal", session.TerminalId);
                insert.Parameters.AddWithValue("$type", type);
                insert.Parameters.AddWithValue("$hash", requestHash);
                insert.Parameters.AddWithValue("$now", now);
                position = Convert.ToInt64(insert.ExecuteScalar(), CultureInfo.InvariantCulture);
            }

            var applied = apply(connection, tx, now);
            var order = LoadOrder(connection, tx, applied.OrderId)!;
            var related = (applied.Related ?? []).Select(r => (Order: LoadOrder(connection, tx, r.OrderId)!, r.EventType)).ToList();
            result = new OperationResult(operationId, position, false, order, applied.Intents, applied.Unrouted,
                related.Count > 0 ? [.. related.Select(r => r.Order)] : null);

            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE operations SET order_id = $order, expected_version = $expected, result_version = $version, response_json = $response
                WHERE position = $position;
                """))
            {
                update.Parameters.AddWithValue("$order", order.Id);
                update.Parameters.AddWithValue("$expected", (object?)applied.ExpectedVersion ?? DBNull.Value);
                update.Parameters.AddWithValue("$version", order.Version);
                update.Parameters.AddWithValue("$response", JsonSerializer.Serialize(result, GatewayProtocol.Json));
                update.Parameters.AddWithValue("$position", position);
                update.ExecuteNonQuery();
            }

            // Same transaction: the change and its cloud outbox event commit (or roll back) together.
            var sequence = GatewayStore.AppendOutbox(connection, tx, operationId, type, position, session.TerminalId,
                GatewayStore.ToSyncOrder(order, LoadOperatorIds(connection, tx, order.Id), LoadSyncFinancials(connection, tx, order.Id)),
                applied.Intents.Count > 0 ? [.. applied.Intents.Select(i => i.StationId)] : null, null, now, actor?.ToSync());

            // Phase 2.4C: an operation changing a second order (merge) records its state too, under an id derived from the
            // operation id (deterministic, so a recovery imports it once; it is not an operation of its own).
            foreach (var (other, eventType) in related)
            {
                GatewayStore.AppendOutbox(connection, tx, SyncProtocol.DerivedEventId(operationId, eventType), eventType, null, session.TerminalId,
                    GatewayStore.ToSyncOrder(other, LoadOperatorIds(connection, tx, other.Id), LoadSyncFinancials(connection, tx, other.Id)),
                    null, null, now, actor?.ToSync());
            }

            tx.Commit();
            LogApplied(logger, type, operationId, session.TerminalId, order.Id, order.Version, position);
            LogOutbox(logger, operationId, sequence);
        }

        OutboxAppended?.Invoke();

#if DEBUG
        if (CrashAfterCommitOf == type)
        {
            LogFaultInjected(logger, type);
            System.Diagnostics.Process.GetCurrentProcess().Kill(); // simulated power cut: committed, never acknowledged
        }
#endif
        return result;
    }

    private static OperationResult Replay(StoredOperation existing) =>
        JsonSerializer.Deserialize<OperationResult>(existing.ResponseJson!, GatewayProtocol.Json)! with { Replayed = true };

    private static StoredOperation? FindOperation(SqliteConnection connection, SqliteTransaction tx, string operationId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT position, terminal_id, type, status, request_hash, response_json FROM operations WHERE operation_id = $op;
            """);
        query.Parameters.AddWithValue("$op", operationId);
        using var reader = query.ExecuteReader();
        return reader.Read()
            ? new StoredOperation(reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4), reader.IsDBNull(5) ? null : reader.GetString(5))
            : null;
    }

    /// <summary>
    /// Phase 2.4C: sends what is not sent yet as the next preparation round (marks the lines sent, numbers the round, and
    /// creates one ticket per station with only those quantities). The first round also makes the order "submitted".
    /// </summary>
    private (IReadOnlyList<PrintIntent>, IReadOnlyList<string>) SendRound(
        SqliteConnection connection, SqliteTransaction tx, TerminalSession session, OperatorRef? actor, SharedOrder order, string operationId, string now)
    {
        var pending = order.Lines.Where(l => l.Quantity > l.SentQuantity)
            .Select(l => l with { Quantity = l.Quantity - l.SentQuantity, LineTotalMinor = l.UnitPriceMinor * (l.Quantity - l.SentQuantity) }).ToList();
        if (pending.Count == 0)
        {
            throw new GatewayException(409, "nothing_to_send", "Tous les articles ont déjà été envoyés en préparation.", order);
        }

        if (order.Mode == OrderModes.DineIn && order.TableId is null)
        {
            throw new GatewayException(409, "table_required", "Choisissez une table avant d'envoyer une commande sur place.", order);
        }

        using (var lines = GatewayStore.Command(connection, tx, """
            UPDATE shared_order_lines SET sent_quantity = quantity, sent_at = $now WHERE order_id = $id AND quantity > sent_quantity;
            """))
        {
            lines.Parameters.AddWithValue("$id", order.Id);
            lines.Parameters.AddWithValue("$now", now);
            lines.ExecuteNonQuery();
        }

        using (var update = GatewayStore.Command(connection, tx, """
            UPDATE shared_orders SET rounds = rounds + 1, status = 'submitted', submitted_by = COALESCE(submitted_by, $terminal),
                submitted_at = COALESCE(submitted_at, $now), submitted_by_operator_id = COALESCE(submitted_by_operator_id, $opId),
                submitted_by_operator_name = COALESCE(submitted_by_operator_name, $opName) WHERE id = $id;
            """))
        {
            update.Parameters.AddWithValue("$id", order.Id);
            update.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
            update.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
            update.Parameters.AddWithValue("$terminal", session.TerminalId);
            update.Parameters.AddWithValue("$now", now);
            update.ExecuteNonQuery();
        }

        return CreatePrintIntents(connection, tx, order with { Lines = pending }, order.Rounds + 1, operationId, now);
    }

    private (IReadOnlyList<PrintIntent>, IReadOnlyList<string>) CreatePrintIntents(
        SqliteConnection connection, SqliteTransaction tx, SharedOrder order, int round, string operationId, string now)
    {
        var routing = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var line in order.Lines)
        {
            using var query = GatewayStore.Command(connection, tx, "SELECT station_id FROM products WHERE id = $id;");
            query.Parameters.AddWithValue("$id", line.ProductId);
            routing[line.ProductId] = query.ExecuteScalar() as string;
        }

        var stations = new List<(string Id, string Name, int Width)>();
        using (var query = GatewayStore.Command(connection, tx, "SELECT id, name, paper_width_mm FROM print_destinations WHERE kind = 'station' ORDER BY sort_order;"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                stations.Add((reader.GetString(0), reader.GetString(1), reader.GetInt32(2)));
            }
        }

        var number = order.Number.ToString("D3", CultureInfo.InvariantCulture);
        var orderedAt = DateTimeOffset.Parse(now, CultureInfo.InvariantCulture);
        var intents = new List<PrintIntent>();
        foreach (var station in stations)
        {
            var lines = order.Lines.Where(l => routing[l.ProductId] == station.Id).ToList();
            if (lines.Count == 0)
            {
                continue;
            }

            var heading = station.Name + (order.TableNumber is { } table ? $" · Table {table}" : "") + (round > 1 ? $" · suite {round}" : "");
            var source = new TicketSource(TicketLayout.StationKind, number, orderedAt, heading,
                lines.Select(l => new TicketItem(l.Name, l.Quantity, l.UnitPriceMinor, l.LineTotalMinor)).ToList(),
                lines.Sum(l => l.Quantity), lines.Sum(l => l.LineTotalMinor), order.Currency);
            var jobId = printQueue.Enqueue(connection, tx, new NewPrintJob(
                TicketLayout.StationKind, station.Id, order.Id, number, source, station.Width, 0, null));

            // The primary key (order_id, round, station_id) makes a second ticket for the same round and station impossible.
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO print_intents (order_id, round, station_id, print_job_id, operation_id, created_at) VALUES ($order, $round, $station, $job, $op, $now);
                """);
            insert.Parameters.AddWithValue("$round", round);
            insert.Parameters.AddWithValue("$order", order.Id);
            insert.Parameters.AddWithValue("$station", station.Id);
            insert.Parameters.AddWithValue("$job", jobId);
            insert.Parameters.AddWithValue("$op", operationId);
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
            intents.Add(new PrintIntent(station.Id, jobId));
        }

        var unrouted = order.Lines.Where(l => routing[l.ProductId] is null).Select(l => l.Name).ToList();
        return (intents, unrouted);
    }

    private static SharedOrder RequireOpen(SqliteConnection connection, SqliteTransaction tx, string orderId)
    {
        var order = LoadOrder(connection, tx, orderId) ?? throw NotFound();
        if (order.Payments is { Count: > 0 } && order.Status is SharedOrderStatus.Open or SharedOrderStatus.Paid)
        {
            throw new GatewayException(409, "order_has_payments",
                $"Des paiements sont enregistrés sur la commande n°{order.Number} : ses articles ne peuvent plus être modifiés.", order);
        }

        return order.Status switch
        {
            SharedOrderStatus.Open => order,
            SharedOrderStatus.Cancelled => throw new GatewayException(409, "order_cancelled", $"La commande n°{order.Number} a été annulée.", order),
            SharedOrderStatus.Paid => throw new GatewayException(409, "order_paid", $"La commande n°{order.Number} est déjà encaissée.", order),
            SharedOrderStatus.Merged or SharedOrderStatus.Discarded => throw Closed(order),
            _ => throw new GatewayException(409, "order_already_submitted", $"La commande n°{order.Number} a déjà été envoyée en préparation.", order),
        };
    }

    private static void RequireVersion(SharedOrder order, long expectedVersion)
    {
        if (order.Version != expectedVersion)
        {
            throw new GatewayException(409, "version_conflict",
                $"La commande n°{order.Number} a été modifiée par {order.UpdatedByName}. Vérifiez la commande à jour puis recommencez.", order);
        }
    }

    private static void SetLineQuantity(SqliteConnection connection, SqliteTransaction tx, string orderId, string productId, int quantity)
    {
        using var command = GatewayStore.Command(connection, tx, quantity == 0
            ? "DELETE FROM shared_order_lines WHERE order_id = $order AND product_id = $product;"
            : "UPDATE shared_order_lines SET quantity = $qty WHERE order_id = $order AND product_id = $product;");
        command.Parameters.AddWithValue("$order", orderId);
        command.Parameters.AddWithValue("$product", productId);
        command.Parameters.AddWithValue("$qty", quantity);
        command.ExecuteNonQuery();
    }

    private static void BumpVersion(SqliteConnection connection, SqliteTransaction tx, string orderId, string terminalId, OperatorRef? actor, string now)
    {
        using var update = GatewayStore.Command(connection, tx, """
            UPDATE shared_orders SET version = version + 1, updated_by = $terminal, updated_at = $now, updated_by_operator_name = $opName WHERE id = $id;
            """);
        update.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
        update.Parameters.AddWithValue("$id", orderId);
        update.Parameters.AddWithValue("$terminal", terminalId);
        update.Parameters.AddWithValue("$now", now);
        update.ExecuteNonQuery();
    }

    internal static SharedOrder? LoadOrder(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT o.id, o.number, o.label,
                   CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.paid_at IS NOT NULL THEN 'paid' WHEN o.merged_at IS NOT NULL THEN 'merged'
                        WHEN o.discarded_at IS NOT NULL THEN 'discarded' ELSE o.status END, o.version, o.currency,
                   c.name, u.name, o.created_at, o.updated_at, o.submitted_at, s.name,
                   o.created_by_operator_name, o.updated_by_operator_name, o.submitted_by_operator_name, o.cancelled_at, o.cancelled_by_operator_name,
                   o.cancel_reason, o.cancel_approved_by_name,
                   o.discount_kind, o.discount_value, o.discount_reason, o.discount_by_operator_name, o.discount_approved_by_name, o.discount_at,
                   o.split_parts, o.split_base_minor, o.paid_at,
                   o.mode, o.table_id, o.table_number, o.space_name, o.covers, o.customer_name, o.bill_requested_at,
                   o.merged_into_id, m.number, o.merged_at, o.discarded_at, o.rounds,
                   ft.number, fs.name
            FROM shared_orders o
            JOIN terminals c ON c.id = o.created_by
            JOIN terminals u ON u.id = o.updated_by
            LEFT JOIN terminals s ON s.id = o.submitted_by
            LEFT JOIN shared_orders m ON m.id = o.merged_into_id
            LEFT JOIN floor_tables ft ON ft.id = o.table_id
            LEFT JOIN floor_spaces fs ON fs.id = ft.space_id
            WHERE o.id = $id;
            """);
        query.Parameters.AddWithValue("$id", orderId);
        using var reader = query.ExecuteReader();
        if (!reader.Read())
        {
            return null;
        }

        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        long? Number(int i) => reader.IsDBNull(i) ? null : reader.GetInt64(i);
        var (id, number, label, status, version, currency) =
            (reader.GetString(0), reader.GetInt32(1), Text(2), reader.GetString(3), reader.GetInt64(4), reader.GetString(5));
        var (createdBy, updatedBy, createdAt, updatedAt, submittedAt, submittedBy) =
            (reader.GetString(6), reader.GetString(7), reader.GetString(8), reader.GetString(9), Text(10), Text(11));
        var (createdOp, updatedOp, submittedOp, cancelledAt, cancelledOp, cancelReason, approvedBy) =
            (Text(12), Text(13), Text(14), Text(15), Text(16), Text(17), Text(18));
        var (discountKind, discountValue, discountReason, discountBy, discountApprovedBy, discountAt) =
            (Text(19), Number(20), Text(21), Text(22), Text(23), Text(24));
        var (splitParts, splitBase, paidAt) = (Number(25) is { } n ? (int)n : (int?)null, Number(26), Text(27));
        int? Int(int i) => reader.IsDBNull(i) ? null : reader.GetInt32(i);
        var (mode, tableId, billAt, mergedInto, mergedNumber, mergedAt, discardedAt, rounds) =
            (reader.GetString(28), Text(29), Text(34), Text(35), Int(36), Text(37), Text(38), reader.GetInt32(39));
        var active = cancelledAt is null && paidAt is null && mergedAt is null && discardedAt is null;
        // An active order shows its table as it is on the plan now; a finished one as it was (recorded on the order).
        var (tableNumber, spaceName) = active && Int(40) is { } current ? (current, Text(41)) : (Int(30), Text(31));
        var (covers, customer) = (Int(32), Text(33));

        var lines = new List<SharedOrderLine>();
        using var linesQuery = GatewayStore.Command(connection, tx, """
            SELECT l.product_id, l.product_name, l.unit_price_minor, l.quantity, p.station_id, l.sent_quantity, l.sent_at
            FROM shared_order_lines l LEFT JOIN products p ON p.id = l.product_id
            WHERE l.order_id = $id ORDER BY l.line_no;
            """);
        linesQuery.Parameters.AddWithValue("$id", orderId);
        using (var lineReader = linesQuery.ExecuteReader())
        {
            while (lineReader.Read())
            {
                var price = lineReader.GetInt64(2);
                var quantity = lineReader.GetInt32(3);
                lines.Add(new SharedOrderLine(lineReader.GetString(0), lineReader.GetString(1), price, quantity, price * quantity,
                    lineReader.IsDBNull(4) ? null : lineReader.GetString(4), lineReader.GetInt32(5), lineReader.IsDBNull(6) ? null : lineReader.GetString(6)));
            }
        }

        var payments = LoadPayments(connection, tx, orderId);
        var refunds = LoadRefunds(connection, tx, orderId);
        var gross = lines.Sum(l => l.LineTotalMinor);
        OrderDiscount? discount = null;
        if (discountKind is not null && discountValue is { } value)
        {
            discount = new OrderDiscount(discountKind, value, Math.Min(gross, CheckoutMath.DiscountAmount(gross, discountKind, value)), discountReason ?? "",
                discountBy, discountApprovedBy, discountAt ?? updatedAt);
        }

        var net = gross - (discount?.AmountMinor ?? 0);
        var paid = payments.Sum(p => p.AmountMinor);
        var refunded = refunds.Sum(r => r.AmountMinor);
        var due = !active ? 0 : Math.Max(0, net - (paid - refunded));

        return new SharedOrder(id, number, label, status, version, lines, lines.Sum(l => l.Quantity), gross,
            currency, createdBy, updatedBy, createdAt, updatedAt, submittedAt, submittedBy,
            createdOp, updatedOp, submittedOp, cancelledAt, cancelledOp, cancelReason, approvedBy,
            discount?.AmountMinor ?? 0, net, paid, refunded, due, discount, payments, refunds, paidAt, splitParts, splitBase,
            mode, tableId, tableNumber, spaceName, covers, customer, billAt, mergedInto, mergedNumber, mergedAt, discardedAt, rounds,
            lines.Select(l => l.SentAt).Where(a => a is not null).Max());
    }

    /// <summary>Operator ids for the cloud event (the terminal-facing <see cref="SharedOrder"/> carries names only).</summary>
    internal static OrderOperatorIds LoadOperatorIds(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT created_by_operator_id, submitted_by_operator_id, cancelled_by_operator_id, cancel_approved_by_id FROM shared_orders WHERE id = $id;
            """);
        query.Parameters.AddWithValue("$id", orderId);
        using var reader = query.ExecuteReader();
        reader.Read();
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        return new OrderOperatorIds(Text(0), Text(1), Text(2), Text(3));
    }

    private static List<PrintIntent> LoadIntents(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, "SELECT station_id, print_job_id FROM print_intents WHERE order_id = $id ORDER BY round, station_id;");
        query.Parameters.AddWithValue("$id", orderId);
        using var reader = query.ExecuteReader();
        var list = new List<PrintIntent>();
        while (reader.Read())
        {
            list.Add(new PrintIntent(reader.GetString(0), reader.GetString(1)));
        }

        return list;
    }

    private static string? ValidateLabel(string? label)
    {
        if (label is null)
        {
            return null;
        }

        label = label.Trim();
        if (label.Length > GatewayProtocol.MaxLabelLength || label.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_label", $"Libellé invalide ({GatewayProtocol.MaxLabelLength} caractères maximum).");
        }

        return label.Length == 0 ? null : label;
    }

    private static void RequireId(string? id, string code)
    {
        if (!GatewayProtocol.IsId(id))
        {
            throw code == "order_not_found" ? NotFound() : new GatewayException(400, code, "Identifiant invalide.");
        }
    }

    private static GatewayException NotFound() => new(404, "order_not_found", "Commande introuvable.");

    private static GatewayException Closed(SharedOrder order) => order.Status == SharedOrderStatus.Merged
        ? new(409, "order_merged", $"La commande n°{order.Number} a été regroupée avec la commande n°{order.MergedIntoNumber}.", order)
        : new(409, "order_discarded", $"La commande n°{order.Number} a été libérée.", order);


    [LoggerMessage(Level = LogLevel.Information, Message = "Applied {OperationType} {OperationId} by {TerminalId} on order {OrderId} → version {OrderVersion} at position {LogPosition}")]
    private static partial void LogApplied(ILogger logger, string operationType, string operationId, string terminalId, string orderId, long orderVersion, long logPosition);

    [LoggerMessage(Level = LogLevel.Debug, Message = "Operation {OperationId} queued for the cloud at outbox sequence {Sequence}")]
    private static partial void LogOutbox(ILogger logger, string operationId, long sequence);

    [LoggerMessage(Level = LogLevel.Information, Message = "Replayed {OperationId} ({OperationType}) for {TerminalId}: original result returned, nothing re-applied")]
    private static partial void LogReplayed(ILogger logger, string operationId, string operationType, string terminalId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Operation {OperationId} from {TerminalId} was never applied and is now abandoned")]
    private static partial void LogAbandoned(ILogger logger, string operationId, string terminalId);

#if DEBUG
    [LoggerMessage(Level = LogLevel.Critical, Message = "FAULT INJECTION: killing the gateway after committing {OperationType}")]
    private static partial void LogFaultInjected(ILogger logger, string operationType);
#endif
}
