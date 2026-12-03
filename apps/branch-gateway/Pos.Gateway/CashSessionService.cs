using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4B (doc 23): cash sessions of the branch's terminals, held by the gateway (authoritative across tills, works on
/// the LAN without the cloud). Same guarantees as orders: one writer (the store's write lock + BEGIN IMMEDIATE), idempotent
/// operation ids, expected version, and the cloud outbox event in the same transaction. At most one open session per
/// terminal (also a unique index); movements and counts are immutable and a closed session is final (SQLite triggers).
/// The expected cash is always computed here from the recorded payments, refunds and movements — never sent by a till —
/// and is only shown to operators allowed to see it (blind count) until they record a count.
/// </summary>
public sealed partial class CashSessionService(GatewayStore store, ILogger<CashSessionService> logger)
{
    public const int MaxMovementsPerSession = 500;
    public const int MaxCountsPerSession = 50;
    public const int MaxNoteLength = 80;
    public const int HistoryLimit = 200;

    private Lock Writer => store.WriteLock;

    /// <summary>Wakes the cloud sync loop after a commit.</summary>
    public Action? OutboxAppended { get; set; }

    /// <summary>Who acts and what they may do (decided by the API from the signed-in operator).</summary>
    /// <param name="Actor">Null when the branch has no staff: the terminal is the author.</param>
    /// <param name="MayManage">May see the expected cash and withdraw or close without approval (<c>reports</c>, or no staff).</param>
    public sealed record Caller(TerminalSession Terminal, OperatorRef? Actor, bool MayManage);

    private sealed record Row(string Id, int Number, string TerminalId, string Status, long Version, long FloatMinor, string? OpenNote, string OpenedAt,
        string? OpenedById, string? OpenedByName, string? ClosedAt, string? ClosedById, string? ClosedByName, long? ExpectedMinor, long? CountedMinor,
        string? DiffReason, string? ApprovedById, string? ApprovedByName, string? ReportJson);

    private sealed record CountRow(string Id, int Seq, string Mode, IReadOnlyDictionary<string, int>? Counts, long CountedMinor, long ExpectedMinor,
        string? OperatorId, string? OperatorName, string TerminalId, string At);

    public static string Code(int number) => $"Z-{number.ToString("0000", CultureInfo.InvariantCulture)}";

    // ---------- reads

    public CashSession? Current(Caller caller)
    {
        ArgumentNullException.ThrowIfNull(caller);
        using var connection = store.Database.OpenConnection();
        var id = OpenSessionId(connection, null, caller.Terminal.TerminalId);
        return id is null ? null : View(connection, null, Load(connection, null, id)!, caller.MayManage);
    }

    public CashSession Get(Caller caller, string sessionId)
    {
        ArgumentNullException.ThrowIfNull(caller);
        RequireSessionId(sessionId);
        using var connection = store.Database.OpenConnection();
        var row = Load(connection, null, sessionId) ?? throw NotFound();
        return View(connection, null, row, caller.MayManage);
    }

    /// <summary>The branch's sessions, most recent first (every terminal: the design's history filters by terminal).</summary>
    public CashSessionList List(Caller caller)
    {
        ArgumentNullException.ThrowIfNull(caller);
        using var connection = store.Database.OpenConnection();
        var ids = new List<string>();
        using (var query = GatewayStore.Command(connection, null, "SELECT id FROM cash_sessions ORDER BY opened_at DESC, number DESC LIMIT $limit;"))
        {
            query.Parameters.AddWithValue("$limit", HistoryLimit);
            using var reader = query.ExecuteReader();
            while (reader.Read())
            {
                ids.Add(reader.GetString(0));
            }
        }

        return new CashSessionList([.. ids.Select(id => View(connection, null, Load(connection, null, id)!, caller.MayManage))]);
    }

    /// <summary>The open session of a terminal, if any (used by payments and refunds, inside their transaction).</summary>
    internal static string? OpenSessionId(SqliteConnection connection, SqliteTransaction? tx, string terminalId)
    {
        using var query = GatewayStore.Command(connection, tx, "SELECT id FROM cash_sessions WHERE terminal_id = $t AND status = 'open';");
        query.Parameters.AddWithValue("$t", terminalId);
        return query.ExecuteScalar() as string;
    }

    /// <summary>Cash expected in a session's drawer now: float + cash payments − cash refunds + deposits − withdrawals.</summary>
    internal static long ExpectedCash(SqliteConnection connection, SqliteTransaction? tx, string sessionId)
    {
        var row = Load(connection, tx, sessionId) ?? throw NotFound();
        return Expected(row, Compute(connection, tx, row));
    }

    private static long Expected(Row row, CashReport r) => row.FloatMinor + r.CashSalesMinor - r.CashRefundsMinor + r.InsMinor - r.OutsMinor;

    // ---------- operations

