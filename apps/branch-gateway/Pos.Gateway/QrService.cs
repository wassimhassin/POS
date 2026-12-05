using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4F (doc 27): customer QR requests on the gateway. Submissions pulled from the cloud are stored (once, by id) as
/// pending; staff holding the orders permission accept or refuse them (or the gateway accepts them in automatic mode).
/// Accepting merges the lines into the table's active order (or opens one) and sends the round through the existing
/// <see cref="OrderService.SaveOrder"/>: tickets, printing and kitchen displays are reused unchanged, and the request is
/// marked accepted in the same transaction (dispatched exactly once: the submission id is the operation id). Each change of
/// a request increases its version, reported to the cloud until acknowledged.
/// </summary>
public sealed partial class QrService(GatewayStore store, OrderService orders, ILogger<QrService> logger)
{
    /// <summary>
    /// The reserved terminal QR orders are recorded under (tickets show it as their source). It has no key and no waiter
    /// device, so nothing can ever authenticate as it.
    /// </summary>
    public const string TerminalId = "0a51c0de-0000-4000-8000-000000000001";
    public const string TerminalName = "Commande QR client";

    /// <summary>Phase 2.4G: refusals made by the gateway itself in automatic mode (a price that changed).</summary>
    public static readonly OperatorRef AutoActor = new("qr", TerminalName);

    /// <summary>The reason shown to the customer when the price changed between their order and its acceptance.</summary>
    public const string PriceChangedReason = "Prix modifié depuis votre commande · commandez à nouveau au prix affiché";
    private static readonly TimeSpan VisibleFor = TimeSpan.FromHours(12);

    /// <summary>Requests arrived or were decided (tills and waiter phones reload them).</summary>
    public Action<int>? Changed { get; set; }

    /// <summary>A status changed: the relay reports it to the cloud.</summary>
    public Action? ReportNeeded { get; set; }

    /// <summary>An acceptance saved the table's order (terminals are told, as for any order change).</summary>
    public Action<OperationResult>? OrderSaved { get; set; }

    /// <summary>
    /// Stores the inbox (new submissions as pending, the branch settings, the cursor) in one transaction: the next poll's
    /// cursor confirms delivery only of what is durably here. Returns the new request ids and whether the settings changed.
    /// </summary>
    public (IReadOnlyList<string> Fresh, bool SettingsChanged) Store(QrInbox inbox)
    {
        ArgumentNullException.ThrowIfNull(inbox);
        var fresh = new List<string>();
        bool settingsChanged;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var now = store.Now();
            using (var state = GatewayStore.Command(connection, tx, "SELECT enabled, mode FROM qr_state WHERE id = 1;"))
            using (var r = state.ExecuteReader())
            {
                r.Read();
                settingsChanged = (r.GetInt64(0) == 1) != inbox.Enabled || r.GetString(1) != inbox.Mode;
            }

            using (var update = GatewayStore.Command(connection, tx, """
                UPDATE qr_state SET enabled = $enabled, mode = $mode, last_poll_at = $now, last_error = NULL, cursor = MAX(cursor, $cursor) WHERE id = 1;
                """))
            {
                update.Parameters.AddWithValue("$enabled", inbox.Enabled ? 1 : 0);
                update.Parameters.AddWithValue("$mode", QrProtocol.IsMode(inbox.Mode) ? inbox.Mode : QrProtocol.ModeApproval);
                update.Parameters.AddWithValue("$now", now);
                update.Parameters.AddWithValue("$cursor", Math.Max(0, inbox.Cursor));
                update.ExecuteNonQuery();
            }

            foreach (var s in inbox.Submissions ?? [])
            {
                if (!Valid(s))
                {
                    LogInvalid(logger, s?.Id ?? "?");
                    continue;
                }

                using var insert = GatewayStore.Command(connection, tx, """
                    INSERT INTO qr_requests (id, seq, table_id, table_number, customer_name, lines_json, total_minor, currency, submitted_at, received_at, status)
                    VALUES ($id, $seq, $table, $number, $customer, $lines, $total, $currency, $submitted, $now, 'pending')
                    ON CONFLICT (id) DO NOTHING;
                    """);
                insert.Parameters.AddWithValue("$id", s.Id);
                insert.Parameters.AddWithValue("$seq", s.Seq);
                insert.Parameters.AddWithValue("$table", s.TableId);
                insert.Parameters.AddWithValue("$number", (object?)s.TableNumber ?? DBNull.Value);
                insert.Parameters.AddWithValue("$customer", (object?)s.CustomerName ?? DBNull.Value);
                insert.Parameters.AddWithValue("$lines", JsonSerializer.Serialize(s.Lines.Select(l => new QrRequestLine(l.ProductId, l.Name, l.UnitPriceMinor, l.Quantity, l.Note)),
                    GatewayProtocol.Json));
                insert.Parameters.AddWithValue("$total", s.TotalMinor);
                insert.Parameters.AddWithValue("$currency", s.Currency);
                insert.Parameters.AddWithValue("$submitted", s.SubmittedAt);
                insert.Parameters.AddWithValue("$now", now);
                if (insert.ExecuteNonQuery() == 1)
                {
                    fresh.Add(s.Id);
                }
            }

            tx.Commit();
        }