    public CashOperationResult Open(Caller caller, OpenCashSessionRequest request)
    {
        ArgumentNullException.ThrowIfNull(caller);
        ArgumentNullException.ThrowIfNull(request);
        if (request.FloatMinor is < 0 or > GatewayProtocol.MaxAmountMinor)
        {
            throw new GatewayException(400, "invalid_amount", "Fond de caisse invalide.");
        }

        var note = OptionalText(request.Note, MaxNoteLength, "Note d'ouverture invalide");
        return Execute(caller, SyncEventTypes.CashSessionOpened, null, request.OperationId, request, (connection, tx, now) =>
        {
            if (OpenSessionId(connection, tx, caller.Terminal.TerminalId) is { } open)
            {
                throw new GatewayException(409, "cash_session_open",
                    $"Une session est déjà ouverte sur ce terminal ({Code(Load(connection, tx, open)!.Number)}).");
            }

            var id = Guid.NewGuid().ToString("D");
            var number = Convert.ToInt32(GatewayStore.Scalar(connection, tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM cash_sessions;"), CultureInfo.InvariantCulture);
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO cash_sessions (id, number, terminal_id, status, version, float_minor, open_note, opened_at, opened_by_id, opened_by_name)
                VALUES ($id, $number, $terminal, 'open', 1, $float, $note, $now, $opId, $opName);
                """);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$number", number);
            insert.Parameters.AddWithValue("$terminal", caller.Terminal.TerminalId);
            insert.Parameters.AddWithValue("$float", request.FloatMinor);
            insert.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
            insert.Parameters.AddWithValue("$now", now);
            insert.Parameters.AddWithValue("$opId", (object?)caller.Actor?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)caller.Actor?.Name ?? DBNull.Value);
            insert.ExecuteNonQuery();
            return id;
        });
    }

    /// <summary>
    /// A deposit or withdrawal (reason mandatory; « Autre » needs a note). A withdrawal can never exceed the cash expected in
    /// the drawer, and needs <c>reports</c> or a manager approval (<paramref name="approve"/> consumes it under the lock).
    /// </summary>
    public CashOperationResult Movement(Caller caller, string sessionId, CashMovementRequest request, Func<OperatorRef> approve)
    {
        ArgumentNullException.ThrowIfNull(caller);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(approve);
        RequireSessionId(sessionId);
        if (!CashMovementKinds.IsKnown(request.Kind))
        {
            throw new GatewayException(400, "invalid_kind", "Mouvement invalide (entrée ou sortie).");
        }

        if (request.AmountMinor is < 1 or > GatewayProtocol.MaxAmountMinor)
        {
            throw new GatewayException(400, "invalid_amount", "Saisissez un montant");
        }

        var reason = RequiredText(request.Reason, GatewayProtocol.MaxCancelReasonLength, "Choisissez un motif");
        var note = OptionalText(request.Note, MaxNoteLength, "Précision invalide");
        if (reason == "Autre" && note is null)
        {
            throw new GatewayException(400, "note_required", "Précisez le motif");
        }

        return Execute(caller, SyncEventTypes.CashMovement, sessionId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var row = RequireOwnOpen(connection, tx, caller, sessionId, request.ExpectedVersion);
            var seq = 1 + Count(connection, tx, "SELECT COUNT(*) FROM cash_movements WHERE session_id = $s;", sessionId);
            if (seq > MaxMovementsPerSession)
            {
                throw new GatewayException(409, "too_many_movements", $"Nombre maximal de mouvements atteint ({MaxMovementsPerSession}).");
            }

            OperatorRef? approver = null;
            if (request.Kind == CashMovementKinds.Out)
            {
                var expected = Expected(row, Compute(connection, tx, row));
                if (request.AmountMinor > expected)
                {
                    throw new GatewayException(409, "cash_insufficient", caller.MayManage
                        ? $"Sortie impossible · seulement {Money.FormatTnd(Math.Max(0, expected))} DT d’espèces attendus"
                        : "Sortie impossible · montant supérieur aux espèces du tiroir");
                }

                approver = request.ApprovalToken is not null || !caller.MayManage ? approve() : null;
            }

            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO cash_movements (id, session_id, seq, kind, amount_minor, reason, note, operator_id, operator_name, approved_by_id, approved_by_name,
                    terminal_id, operation_id, created_at)
                VALUES ($id, $s, $seq, $kind, $amount, $reason, $note, $opId, $opName, $apId, $apName, $terminal, $operation, $now);
                """);
            insert.Parameters.AddWithValue("$id", Guid.NewGuid().ToString("D"));
            insert.Parameters.AddWithValue("$s", sessionId);
            insert.Parameters.AddWithValue("$seq", seq);
            insert.Parameters.AddWithValue("$kind", request.Kind);
            insert.Parameters.AddWithValue("$amount", request.AmountMinor);
            insert.Parameters.AddWithValue("$reason", reason);
            insert.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opId", (object?)caller.Actor?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)caller.Actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$terminal", caller.Terminal.TerminalId);
            insert.Parameters.AddWithValue("$operation", request.OperationId);
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
            Bump(connection, tx, sessionId);
            return sessionId;
        });
    }

    /// <summary>Records a blind count; the result reveals the expected cash and the discrepancy of THIS count only.</summary>
    public CashOperationResult Count(Caller caller, string sessionId, CashCountRequest request)
    {
        ArgumentNullException.ThrowIfNull(caller);
        ArgumentNullException.ThrowIfNull(request);
        RequireSessionId(sessionId);
        var (counted, counts) = CountedTotal(request);
        return Execute(caller, SyncEventTypes.CashCount, sessionId, request.OperationId, request, (connection, tx, now) =>
        {
            var row = RequireOwnOpen(connection, tx, caller, sessionId, request.ExpectedVersion);
            var seq = 1 + Count(connection, tx, "SELECT COUNT(*) FROM cash_counts WHERE session_id = $s;", sessionId);
            if (seq > MaxCountsPerSession)
            {
                throw new GatewayException(409, "too_many_counts", $"Nombre maximal de comptages atteint ({MaxCountsPerSession}).");
            }

            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO cash_counts (id, session_id, seq, mode, counts_json, counted_minor, expected_minor, operator_id, operator_name, terminal_id, operation_id, created_at)
                VALUES ($id, $s, $seq, $mode, $counts, $counted, $expected, $opId, $opName, $terminal, $operation, $now);
                """);
            insert.Parameters.AddWithValue("$id", Guid.NewGuid().ToString("D"));
            insert.Parameters.AddWithValue("$s", sessionId);
            insert.Parameters.AddWithValue("$seq", seq);
            insert.Parameters.AddWithValue("$mode", request.Mode);
            insert.Parameters.AddWithValue("$counts", counts is null ? DBNull.Value : JsonSerializer.Serialize(counts, GatewayProtocol.Json));
            insert.Parameters.AddWithValue("$counted", counted);
            insert.Parameters.AddWithValue("$expected", Expected(row, Compute(connection, tx, row)));
            insert.Parameters.AddWithValue("$opId", (object?)caller.Actor?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)caller.Actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$terminal", caller.Terminal.TerminalId);
            insert.Parameters.AddWithValue("$operation", request.OperationId);
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
            Bump(connection, tx, sessionId);
            return sessionId;
        });
    }

    /// <summary>
    /// Closes the session with its last count (still matching the expected cash: anything recorded since then requires a
    /// recount). A discrepancy needs a reason; an operator without <c>reports</c> needs a manager approval (the design's
    /// « La clôture doit être validée par le code PIN d’un responsable »). The report is computed and frozen here.
    /// </summary>
    public CashOperationResult Close(Caller caller, string sessionId, CloseCashSessionRequest request, Func<OperatorRef> approve)
    {
        ArgumentNullException.ThrowIfNull(caller);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(approve);
        RequireSessionId(sessionId);
        var reason = OptionalText(request.Reason, GatewayProtocol.MaxCancelReasonLength, "Motif d'écart invalide");
        return Execute(caller, SyncEventTypes.CashSessionClosed, sessionId, request.OperationId, request with { ApprovalToken = null }, (connection, tx, now) =>
        {
            var row = RequireOwnOpen(connection, tx, caller, sessionId, request.ExpectedVersion);
            var last = LoadCounts(connection, tx, sessionId).LastOrDefault()
                ?? throw new GatewayException(409, "count_required", "Comptez le tiroir avant de clôturer.");
            var report = Compute(connection, tx, row);
            var expected = Expected(row, report);
            if (last.ExpectedMinor != expected)
            {
                throw new GatewayException(409, "count_stale", "Des espèces ont été enregistrées depuis le comptage : recomptez le tiroir.");
            }

            var diff = last.CountedMinor - expected;
            if (diff != 0 && reason is null)
            {
                throw new GatewayException(400, "reason_required", "Indiquez le motif de l’écart");
            }

            var approver = request.ApprovalToken is not null || !caller.MayManage ? approve() : null;
            using var update = GatewayStore.Command(connection, tx, """
                UPDATE cash_sessions SET status = 'closed', version = version + 1, closed_at = $now, closed_by_id = $opId, closed_by_name = $opName,
                    expected_minor = $expected, counted_minor = $counted, diff_reason = $reason, approved_by_id = $apId, approved_by_name = $apName,
                    report_json = $report
                WHERE id = $id AND status = 'open';
                """);
            update.Parameters.AddWithValue("$now", now);
            update.Parameters.AddWithValue("$opId", (object?)caller.Actor?.Id ?? DBNull.Value);
            update.Parameters.AddWithValue("$opName", (object?)caller.Actor?.Name ?? DBNull.Value);
            update.Parameters.AddWithValue("$expected", expected);
            update.Parameters.AddWithValue("$counted", last.CountedMinor);
            update.Parameters.AddWithValue("$reason", diff == 0 ? DBNull.Value : (object)reason!);
            update.Parameters.AddWithValue("$apId", (object?)approver?.Id ?? DBNull.Value);
            update.Parameters.AddWithValue("$apName", (object?)approver?.Name ?? DBNull.Value);
            update.Parameters.AddWithValue("$report", JsonSerializer.Serialize(report, GatewayProtocol.Json));
            update.Parameters.AddWithValue("$id", sessionId);
            update.ExecuteNonQuery();
            return sessionId;
        });
    }

    // ---------- pipeline

    private CashOperationResult Execute(Caller caller, string type, string? sessionId, string operationId, object request,
        Func<SqliteConnection, SqliteTransaction, string, string> apply)
    {
        if (!GatewayProtocol.IsId(operationId))
        {
            throw new GatewayException(400, "invalid_operation_id", "Identifiant d'opération invalide.");
        }

        var requestHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{type}\n{sessionId}\n{JsonSerializer.Serialize(request, request.GetType(), GatewayProtocol.Json)}")));
        CashOperationResult result;
        lock (Writer)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction(); // BEGIN IMMEDIATE: single writer
            using (var find = GatewayStore.Command(connection, tx, "SELECT terminal_id, status, request_hash, response_json FROM operations WHERE operation_id = $op;"))
            {
                find.Parameters.AddWithValue("$op", operationId);
                using var reader = find.ExecuteReader();
                if (reader.Read())
                {
                    var hash = reader.IsDBNull(2) ? null : reader.GetString(2);
                    if (reader.GetString(0) != caller.Terminal.TerminalId || reader.GetString(1) != OperationStatus.Applied
                        || hash is not null && hash != requestHash || reader.IsDBNull(3))
                    {
                        throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                    }

                    LogReplayed(logger, operationId, type);
                    return JsonSerializer.Deserialize<CashOperationResult>(reader.GetString(3), GatewayProtocol.Json)! with { Replayed = true };
                }
            }

            GatewayStore.RequireNormal(connection, tx);
            var now = store.Now();
            long position;
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO operations (operation_id, terminal_id, type, status, request_hash, at, operator_id)
                VALUES ($op, $terminal, $type, 'applied', $hash, $now, $operator) RETURNING position;
                """))
            {
                insert.Parameters.AddWithValue("$op", operationId);
                insert.Parameters.AddWithValue("$terminal", caller.Terminal.TerminalId);
                insert.Parameters.AddWithValue("$type", type);
                insert.Parameters.AddWithValue("$hash", requestHash);
                insert.Parameters.AddWithValue("$now", now);
                insert.Parameters.AddWithValue("$operator", (object?)caller.Actor?.Id ?? DBNull.Value);
                position = Convert.ToInt64(insert.ExecuteScalar(), CultureInfo.InvariantCulture);
            }

            var id = apply(connection, tx, now);
            var row = Load(connection, tx, id)!;
            result = new CashOperationResult(operationId, false, View(connection, tx, row, caller.MayManage));
            using (var update = GatewayStore.Command(connection, tx, "UPDATE operations SET result_version = $v, response_json = $json WHERE position = $p;"))
            {
                update.Parameters.AddWithValue("$v", row.Version);
                update.Parameters.AddWithValue("$json", JsonSerializer.Serialize(result, GatewayProtocol.Json));
                update.Parameters.AddWithValue("$p", position);
                update.ExecuteNonQuery();
            }

            // Same transaction: the change and its cloud event commit (or roll back) together.
            var sequence = GatewayStore.AppendOutbox(connection, tx, operationId, type, position, caller.Terminal.TerminalId, null, null, null, now,
                caller.Actor?.ToSync(), ToSync(connection, tx, row));
            tx.Commit();
            LogApplied(logger, type, operationId, caller.Terminal.TerminalId, row.Number, row.Version, sequence);
        }