        if (fresh.Count > 0)
        {
            LogReceived(logger, fresh.Count);
            ReportNeeded?.Invoke();
        }

        if (fresh.Count > 0 || settingsChanged)
        {
            Changed?.Invoke(PendingCount());
        }

        return (fresh, settingsChanged);
    }

    public void RecordPollFailure(string error)
    {
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var update = GatewayStore.Command(connection, null, "UPDATE qr_state SET last_error = $error WHERE id = 1;");
            update.Parameters.AddWithValue("$error", error.Length > 300 ? error[..300] : error);
            update.ExecuteNonQuery();
        }
    }

    public bool AutoMode()
    {
        using var connection = store.Database.OpenConnection();
        return GatewayStore.Scalar(connection, null, "SELECT mode FROM qr_state WHERE id = 1;") as string == QrProtocol.ModeAuto;
    }

    public int PendingCount()
    {
        using var connection = store.Database.OpenConnection();
        return Convert.ToInt32(GatewayStore.Scalar(connection, null, "SELECT COUNT(*) FROM qr_requests WHERE status = 'pending';"), CultureInfo.InvariantCulture);
    }

    /// <summary>Pending requests first (oldest first), then the decided ones of the last hours (newest first).</summary>
    public QrRequestsSnapshot Snapshot()
    {
        using var connection = store.Database.OpenConnection();
        bool enabled;
        string mode;
        string? lastPoll;
        using (var state = GatewayStore.Command(connection, null, "SELECT enabled, mode, last_poll_at FROM qr_state WHERE id = 1;"))
        using (var r = state.ExecuteReader())
        {
            r.Read();
            (enabled, mode, lastPoll) = (r.GetInt64(0) == 1, r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2));
        }

        var online = lastPoll is not null && DateTimeOffset.Parse(lastPoll, CultureInfo.InvariantCulture) >= DateTimeOffset.UtcNow - QrProtocol.PresenceWindow;
        var since = DateTimeOffset.UtcNow.Subtract(VisibleFor).ToString("O", CultureInfo.InvariantCulture);
        var requests = Query(connection, null, "WHERE r.status = 'pending' OR r.received_at >= $since", q => q.Parameters.AddWithValue("$since", since))
            .OrderBy(r => r.Status == QrRequestStatuses.Pending ? 0 : 1)
            .ThenBy(r => r.Status == QrRequestStatuses.Pending ? r.ReceivedAt : "")
            .ThenByDescending(r => r.ReceivedAt)
            .Take(100)
            .ToList();
        return new QrRequestsSnapshot(enabled, mode, online, lastPoll, requests);
    }

    public QrRequestInfo Get(string id)
    {
        RequireId(id);
        using var connection = store.Database.OpenConnection();
        return Find(connection, null, id) ?? throw NotFound();
    }

    /// <summary>
    /// Accepts a pending request: its lines are added to the table's active order (or a new one at that table) and sent to
    /// preparation in one operation whose id is the request's. <paramref name="actor"/> is the deciding staff member (null:
    /// automatic mode). Refused when a product is no longer available, active and QR-enabled on this branch, or the table
    /// is gone; another device's decision wins (409).
    /// </summary>
    public (QrDecisionResult Decision, OperationResult Operation) Accept(OperatorRef? actor, string id)
    {
        RequireId(id);
        EnsureTerminal();
        orders.Licensing?.EnsureCanSell(); // Phase 2.5: a QR request is a new sale
        var identity = store.GetIdentity() ?? throw new GatewayException(409, "not_initialized", "Passerelle non initialisée.");
        var session = new TerminalSession(TerminalId, TerminalName, identity.BranchId, DateTimeOffset.MaxValue);
        for (var attempt = 0; ; attempt++)
        {
            SaveOrderRequest request;
            using (var connection = store.Database.OpenConnection())
            {
                var pending = Find(connection, null, id) ?? throw NotFound();
                RequirePending(pending);
                RequireAvailable(connection, pending);
                using (var table = GatewayStore.Command(connection, null, "SELECT number FROM floor_tables WHERE id = $id AND archived = 0;"))
                {
                    table.Parameters.AddWithValue("$id", pending.TableId);
                    if (table.ExecuteScalar() is null)
                    {
                        throw new GatewayException(409, "table_not_found", "Cette table n'existe plus sur le plan : refusez la demande.");
                    }
                }

                var current = ActiveOrderAt(connection, pending.TableId) is { } orderId ? orders.Get(orderId) : null;
                request = new SaveOrderRequest(id, current?.Id, current?.Version, OrderModes.DineIn, current?.TableId ?? pending.TableId, current?.Covers,
                    current?.CustomerName ?? pending.CustomerName, Merge(current, pending), Send: true);
            }

            try
            {
                var result = orders.SaveOrder(session, actor, request, within: (connection, tx, orderId, now) =>
                {
                    using var mark = GatewayStore.Command(connection, tx, """
                        UPDATE qr_requests SET status = 'accepted', version = version + 1, order_id = $order,
                            order_number = (SELECT number FROM shared_orders WHERE id = $order), decided_at = $now,
                            decided_by_id = $by, decided_by_name = $name, decided_via = $via
                        WHERE id = $id AND status = 'pending';
                        """);
                    mark.Parameters.AddWithValue("$order", orderId);
                    mark.Parameters.AddWithValue("$now", now);
                    mark.Parameters.AddWithValue("$by", (object?)actor?.Id ?? DBNull.Value);
                    mark.Parameters.AddWithValue("$name", (object?)actor?.Name ?? TerminalName);
                    mark.Parameters.AddWithValue("$via", actor is null ? "auto" : "staff");
                    mark.Parameters.AddWithValue("$id", id);
                    if (mark.ExecuteNonQuery() != 1)
                    {
                        throw AlreadyDecided(Find(connection, tx, id)!); // decided meanwhile: nothing of this operation commits
                    }
                });
                if (result.Replayed)
                {
                    // Another device accepted it at the same moment: its operation (this id) is replayed, not applied again.
                    throw AlreadyDecided(Get(id));
                }

                LogAccepted(logger, id, result.Order.Number, actor is null ? "auto" : "staff");
                OrderSaved?.Invoke(result);
                Decided();
                return (new QrDecisionResult(Get(id), result.Order), result);
            }
            catch (GatewayException ex) when (ex.Code == "version_conflict" && attempt < 2)
            {
                // The table's order changed between reading it and saving: merge again with its new state.
            }
        }
    }

    /// <summary>Refuses a pending request with a reason (shown to the customer). Staff only (D3).</summary>
    public QrRequestInfo Reject(OperatorRef actor, string id, string? reason)
    {
        ArgumentNullException.ThrowIfNull(actor);
        RequireId(id);
        var why = reason?.Trim();
        if (string.IsNullOrEmpty(why) || why.Length > QrRejectReasons.MaxLength || why.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_reason", $"Indiquez un motif ({QrRejectReasons.MaxLength} caractères maximum).");
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var pending = Find(connection, tx, id) ?? throw NotFound();
            RequirePending(pending);
            using var mark = GatewayStore.Command(connection, tx, """
                UPDATE qr_requests SET status = 'rejected', version = version + 1, reason = $reason, decided_at = $now,
                    decided_by_id = $by, decided_by_name = $name, decided_via = $via
                WHERE id = $id AND status = 'pending';
                """);
            mark.Parameters.AddWithValue("$reason", why);
            mark.Parameters.AddWithValue("$now", store.Now());
            mark.Parameters.AddWithValue("$by", actor.Id);
            mark.Parameters.AddWithValue("$name", actor.Name);
            mark.Parameters.AddWithValue("$via", actor.Id == AutoActor.Id ? "auto" : "staff");
            mark.Parameters.AddWithValue("$id", id);
            mark.ExecuteNonQuery();
            tx.Commit();
        }

        LogRejected(logger, id);
        Decided();
        return Get(id);
    }

    /// <summary>
    /// Follows the preparation of accepted requests (their round's tickets): preparing, ready, served, or cancelled with the
    /// order. Returns true when a status changed (then reported).
    /// </summary>
    public bool RefreshProgress()
    {
        var changes = new List<(string Id, string Status)>();
        using (var connection = store.Database.OpenConnection())
        using (var query = GatewayStore.Command(connection, null, """
            SELECT r.id, r.status, o.cancelled_at IS NOT NULL, (o.paid_at IS NOT NULL OR o.discarded_at IS NOT NULL),
                   (SELECT group_concat(t.status) FROM prep_tickets t WHERE t.operation_id = r.id AND t.kind = 'order')
            FROM qr_requests r LEFT JOIN shared_orders o ON o.id = r.order_id
            WHERE r.status IN ('accepted', 'preparing', 'ready');
            """))
        using (var r = query.ExecuteReader())
        {
            while (r.Read())
            {
                var tickets = r.IsDBNull(4) ? [] : r.GetString(4).Split(',');
                var next = Progress(r.GetInt64(2) == 1, r.GetInt64(3) == 1, tickets);
                if (next != r.GetString(1))
                {
                    changes.Add((r.GetString(0), next));
                }
            }
        }

        if (changes.Count == 0)
        {
            return false;
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            foreach (var (id, status) in changes)
            {
                using var update = GatewayStore.Command(connection, tx, "UPDATE qr_requests SET status = $status, version = version + 1 WHERE id = $id AND status <> $status;");
                update.Parameters.AddWithValue("$status", status);
                update.Parameters.AddWithValue("$id", id);
                update.ExecuteNonQuery();
            }

            tx.Commit();
        }

        Changed?.Invoke(PendingCount());
        return true;
    }

    internal static string Progress(bool cancelled, bool closed, IReadOnlyCollection<string> tickets)
    {
        if (cancelled)
        {
            return QrRequestStatuses.Cancelled;
        }

        var live = tickets.Where(t => t != "cancelled").ToList();
        if (tickets.Count > 0 && live.Count == 0)
        {
            return QrRequestStatuses.Cancelled;
        }

        if (live.Count > 0 && live.All(t => t == "served") || closed)
        {
            return QrRequestStatuses.Served;
        }

        if (live.Count > 0 && live.All(t => t is "ready" or "served"))
        {
            return QrRequestStatuses.Ready;
        }

        return live.Any(t => t is "preparing" or "ready" or "served") ? QrRequestStatuses.Preparing : QrRequestStatuses.Accepted;
    }

    /// <summary>What the cloud does not know yet, and the occupancy of every table (null: free).</summary>
    public QrReport Report()
    {
        using var connection = store.Database.OpenConnection();
        var updates = new List<QrStatusUpdate>();
        using (var query = GatewayStore.Command(connection, null, $"""
            SELECT id, status, version, reason, order_id, order_number FROM qr_requests WHERE reported_version < version ORDER BY version LIMIT {QrProtocol.MaxUpdates};
            """))
        using (var r = query.ExecuteReader())
        {
            while (r.Read())
            {
                var status = r.GetString(1) == QrRequestStatuses.Pending ? QrProtocol.Received : r.GetString(1);
                updates.Add(new QrStatusUpdate(r.GetString(0), status, r.GetInt64(2), r.IsDBNull(3) ? null : r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4),
                    r.IsDBNull(5) ? null : r.GetInt32(5)));
            }
        }

        var tables = new List<QrTableState>();
        using (var query = GatewayStore.Command(connection, null, $"""
            SELECT t.id, (SELECT o.id FROM shared_orders o WHERE o.table_id = t.id AND o.cancelled_at IS NULL AND o.paid_at IS NULL
                                                         AND o.merged_at IS NULL AND o.discarded_at IS NULL LIMIT 1)
            FROM floor_tables t WHERE t.archived = 0 ORDER BY t.number LIMIT {QrProtocol.MaxTables};
            """))
        using (var r = query.ExecuteReader())
        {
            while (r.Read())
            {
                tables.Add(new QrTableState(r.GetString(0), r.IsDBNull(1) ? null : r.GetString(1)));
            }
        }

        return new QrReport(updates, tables);
    }

    public void MarkReported(IEnumerable<QrStatusUpdate> updates)
    {
        ArgumentNullException.ThrowIfNull(updates);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            foreach (var u in updates)
            {
                using var mark = GatewayStore.Command(connection, tx, "UPDATE qr_requests SET reported_version = MAX(reported_version, $v) WHERE id = $id;");
                mark.Parameters.AddWithValue("$v", u.Version);
                mark.Parameters.AddWithValue("$id", u.SubmissionId);
                mark.ExecuteNonQuery();
            }

            tx.Commit();
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private void Decided()
    {
        ReportNeeded?.Invoke();
        Changed?.Invoke(PendingCount());
    }

    /// <summary>The reserved terminal row (orders and tickets reference terminals).</summary>
    private void EnsureTerminal()
    {
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var insert = GatewayStore.Command(connection, null, """
                INSERT INTO terminals (id, branch_id, name, public_key, status, enrolled_at, kind)
                SELECT $id, branch_id, $name, X'', 'active', $now, 'waiter' FROM gateway_identity
                WHERE NOT EXISTS (SELECT 1 FROM terminals WHERE id = $id);
                """);
            insert.Parameters.AddWithValue("$id", TerminalId);
            insert.Parameters.AddWithValue("$name", TerminalName);
            insert.Parameters.AddWithValue("$now", store.Now());
            insert.ExecuteNonQuery();
        }
    }

    private static string? ActiveOrderAt(SqliteConnection connection, string tableId)
    {
        using var busy = GatewayStore.Command(connection, null, """
            SELECT id FROM shared_orders WHERE table_id = $table AND cancelled_at IS NULL AND paid_at IS NULL AND merged_at IS NULL AND discarded_at IS NULL;
            """);
        busy.Parameters.AddWithValue("$table", tableId);
        return busy.ExecuteScalar() as string;
    }

    /// <summary>The order's lines at their quantities, plus the request's: same product = more units (notes joined).</summary>
    internal static List<OrderLineQuantity> Merge(SharedOrder? current, QrRequestInfo request)
    {
        var lines = (current?.Lines ?? []).Where(l => l.Quantity > 0)
            .Select(l => new OrderLineQuantity(l.ProductId, l.Quantity, l.Note)).ToList();
        foreach (var add in request.Lines)
        {
            var i = lines.FindIndex(l => l.ProductId == add.ProductId);
            if (i < 0)
            {
                lines.Add(new OrderLineQuantity(add.ProductId, add.Quantity, add.Note));
                continue;
            }

            var quantity = lines[i].Quantity + add.Quantity;
            if (quantity > GatewayProtocol.MaxQuantity)
            {
                throw new GatewayException(409, "invalid_lines", $"« {add.Name} » : quantité maximale atteinte sur cette commande.");
            }

            lines[i] = new OrderLineQuantity(add.ProductId, quantity, JoinNotes(lines[i].Note, add.Note));
        }

        return lines;
    }

    private static string? JoinNotes(string? a, string? b)
    {
        if (string.IsNullOrEmpty(a) || a == b)
        {
            return string.IsNullOrEmpty(b) ? a : b;
        }

        if (string.IsNullOrEmpty(b))
        {
            return a;
        }

        var joined = $"{a} · {b}";
        return joined.Length <= GatewayProtocol.MaxNoteLength ? joined : joined[..GatewayProtocol.MaxNoteLength].TrimEnd();
    }

    private static void RequireAvailable(SqliteConnection connection, QrRequestInfo request)
    {
        foreach (var line in request.Lines)
        {
            using var product = GatewayStore.Command(connection, null, "SELECT is_active, unavailable, qr_enabled, price_minor FROM products WHERE id = $id;");
            product.Parameters.AddWithValue("$id", line.ProductId);
            using var r = product.ExecuteReader();
            if (!r.Read() || r.GetInt64(0) != 1 || r.GetInt64(1) != 0 || r.GetInt64(2) != 1)
            {
                throw new GatewayException(409, "product_unavailable",
                    $"« {line.Name} » n'est plus disponible à la commande QR : refusez la demande (Produit indisponible).");
            }

            // Phase 2.4G: the customer confirmed this price; a different branch price is never applied silently.
            if (r.GetInt64(3) != line.UnitPriceMinor)
            {
                throw new GatewayException(409, "price_changed",
                    $"« {line.Name} » : le prix a changé depuis la commande du client. Refusez la demande (Prix modifié) : il commandera au nouveau prix.");
            }
        }
    }

    private static void RequirePending(QrRequestInfo request)
    {
        if (request.Status != QrRequestStatuses.Pending)
        {
            throw AlreadyDecided(request);
        }
    }

    private static GatewayException AlreadyDecided(QrRequestInfo request) => new(409, "qr_already_decided",
        request.Status == QrRequestStatuses.Rejected
            ? $"Demande déjà refusée{(request.DecidedByName is { } n ? $" par {n}" : "")}."
            : $"Demande déjà acceptée{(request.DecidedByName is { } m ? $" par {m}" : "")}{(request.OrderNumber is { } o ? $" (commande n°{o})" : "")}.");

    private static QrRequestInfo? Find(SqliteConnection connection, SqliteTransaction? tx, string id) =>
        Query(connection, tx, "WHERE r.id = $id", q => q.Parameters.AddWithValue("$id", id)).SingleOrDefault();

    private static List<QrRequestInfo> Query(SqliteConnection connection, SqliteTransaction? tx, string where, Action<SqliteCommand> bind)
    {
        using var query = GatewayStore.Command(connection, tx, $"""
            SELECT r.id, r.status, r.table_id, COALESCE(t.number, r.table_number), s.name, r.customer_name, r.lines_json, r.total_minor, r.currency,
                   r.submitted_at, r.received_at, r.reason, r.order_id, r.order_number, r.decided_at, r.decided_by_name, r.decided_via, r.version
            FROM qr_requests r LEFT JOIN floor_tables t ON t.id = r.table_id LEFT JOIN floor_spaces s ON s.id = t.space_id
            {where};
            """);
        bind(query);
        var list = new List<QrRequestInfo>();
        using var r = query.ExecuteReader();
        while (r.Read())
        {
            var lines = JsonSerializer.Deserialize<List<QrRequestLine>>(r.GetString(6), GatewayProtocol.Json) ?? [];
            list.Add(new QrRequestInfo(r.GetString(0), r.GetString(1), r.GetString(2), r.IsDBNull(3) ? null : r.GetInt32(3), r.IsDBNull(4) ? null : r.GetString(4),
                r.IsDBNull(5) ? null : r.GetString(5), lines, lines.Sum(l => l.Quantity), r.GetInt64(7), r.GetString(8), r.GetString(9), r.GetString(10),
                r.IsDBNull(11) ? null : r.GetString(11), r.IsDBNull(12) ? null : r.GetString(12), r.IsDBNull(13) ? null : r.GetInt32(13),
                r.IsDBNull(14) ? null : r.GetString(14), r.IsDBNull(15) ? null : r.GetString(15), r.IsDBNull(16) ? null : r.GetString(16), r.GetInt64(17)));
        }

        return list;
    }

    private static bool Valid(QrSubmission? s) =>
        s is not null && SyncProtocol.IsId(s.Id) && s.Seq >= 1 && !string.IsNullOrEmpty(s.TableId) && s.TableId.Length <= 64
        && s.Lines is { Count: > 0 and <= QrProtocol.MaxLines } && s.CustomerName is null or { Length: <= QrProtocol.MaxCustomerNameLength }
        && s.Lines.All(l => l is not null && GatewayProtocol.IsId(l.ProductId) && l.Quantity is >= 1 and <= QrProtocol.MaxQuantity && l.UnitPriceMinor >= 0
            && l.Name is { Length: > 0 and <= 120 } && l.Note is null or { Length: <= QrProtocol.MaxNoteLength })
        && s.Lines.Select(l => l.ProductId).Distinct(StringComparer.Ordinal).Count() == s.Lines.Count
        && s.TotalMinor >= 0 && s.Currency is { Length: 3 };

    private static void RequireId(string? id)
    {
        if (!GatewayProtocol.IsId(id))
        {
            throw NotFound();
        }
    }

    private static GatewayException NotFound() => new(404, "qr_request_not_found", "Demande introuvable.");

    [LoggerMessage(Level = LogLevel.Information, Message = "QR requests received {Count}")]
    private static partial void LogReceived(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "QR request {RequestId} accepted into order {OrderNumber} ({Via})")]
    private static partial void LogAccepted(ILogger logger, string requestId, int orderNumber, string via);

    [LoggerMessage(Level = LogLevel.Information, Message = "QR request {RequestId} rejected")]
    private static partial void LogRejected(ILogger logger, string requestId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "QR submission {RequestId} ignored: invalid")]
    private static partial void LogInvalid(ILogger logger, string requestId);
}