        OutboxAppended?.Invoke();
        return result;
    }

    // ---------- model

    private static Row RequireOwnOpen(SqliteConnection connection, SqliteTransaction tx, Caller caller, string sessionId, long expectedVersion)
    {
        var row = Load(connection, tx, sessionId) ?? throw NotFound();
        if (row.TerminalId != caller.Terminal.TerminalId)
        {
            throw new GatewayException(409, "cash_session_other_terminal", "Cette session appartient à un autre terminal : elle se gère depuis celui-ci.");
        }

        if (row.Status != CashSessionStatus.Open)
        {
            throw new GatewayException(409, "cash_session_closed", $"La session {Code(row.Number)} est clôturée.");
        }

        if (row.Version != expectedVersion)
        {
            throw new GatewayException(409, "version_conflict", "La session a changé entre-temps : vérifiez puis recommencez.");
        }

        return row;
    }

    private static void Bump(SqliteConnection connection, SqliteTransaction tx, string sessionId)
    {
        using var update = GatewayStore.Command(connection, tx, "UPDATE cash_sessions SET version = version + 1 WHERE id = $id;");
        update.Parameters.AddWithValue("$id", sessionId);
        update.ExecuteNonQuery();
    }

    private static Row? Load(SqliteConnection connection, SqliteTransaction? tx, string sessionId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT id, number, terminal_id, status, version, float_minor, open_note, opened_at, opened_by_id, opened_by_name, closed_at, closed_by_id,
                   closed_by_name, expected_minor, counted_minor, diff_reason, approved_by_id, approved_by_name, report_json
            FROM cash_sessions WHERE id = $id;
            """);
        query.Parameters.AddWithValue("$id", sessionId);
        using var r = query.ExecuteReader();
        if (!r.Read())
        {
            return null;
        }

        string? T(int i) => r.IsDBNull(i) ? null : r.GetString(i);
        long? L(int i) => r.IsDBNull(i) ? null : r.GetInt64(i);
        return new Row(r.GetString(0), r.GetInt32(1), r.GetString(2), r.GetString(3), r.GetInt64(4), r.GetInt64(5), T(6), r.GetString(7), T(8), T(9), T(10),
            T(11), T(12), L(13), L(14), T(15), T(16), T(17), T(18));
    }

    /// <summary>The session's figures: frozen at closing, computed from the recorded operations while open.</summary>
    private static CashReport Compute(SqliteConnection connection, SqliteTransaction? tx, Row row)
    {
        if (row.ReportJson is { } frozen)
        {
            return JsonSerializer.Deserialize<CashReport>(frozen, GatewayProtocol.Json)!;
        }

        long cashSales = 0, cardSales = 0, refunds = 0, cashRefunds = 0, ins = 0, outs = 0;
        int cashN = 0, cardN = 0;
        using (var q = GatewayStore.Command(connection, tx, "SELECT method, COUNT(*), COALESCE(SUM(amount_minor), 0) FROM order_payments WHERE cash_session_id = $s GROUP BY method;"))
        {
            q.Parameters.AddWithValue("$s", row.Id);
            using var r = q.ExecuteReader();
            while (r.Read())
            {
                if (r.GetString(0) == PaymentMethods.Cash)
                {
                    (cashN, cashSales) = (r.GetInt32(1), r.GetInt64(2));
                }
                else
                {
                    (cardN, cardSales) = (r.GetInt32(1), r.GetInt64(2));
                }
            }
        }

        using (var q = GatewayStore.Command(connection, tx, "SELECT method, COALESCE(SUM(amount_minor), 0) FROM order_refunds WHERE cash_session_id = $s GROUP BY method;"))
        {
            q.Parameters.AddWithValue("$s", row.Id);
            using var r = q.ExecuteReader();
            while (r.Read())
            {
                refunds += r.GetInt64(1);
                if (r.GetString(0) == PaymentMethods.Cash)
                {
                    cashRefunds = r.GetInt64(1);
                }
            }
        }

        using (var q = GatewayStore.Command(connection, tx, "SELECT kind, COALESCE(SUM(amount_minor), 0) FROM cash_movements WHERE session_id = $s GROUP BY kind;"))
        {
            q.Parameters.AddWithValue("$s", row.Id);
            using var r = q.ExecuteReader();
            while (r.Read())
            {
                if (r.GetString(0) == CashMovementKinds.In)
                {
                    ins = r.GetInt64(1);
                }
                else
                {
                    outs = r.GetInt64(1);
                }
            }
        }

        // Orders paid in this session: settled here (their last payment) or still partially paid.
        int settled = 0, partialN = 0;
        long discount = 0, partial = 0, partialCash = 0;
        var orderIds = new List<string>();
        using (var q = GatewayStore.Command(connection, tx, "SELECT DISTINCT order_id FROM order_payments WHERE cash_session_id = $s;"))
        {
            q.Parameters.AddWithValue("$s", row.Id);
            using var r = q.ExecuteReader();
            while (r.Read())
            {
                orderIds.Add(r.GetString(0));
            }
        }

        foreach (var orderId in orderIds)
        {
            var order = OrderService.LoadOrder(connection, tx, orderId)!;
            var payments = order.Payments ?? [];
            var mine = PaymentsOfSession(connection, tx, orderId, row.Id);
            if (order.PaidAt is not null)
            {
                if (payments.Count > 0 && mine.Contains(payments[^1].Id))
                {
                    settled++;
                    discount += order.DiscountMinor;
                }
            }
            else if (order.Status != SharedOrderStatus.Cancelled)
            {
                partialN++;
                partial += payments.Where(p => mine.Contains(p.Id)).Sum(p => p.AmountMinor);
                partialCash += payments.Where(p => mine.Contains(p.Id) && p.Method == PaymentMethods.Cash).Sum(p => p.AmountMinor);
            }
        }

        // Cancellations made from this terminal during the session.
        int cancelled = 0;
        long cancelledMinor = 0;
        using (var q = GatewayStore.Command(connection, tx, """
            SELECT DISTINCT order_id FROM operations
            WHERE type = 'cancel_order' AND status = 'applied' AND terminal_id = $t AND order_id IS NOT NULL AND at >= $from AND ($to IS NULL OR at <= $to);
            """))
        {
            q.Parameters.AddWithValue("$t", row.TerminalId);
            q.Parameters.AddWithValue("$from", row.OpenedAt);
            q.Parameters.AddWithValue("$to", (object?)row.ClosedAt ?? DBNull.Value);
            var ids = new List<string>();
            using (var r = q.ExecuteReader())
            {
                while (r.Read())
                {
                    ids.Add(r.GetString(0));
                }
            }

            foreach (var id in ids)
            {
                cancelled++;
                cancelledMinor += OrderService.LoadOrder(connection, tx, id)!.TotalMinor;
            }
        }

        var pending = Convert.ToInt32(GatewayStore.Scalar(connection, tx, "SELECT COUNT(*) FROM shared_orders WHERE paid_at IS NULL AND status <> 'cancelled';"),
            CultureInfo.InvariantCulture);
        return new CashReport(settled, cashSales + cardSales, cashSales, cashN, cardSales, cardN, refunds, cashRefunds, discount, cancelled, cancelledMinor,
            ins, outs, partialN, partial, partialCash, pending);
    }

    private static HashSet<string> PaymentsOfSession(SqliteConnection connection, SqliteTransaction? tx, string orderId, string sessionId)
    {
        using var q = GatewayStore.Command(connection, tx, "SELECT id FROM order_payments WHERE order_id = $o AND cash_session_id = $s;");
        q.Parameters.AddWithValue("$o", orderId);
        q.Parameters.AddWithValue("$s", sessionId);
        using var r = q.ExecuteReader();
        var set = new HashSet<string>(StringComparer.Ordinal);
        while (r.Read())
        {
            set.Add(r.GetString(0));
        }

        return set;
    }

    private static List<CountRow> LoadCounts(SqliteConnection connection, SqliteTransaction? tx, string sessionId)
    {
        using var q = GatewayStore.Command(connection, tx, """
            SELECT id, seq, mode, counts_json, counted_minor, expected_minor, operator_id, operator_name, terminal_id, created_at
            FROM cash_counts WHERE session_id = $s ORDER BY seq;
            """);
        q.Parameters.AddWithValue("$s", sessionId);
        using var r = q.ExecuteReader();
        var list = new List<CountRow>();
        while (r.Read())
        {
            var counts = r.IsDBNull(3) ? null : JsonSerializer.Deserialize<Dictionary<string, int>>(r.GetString(3), GatewayProtocol.Json);
            list.Add(new CountRow(r.GetString(0), r.GetInt32(1), r.GetString(2), counts, r.GetInt64(4), r.GetInt64(5),
                r.IsDBNull(6) ? null : r.GetString(6), r.IsDBNull(7) ? null : r.GetString(7), r.GetString(8), r.GetString(9)));
        }

        return list;
    }

    private sealed record MovementRow(string Id, int Seq, string Kind, long Amount, string Reason, string? Note, string? OpId, string? OpName, string? ApId,
        string? ApName, string TerminalId, string At);

    private static List<MovementRow> LoadMovements(SqliteConnection connection, SqliteTransaction? tx, string sessionId)
    {
        using var q = GatewayStore.Command(connection, tx, """
            SELECT id, seq, kind, amount_minor, reason, note, operator_id, operator_name, approved_by_id, approved_by_name, terminal_id, created_at
            FROM cash_movements WHERE session_id = $s ORDER BY seq;
            """);
        q.Parameters.AddWithValue("$s", sessionId);
        using var r = q.ExecuteReader();
        var list = new List<MovementRow>();
        while (r.Read())
        {
            string? T(int i) => r.IsDBNull(i) ? null : r.GetString(i);
            list.Add(new MovementRow(r.GetString(0), r.GetInt32(1), r.GetString(2), r.GetInt64(3), r.GetString(4), T(5), T(6), T(7), T(8), T(9),
                r.GetString(10), r.GetString(11)));
        }

        return list;
    }

    private static CashSession View(SqliteConnection connection, SqliteTransaction? tx, Row row, bool mayManage)
    {
        var report = Compute(connection, tx, row);
        var counts = LoadCounts(connection, tx, row.Id);
        var movements = LoadMovements(connection, tx, row.Id)
            .Select(m => new CashMovement(m.Id, m.Seq, m.Kind, m.Amount, m.Reason, m.Note, m.OpName, m.ApName, m.At)).ToList();
        var closed = row.Status == CashSessionStatus.Closed;
        var expected = closed ? row.ExpectedMinor!.Value : Expected(row, report);
        var last = counts.LastOrDefault();
        var finalCount = closed ? last : null;
        long? diff = closed ? row.CountedMinor!.Value - expected : null;
        string? terminalName;
        using (var q = GatewayStore.Command(connection, tx, "SELECT name FROM terminals WHERE id = $id;"))
        {
            q.Parameters.AddWithValue("$id", row.TerminalId);
            terminalName = q.ExecuteScalar() as string;
        }

        return new CashSession(
            row.Id, Code(row.Number), row.Number, row.TerminalId, terminalName ?? GatewayStore.UnknownTerminalName, row.Status, row.Version, row.FloatMinor,
            row.OpenNote, row.OpenedAt, row.OpenedByName, row.ClosedAt, row.ClosedByName, movements, report,
            Masked: !mayManage,
            ExpectedMinor: mayManage ? expected : null,
            CountedMinor: row.CountedMinor,
            DiffMinor: mayManage ? diff : null,
            Balanced: closed ? diff == 0 : null,
            CountMode: finalCount?.Mode,
            Counts: finalCount?.Counts,
            DiffReason: row.DiffReason,
            ApprovedByName: row.ApprovedByName,
            Recounts: Math.Max(0, counts.Count - 1),
            // While open, the last count reveals its own comparison to whoever recorded it (the design's « Écart » step).
            LastCount: !closed && last is not null
                ? new CashCount(last.Seq, last.Mode, last.Counts, last.CountedMinor, last.ExpectedMinor, last.CountedMinor - last.ExpectedMinor, last.OperatorName, last.At)
                : null);
    }

    private static SyncCashSession ToSync(SqliteConnection connection, SqliteTransaction tx, Row row)
    {
        static SyncOperator? Op(string? id, string? name) => id is not null && name is not null ? new SyncOperator(id, name) : null;
        var closed = row.Status == CashSessionStatus.Closed;
        var report = closed ? Compute(connection, tx, row) : null;
        return new SyncCashSession(row.Id, row.Number, row.Status, row.Version, row.TerminalId, row.FloatMinor, row.OpenNote, row.OpenedAt,
            Op(row.OpenedById, row.OpenedByName),
            [.. LoadMovements(connection, tx, row.Id).Select(m => new SyncCashMovement(m.Id, m.Seq, m.Kind, m.Amount, m.Reason, m.Note, Op(m.OpId, m.OpName),
                Op(m.ApId, m.ApName), m.TerminalId, m.At))],
            [.. LoadCounts(connection, tx, row.Id).Select(c => new SyncCashCount(c.Id, c.Seq, c.Mode, c.Counts, c.CountedMinor, c.ExpectedMinor,
                Op(c.OperatorId, c.OperatorName), c.TerminalId, c.At))],
            row.ClosedAt, Op(row.ClosedById, row.ClosedByName), row.ExpectedMinor, row.CountedMinor, row.DiffReason, Op(row.ApprovedById, row.ApprovedByName),
            report is null ? null : new SyncCashReport(report.OrdersCount, report.SalesMinor, report.CashSalesMinor, report.CashPayments, report.CardSalesMinor,
                report.CardPayments, report.RefundsMinor, report.CashRefundsMinor, report.DiscountMinor, report.CancelledCount, report.CancelledMinor,
                report.InsMinor, report.OutsMinor, report.PartialOrders, report.PartialMinor, report.PartialCashMinor, report.PendingOrders));
    }

    // ---------- recovery (doc 08): sessions confirmed by the cloud, imported into a restored database

    /// <summary>
    /// Applies a cloud-confirmed session snapshot: the session row (inserted open, so its movements and counts can be added,
    /// then closed when the snapshot is), append-only movements and counts. Returns an error when the local state contradicts it.
    /// </summary>
    internal static string? Import(SqliteConnection connection, SqliteTransaction tx, SyncCashSession cash, string terminalId)
    {
        var local = Load(connection, tx, cash.Id);
        if (local is null)
        {
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO cash_sessions (id, number, terminal_id, status, version, float_minor, open_note, opened_at, opened_by_id, opened_by_name)
                VALUES ($id, $number, $terminal, 'open', $version, $float, $note, $at, $opId, $opName);
                """);
            insert.Parameters.AddWithValue("$id", cash.Id);
            insert.Parameters.AddWithValue("$number", cash.Number);
            insert.Parameters.AddWithValue("$terminal", terminalId);
            insert.Parameters.AddWithValue("$version", cash.Version);
            insert.Parameters.AddWithValue("$float", cash.FloatMinor);
            insert.Parameters.AddWithValue("$note", (object?)cash.OpenNote ?? DBNull.Value);
            insert.Parameters.AddWithValue("$at", cash.OpenedAt);
            insert.Parameters.AddWithValue("$opId", (object?)cash.OpenedBy?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)cash.OpenedBy?.Name ?? DBNull.Value);
            insert.ExecuteNonQuery();
        }
        else if (local.FloatMinor != cash.FloatMinor || local.Number != cash.Number || local.TerminalId != terminalId)
        {
            return $"session {Code(cash.Number)} : différente de la session locale";
        }
        else if (local.Status == CashSessionStatus.Closed)
        {
            return cash.Status == SyncCashStatus.Closed ? null : $"session {Code(cash.Number)} : déjà clôturée localement";
        }

        foreach (var m in cash.Movements)
        {
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT OR IGNORE INTO cash_movements (id, session_id, seq, kind, amount_minor, reason, note, operator_id, operator_name, approved_by_id,
                    approved_by_name, terminal_id, operation_id, created_at)
                VALUES ($id, $s, $seq, $kind, $amount, $reason, $note, $opId, $opName, $apId, $apName, $terminal, $id, $at);
                """);
            insert.Parameters.AddWithValue("$id", m.Id); // the original operation id is not part of the snapshot
            insert.Parameters.AddWithValue("$s", cash.Id);
            insert.Parameters.AddWithValue("$seq", m.Seq);
            insert.Parameters.AddWithValue("$kind", m.Kind);
            insert.Parameters.AddWithValue("$amount", m.AmountMinor);
            insert.Parameters.AddWithValue("$reason", m.Reason);
            insert.Parameters.AddWithValue("$note", (object?)m.Note ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opId", (object?)m.Operator?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)m.Operator?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$apId", (object?)m.ApprovedBy?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$apName", (object?)m.ApprovedBy?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$terminal", m.TerminalId);
            insert.Parameters.AddWithValue("$at", m.At);
            insert.ExecuteNonQuery();
        }

        foreach (var c in cash.Counts)
        {
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT OR IGNORE INTO cash_counts (id, session_id, seq, mode, counts_json, counted_minor, expected_minor, operator_id, operator_name, terminal_id,
                    operation_id, created_at)
                VALUES ($id, $s, $seq, $mode, $counts, $counted, $expected, $opId, $opName, $terminal, $id, $at);
                """);
            insert.Parameters.AddWithValue("$id", c.Id);
            insert.Parameters.AddWithValue("$s", cash.Id);
            insert.Parameters.AddWithValue("$seq", c.Seq);
            insert.Parameters.AddWithValue("$mode", c.Mode);
            insert.Parameters.AddWithValue("$counts", c.Counts is null ? DBNull.Value : JsonSerializer.Serialize(c.Counts, GatewayProtocol.Json));
            insert.Parameters.AddWithValue("$counted", c.CountedMinor);
            insert.Parameters.AddWithValue("$expected", c.ExpectedMinor);
            insert.Parameters.AddWithValue("$opId", (object?)c.Operator?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$opName", (object?)c.Operator?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$terminal", c.TerminalId);
            insert.Parameters.AddWithValue("$at", c.At);
            insert.ExecuteNonQuery();
        }

        if (cash.Status == SyncCashStatus.Closed)
        {
            if (cash is not { ClosedAt: { } closedAt, ExpectedMinor: { } expected, CountedMinor: { } counted, Report: { } r })
            {
                return $"session {Code(cash.Number)} : clôture incomplète";
            }

            var report = new CashReport(r.OrdersCount, r.SalesMinor, r.CashSalesMinor, r.CashPayments, r.CardSalesMinor, r.CardPayments, r.RefundsMinor,
                r.CashRefundsMinor, r.DiscountMinor, r.CancelledCount, r.CancelledMinor, r.InsMinor, r.OutsMinor, r.PartialOrders, r.PartialMinor,
                r.PartialCashMinor, r.PendingOrders);
            using var close = GatewayStore.Command(connection, tx, """
                UPDATE cash_sessions SET status = 'closed', version = $version, closed_at = $at, closed_by_id = $opId, closed_by_name = $opName,
                    expected_minor = $expected, counted_minor = $counted, diff_reason = $reason, approved_by_id = $apId, approved_by_name = $apName, report_json = $report
                WHERE id = $id;
                """);
            close.Parameters.AddWithValue("$version", cash.Version);
            close.Parameters.AddWithValue("$at", closedAt);
            close.Parameters.AddWithValue("$opId", (object?)cash.ClosedBy?.Id ?? DBNull.Value);
            close.Parameters.AddWithValue("$opName", (object?)cash.ClosedBy?.Name ?? DBNull.Value);
            close.Parameters.AddWithValue("$expected", expected);
            close.Parameters.AddWithValue("$counted", counted);
            close.Parameters.AddWithValue("$reason", (object?)cash.DiffReason ?? DBNull.Value);
            close.Parameters.AddWithValue("$apId", (object?)cash.ApprovedBy?.Id ?? DBNull.Value);
            close.Parameters.AddWithValue("$apName", (object?)cash.ApprovedBy?.Name ?? DBNull.Value);
            close.Parameters.AddWithValue("$report", JsonSerializer.Serialize(report, GatewayProtocol.Json));
            close.Parameters.AddWithValue("$id", cash.Id);
            close.ExecuteNonQuery();
        }
        else
        {
            using var version = GatewayStore.Command(connection, tx, "UPDATE cash_sessions SET version = MAX(version, $v) WHERE id = $id;");
            version.Parameters.AddWithValue("$v", cash.Version);
            version.Parameters.AddWithValue("$id", cash.Id);
            version.ExecuteNonQuery();
        }

        return null;
    }

    /// <summary>The stored result of an imported operation: a till retrying the same id gets the session (masked view).</summary>
    internal static void RecordImportedResult(SqliteConnection connection, SqliteTransaction tx, long position, string operationId, string sessionId)
    {
        var row = Load(connection, tx, sessionId)!;
        using var update = GatewayStore.Command(connection, tx, "UPDATE operations SET result_version = $v, response_json = $json WHERE position = $p;");
        update.Parameters.AddWithValue("$v", row.Version);
        update.Parameters.AddWithValue("$json", JsonSerializer.Serialize(new CashOperationResult(operationId, false, View(connection, tx, row, false)), GatewayProtocol.Json));
        update.Parameters.AddWithValue("$p", position);
        update.ExecuteNonQuery();
    }

    // ---------- validation

    /// <summary>The counted total in millimes, computed here from the denominations (never trusted from the till).</summary>
    internal static (long Counted, IReadOnlyDictionary<string, int>? Counts) CountedTotal(CashCountRequest request)
    {
        if (request.Mode == CashCountModes.Manual)
        {
            if (request.Counts is not null || request.CountedMinor is not { } manual || manual < 0 || manual > GatewayProtocol.MaxAmountMinor)
            {
                throw new GatewayException(400, "invalid_count", "Saisissez le total compté");
            }

            return (manual, null);
        }

        if (request.Mode != CashCountModes.Denominations || request.Counts is null || request.Counts.Count > CashDenominations.Values.Count)
        {
            throw new GatewayException(400, "invalid_count", "Comptage invalide.");
        }

        long total = 0;
        var clean = new SortedDictionary<string, int>(StringComparer.Ordinal);
        foreach (var (key, n) in request.Counts)
        {
            if (!CashDenominations.Values.TryGetValue(key, out var value) || n is < 0 or > CashDenominations.MaxPerDenomination)
            {
                throw new GatewayException(400, "invalid_count", "Comptage invalide.");
            }

            if (n > 0)
            {
                clean[key] = n;
                total += value * n;
            }
        }

        if (request.CountedMinor is { } claimed && claimed != total)
        {
            throw new GatewayException(400, "count_mismatch", "Le total ne correspond pas aux coupures comptées.");
        }

        return (total, clean);
    }

    private static string RequiredText(string? value, int max, string message) =>
        OptionalText(value, max, message) ?? throw new GatewayException(400, "invalid_reason", message);

    private static string? OptionalText(string? value, int max, string message)
    {
        var text = value?.Trim() ?? "";
        if (text.Length > max || text.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_text", $"{message} ({max} caractères maximum).");
        }

        return text.Length == 0 ? null : text;
    }

    private static long Count(SqliteConnection connection, SqliteTransaction? tx, string sql, string sessionId)
    {
        using var q = GatewayStore.Command(connection, tx, sql);
        q.Parameters.AddWithValue("$s", sessionId);
        return Convert.ToInt64(q.ExecuteScalar(), CultureInfo.InvariantCulture);
    }

    private static void RequireSessionId(string? id)
    {
        if (!GatewayProtocol.IsId(id))
        {
            throw NotFound();
        }
    }

    private static GatewayException NotFound() => new(404, "cash_session_not_found", "Session de caisse introuvable.");

    /// <summary>
    /// Phase 2.4C: counts the prints of a closing report for the whole branch (every till), so a reprint from another till
    /// is a numbered DUPLICATA too. Copy 1 is the original; a later copy needs <see cref="CashReportPrintRequest.ConfirmDuplicate"/>.
    /// Idempotent by operation id (a retry returns the same copy number). Recorded before printing: a failed print leaves the
    /// next copy marked as a duplicate (the safe direction).
    /// </summary>
    public CashReportPrintResponse RecordReportPrint(Caller caller, string sessionId, CashReportPrintRequest request)
    {
        ArgumentNullException.ThrowIfNull(caller);
        ArgumentNullException.ThrowIfNull(request);
        RequireSessionId(sessionId);
        if (!GatewayProtocol.IsId(request.OperationId))
        {
            throw new GatewayException(400, "invalid_operation_id", "Identifiant invalide.");
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            using (var replay = GatewayStore.Command(connection, tx, "SELECT session_id, copy, terminal_id FROM cash_report_prints WHERE operation_id = $op;"))
            {
                replay.Parameters.AddWithValue("$op", request.OperationId);
                using var reader = replay.ExecuteReader();
                if (reader.Read())
                {
                    return reader.GetString(0) == sessionId && reader.GetString(2) == caller.Terminal.TerminalId
                        ? new CashReportPrintResponse(reader.GetInt32(1))
                        : throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                }
            }

            var row = Load(connection, tx, sessionId) ?? throw NotFound();
            if (row.Status != CashSessionStatus.Closed)
            {
                throw new GatewayException(409, "cash_session_open", "Le rapport de clôture s'imprime une fois la caisse clôturée.");
            }

            using var next = GatewayStore.Command(connection, tx, "SELECT COALESCE(MAX(copy), 0) + 1 FROM cash_report_prints WHERE session_id = $id;");
            next.Parameters.AddWithValue("$id", sessionId);
            var copy = Convert.ToInt32(next.ExecuteScalar(), System.Globalization.CultureInfo.InvariantCulture);
            if (copy > 1 && !request.ConfirmDuplicate)
            {
                throw new GatewayException(409, "duplicate_confirmation_required",
                    "Ce rapport a déjà été imprimé. Une nouvelle impression produira un DOUBLON marqué comme tel.");
            }

            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO cash_report_prints (session_id, copy, operation_id, terminal_id, operator_name, at) VALUES ($id, $copy, $op, $terminal, $name, $now);
                """);
            insert.Parameters.AddWithValue("$id", sessionId);
            insert.Parameters.AddWithValue("$copy", copy);
            insert.Parameters.AddWithValue("$op", request.OperationId);
            insert.Parameters.AddWithValue("$terminal", caller.Terminal.TerminalId);
            insert.Parameters.AddWithValue("$name", (object?)caller.Actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$now", store.Now());
            insert.ExecuteNonQuery();
            tx.Commit();
            return new CashReportPrintResponse(copy);
        }
    }

    [LoggerMessage(EventId = 2401, Level = LogLevel.Information, Message = "Cash operation {OperationType} {OperationId} applied on terminal {TerminalId} (session {SessionNumber} v{Version}, outbox {Sequence})")]
    private static partial void LogApplied(ILogger logger, string operationType, string operationId, string terminalId, int sessionNumber, long version, long sequence);

    [LoggerMessage(EventId = 2402, Level = LogLevel.Information, Message = "Cash operation {OperationId} replayed ({OperationType})")]
    private static partial void LogReplayed(ILogger logger, string operationId, string operationType);
}
