using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Core.Gateway;
using Pos.Core.Printing;

namespace Pos.Gateway;

/// <summary>Who moves a preparation ticket: a till (operator or terminal) or a paired kitchen display.</summary>
public sealed record PrepActor(string Kind, string Id, string Name)
{
    public const string Terminal = "terminal";
    public const string Kds = "kds";

    /// <summary>Idempotency scope: an operation id belongs to one till or one display.</summary>
    public string Key => $"{Kind}:{Id}";
}

/// <summary>A unit to prepare (or to take back) at a station.</summary>
internal sealed record PrepLine(string Name, int Quantity, string? Note, string? StationId, long UnitPriceMinor);

/// <summary>
/// Phase 2.4D (doc 25): preparation tickets, created inside the order transaction that sends a round, corrects sent units
/// or cancels an order. One ticket per order, station, kind and round (unique), printed on the station's printers when it
/// has some and shown on its kitchen displays: printer-only, display-only or both.
/// </summary>
internal static class PrepTickets
{
    internal static readonly JsonSerializerOptions LineJson = new(JsonSerializerDefaults.Web);

    /// <summary>Creates the tickets of one send (or correction, or cancellation). Returns the print intents of a round.</summary>
    internal static List<PrintIntent> Create(SqliteConnection connection, SqliteTransaction tx, PrintQueue printQueue, SharedOrder order, string kind,
        int round, IReadOnlyList<PrepLine> lines, TerminalSession session, OperatorRef? actor, string operationId, string now)
    {
        var stations = new List<(string Id, string Name, int Width, string? LegacyPrinter)>();
        using (var query = GatewayStore.Command(connection, tx, "SELECT id, name, paper_width_mm, printer_name FROM print_destinations WHERE kind = 'station' ORDER BY sort_order;"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                stations.Add((reader.GetString(0), reader.GetString(1), reader.GetInt32(2), reader.IsDBNull(3) ? null : reader.GetString(3)));
            }
        }

        // Once the branch has a printer registry, it decides; before that, the Phase 1.2 destination printers do.
        var registry = Convert.ToInt64(GatewayStore.Scalar(connection, tx, "SELECT COUNT(*) FROM printers WHERE archived_at IS NULL;"), CultureInfo.InvariantCulture) > 0;
        var intents = new List<PrintIntent>();
        foreach (var station in stations)
        {
            var mine = lines.Where(l => l.StationId == station.Id && l.Quantity > 0).ToList();
            if (mine.Count == 0)
            {
                continue;
            }

            var ticketLines = mine.Select(l => new PrepTicketLine(l.Name, l.Quantity, l.Note)).ToList();
            var ticketId = Guid.NewGuid().ToString("D");
            using (var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO prep_tickets (id, order_id, round, station_id, kind, status, order_number, lines_json, item_count, operator_id, operator_name,
                                          terminal_name, operation_id, created_at)
                VALUES ($id, $order, $round, $station, $kind, 'todo', $number, $lines, $count, $opId, $opName, $terminal, $op, $now);
                """))
            {
                insert.Parameters.AddWithValue("$id", ticketId);
                insert.Parameters.AddWithValue("$order", order.Id);
                insert.Parameters.AddWithValue("$round", round);
                insert.Parameters.AddWithValue("$station", station.Id);
                insert.Parameters.AddWithValue("$kind", kind);
                insert.Parameters.AddWithValue("$number", order.Number);
                insert.Parameters.AddWithValue("$lines", JsonSerializer.Serialize(ticketLines, LineJson));
                insert.Parameters.AddWithValue("$count", mine.Sum(l => l.Quantity));
                insert.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
                insert.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
                insert.Parameters.AddWithValue("$terminal", session.TerminalName);
                insert.Parameters.AddWithValue("$op", operationId);
                insert.Parameters.AddWithValue("$now", now);
                insert.ExecuteNonQuery();
            }

            AddEvent(connection, tx, ticketId, order.Id, now, "created", null, PrepStatuses.Todo,
                new PrepActor(PrepActor.Terminal, actor?.Id ?? session.TerminalId, actor?.Name ?? session.TerminalName), operationId);

            var source = Source(order, station.Name, kind, round, ticketLines, mine, actor?.Name ?? session.TerminalName, now);
            var jobs = new List<string>();
            if (registry)
            {
                foreach (var (printerId, width) in StationPrinters(connection, tx, station.Id))
                {
                    jobs.Add(printQueue.Enqueue(connection, tx, new NewPrintJob(TicketLayout.StationKind, station.Id, order.Id, source.OrderNumber, source, width, 0, null, printerId)));
                }
            }
            else
            {
                // Phase 1.2 behaviour kept: the station's job waits for a printer to be configured (and alerts meanwhile).
                jobs.Add(printQueue.Enqueue(connection, tx, new NewPrintJob(TicketLayout.StationKind, station.Id, order.Id, source.OrderNumber, source, station.Width, 0, null)));
            }

            if (kind == PrepKinds.Order && jobs.Count > 0)
            {
                using var intent = GatewayStore.Command(connection, tx, """
                    INSERT INTO print_intents (order_id, round, station_id, print_job_id, operation_id, created_at) VALUES ($order, $round, $station, $job, $op, $now);
                    """);
                intent.Parameters.AddWithValue("$order", order.Id);
                intent.Parameters.AddWithValue("$round", round);
                intent.Parameters.AddWithValue("$station", station.Id);
                intent.Parameters.AddWithValue("$job", jobs[0]);
                intent.Parameters.AddWithValue("$op", operationId);
                intent.Parameters.AddWithValue("$now", now);
                intent.ExecuteNonQuery();
                intents.Add(new PrintIntent(station.Id, jobs[0]));
            }
        }

        return intents;
    }

    /// <summary>
    /// Cancelling a sent order: its tickets still in progress stop (cancelled) and each station concerned gets an
    /// "ANNULATION" ticket listing what it was preparing. Stations that already served everything get nothing.
    /// </summary>
    internal static void CancelOrder(SqliteConnection connection, SqliteTransaction tx, PrintQueue printQueue, SharedOrder order,
        TerminalSession session, OperatorRef? actor, string operationId, string now)
    {
        var active = new List<(string Id, string Station, string Status, List<PrepTicketLine> Lines)>();
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT id, station_id, status, lines_json FROM prep_tickets
            WHERE order_id = $order AND kind = 'order' AND status IN ('todo', 'preparing', 'ready') ORDER BY created_at, rowid;
            """))
        {
            query.Parameters.AddWithValue("$order", order.Id);
            using var reader = query.ExecuteReader();
            while (reader.Read())
            {
                active.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2),
                    JsonSerializer.Deserialize<List<PrepTicketLine>>(reader.GetString(3), LineJson) ?? []));
            }
        }

        if (active.Count == 0)
        {
            return;
        }

        var who = new PrepActor(PrepActor.Terminal, actor?.Id ?? session.TerminalId, actor?.Name ?? session.TerminalName);
        foreach (var ticket in active)
        {
            using var update = GatewayStore.Command(connection, tx, """
                UPDATE prep_tickets SET status = 'cancelled', closed_at = $now, version = version + 1 WHERE id = $id;
                """);
            update.Parameters.AddWithValue("$id", ticket.Id);
            update.Parameters.AddWithValue("$now", now);
            update.ExecuteNonQuery();
            AddEvent(connection, tx, ticket.Id, order.Id, now, "cancelled", ticket.Status, PrepStatuses.Cancelled, who, operationId);
        }

        var lines = active
            .SelectMany(t => t.Lines.Select(l => (t.Station, l)))
            .GroupBy(x => (x.Station, x.l.Name, x.l.Note))
            .Select(g => new PrepLine(g.Key.Name, g.Sum(x => x.l.Quantity), g.Key.Note, g.Key.Station, 0))
            .ToList();
        Create(connection, tx, printQueue, order, PrepKinds.Cancel, Math.Max(1, order.Rounds), lines, session, actor, operationId, now);
    }

    /// <summary>The station's state for each order (least advanced ticket), with the order's preparation revision.</summary>
    internal static (IReadOnlyList<PrepStationState> Stations, long Revision) Summary(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        var rows = new List<(string Station, string Status, int Items, string Created, string? Ready, string? Served)>();
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT station_id, status, item_count, created_at, ready_at, served_at FROM prep_tickets
            WHERE order_id = $order AND kind = 'order' AND status <> 'cancelled' ORDER BY created_at, rowid;
            """))
        {
            query.Parameters.AddWithValue("$order", orderId);
            using var reader = query.ExecuteReader();
            while (reader.Read())
            {
                rows.Add((reader.GetString(0), reader.GetString(1), reader.GetInt32(2), reader.GetString(3),
                    reader.IsDBNull(4) ? null : reader.GetString(4), reader.IsDBNull(5) ? null : reader.GetString(5)));
            }
        }

        var stations = rows.GroupBy(r => r.Station).Select(g =>
        {
            var status = g.MinBy(r => PrepStatuses.Rank(r.Status)).Status;
            var ready = PrepStatuses.Rank(status) >= 2 ? g.Max(r => r.Ready) : null;
            var served = status == PrepStatuses.Served ? g.Max(r => r.Served) : null;
            return new PrepStationState(g.Key, status, g.Sum(r => r.Items), g.Min(r => r.Created)!, ready, served);
        }).ToList();

        using var revision = GatewayStore.Command(connection, tx, "SELECT COALESCE(MAX(id), 0) FROM prep_events WHERE order_id = $order;");
        revision.Parameters.AddWithValue("$order", orderId);
        return (stations, Convert.ToInt64(revision.ExecuteScalar(), CultureInfo.InvariantCulture));
    }

    internal static void AddEvent(SqliteConnection connection, SqliteTransaction tx, string ticketId, string orderId, string at, string evt,
        string? from, string? to, PrepActor actor, string? operationId)
    {
        using var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO prep_events (ticket_id, order_id, at, event, from_status, to_status, actor_kind, actor_id, actor_name, operation_id)
            VALUES ($ticket, $order, $at, $event, $from, $to, $kind, $actorId, $actorName, $op);
            """);
        insert.Parameters.AddWithValue("$ticket", ticketId);
        insert.Parameters.AddWithValue("$order", orderId);
        insert.Parameters.AddWithValue("$at", at);
        insert.Parameters.AddWithValue("$event", evt);
        insert.Parameters.AddWithValue("$from", (object?)from ?? DBNull.Value);
        insert.Parameters.AddWithValue("$to", (object?)to ?? DBNull.Value);
        insert.Parameters.AddWithValue("$kind", actor.Kind);
        insert.Parameters.AddWithValue("$actorId", actor.Id);
        insert.Parameters.AddWithValue("$actorName", actor.Name);
        insert.Parameters.AddWithValue("$op", (object?)operationId ?? DBNull.Value);
        insert.ExecuteNonQuery();
    }

    /// <summary>Active registry printers serving a station (the printer's own paper width).</summary>
    internal static List<(string Id, int Width)> StationPrinters(SqliteConnection connection, SqliteTransaction? tx, string stationId)
    {
        using var query = GatewayStore.Command(connection, tx, """
            SELECT id, paper_width_mm FROM printers
            WHERE archived_at IS NULL AND enabled = 1 AND EXISTS (SELECT 1 FROM json_each(printers.dests) WHERE value = $station)
            ORDER BY sort_order, id;
            """);
        query.Parameters.AddWithValue("$station", stationId);
        using var reader = query.ExecuteReader();
        var list = new List<(string, int)>();
        while (reader.Read())
        {
            list.Add((reader.GetString(0), reader.GetInt32(1)));
        }

        return list;
    }

    internal static string Place(string mode, int? table, string? space, int? covers, string? customer) => mode switch
    {
        OrderModes.DineIn when table is { } n => $"Table {n}" + (space is { Length: > 0 } ? $" · {space}" : "") + (covers is { } c ? $" · {c} couv." : ""),
        OrderModes.DineIn => "Sur place",
        OrderModes.Takeaway => "À emporter" + (customer is { Length: > 0 } ? $" · {customer}" : ""),
        _ => "Comptoir" + (customer is { Length: > 0 } ? $" · {customer}" : ""),
    };

    internal static TicketSource Source(SharedOrder order, string stationName, string kind, int round, IReadOnlyList<PrepTicketLine> lines,
        IReadOnlyList<PrepLine> priced, string operatorName, string now)
    {
        var banner = kind switch { PrepKinds.Cancel => "ANNULATION", PrepKinds.Void => "CORRECTION", _ => null };
        var items = lines.Select((l, i) => new TicketItem(l.Name, l.Quantity, priced.ElementAtOrDefault(i)?.UnitPriceMinor ?? 0,
            (priced.ElementAtOrDefault(i)?.UnitPriceMinor ?? 0) * l.Quantity, l.Note)).ToList();
        return new TicketSource(TicketLayout.StationKind, order.Number.ToString("D3", CultureInfo.InvariantCulture),
            DateTimeOffset.Parse(now, CultureInfo.InvariantCulture), stationName, items, items.Sum(i => i.Quantity), items.Sum(i => i.LineTotalMinor),
            order.Currency, Prep: new TicketPrep(banner, Place(order.Mode, order.TableNumber, order.SpaceName, order.Covers, order.CustomerName), operatorName, round));
    }
}

/// <summary>
/// Phase 2.4D: the preparation workflow (À préparer → En préparation → Prêt → Servi), from tills and kitchen displays,
/// under the gateway's single writer lock. Every change is versioned, idempotent and recorded in <c>prep_events</c>.
/// </summary>
public sealed class PrepService(GatewayStore store)
{
    /// <summary>How long served or cancelled tickets stay listed on displays (to recall one bumped by mistake).</summary>
    public static readonly TimeSpan RecallWindow = TimeSpan.FromMinutes(15);

    private const string TicketColumns = """
        t.id, t.order_id, t.order_number, t.round, t.station_id, t.kind, t.status, t.version, t.lines_json, t.item_count,
        o.mode, COALESCE(ft.number, o.table_number), COALESCE(fs.name, o.space_name), o.customer_name, o.covers, t.operator_name,
        t.created_at, t.started_at, t.ready_at, t.served_at,
        CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled' WHEN o.paid_at IS NOT NULL THEN 'paid' WHEN o.merged_at IS NOT NULL THEN 'merged'
             WHEN o.discarded_at IS NOT NULL THEN 'discarded' ELSE 'open' END
        """;

    private const string TicketFrom = """
        FROM prep_tickets t JOIN shared_orders o ON o.id = t.order_id
        LEFT JOIN floor_tables ft ON ft.id = o.table_id AND o.cancelled_at IS NULL AND o.paid_at IS NULL AND o.merged_at IS NULL AND o.discarded_at IS NULL
        LEFT JOIN floor_spaces fs ON fs.id = ft.space_id
        """;

    /// <summary>Order ids whose preparation changed (tills are told; displays reload).</summary>
    public Action<IReadOnlyList<string>>? Changed { get; set; }

    /// <summary>The tickets a display shows: in progress, plus those finished recently (recall).</summary>
    public IReadOnlyList<PrepTicket> List(IReadOnlyCollection<string> stations)
    {
        ArgumentNullException.ThrowIfNull(stations);
        if (stations.Count == 0)
        {
            return [];
        }

        using var connection = store.Database.OpenConnection();
        var names = stations.Select((_, i) => "$s" + i.ToString(CultureInfo.InvariantCulture)).ToList();
        using var query = GatewayStore.Command(connection, null, $"""
            SELECT {TicketColumns} {TicketFrom}
            WHERE t.station_id IN ({string.Join(", ", names)})
              AND (t.status IN ('todo', 'preparing', 'ready') OR COALESCE(t.served_at, t.closed_at) >= $since)
            ORDER BY t.created_at, t.rowid;
            """);
        var i = 0;
        foreach (var station in stations)
        {
            query.Parameters.AddWithValue(names[i++], station);
        }

        query.Parameters.AddWithValue("$since", store.Now(-RecallWindow));
        return Read(query);
    }

    /// <summary>Position of the last preparation change (displays poll it cheaply).</summary>
    public long Revision()
    {
        using var connection = store.Database.OpenConnection();
        return Convert.ToInt64(GatewayStore.Scalar(connection, null, "SELECT COALESCE(MAX(id), 0) FROM prep_events;"), CultureInfo.InvariantCulture);
    }

    /// <summary>The station states of an order, as pushed to tills.</summary>
    public OrderPrepState OrderState(string orderId)
    {
        using var connection = store.Database.OpenConnection();
        var (stations, revision) = PrepTickets.Summary(connection, null, orderId);
        return new OrderPrepState(orderId, revision, stations);
    }

    public PrepTicket Get(string ticketId)
    {
        using var connection = store.Database.OpenConnection();
        return Load(connection, null, ticketId) ?? throw NotFound();
    }

    /// <summary>Moves one ticket. Forward to any later step, or back one step (recall). Cancelled tickets are final.</summary>
    public PrepTicket SetStatus(PrepActor actor, string ticketId, PrepStatusRequest request, IReadOnlyCollection<string>? allowedStations = null)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        if (!PrepStatuses.IsProgress(request.Status))
        {
            throw new GatewayException(400, "invalid_status", "Statut de préparation invalide.");
        }

        PrepTicket result;
        string orderId;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var ticket = Load(connection, tx, ticketId) ?? throw NotFound();
            if (allowedStations is not null && !allowedStations.Contains(ticket.StationId))
            {
                throw NotFound(); // a display never learns about another station's tickets
            }

            if (Replayed(connection, tx, actor, request.OperationId, "prep.status", $"{ticketId}\n{request.Status}\n{request.ExpectedVersion}"))
            {
                return ticket;
            }

            if (ticket.Status == PrepStatuses.Cancelled)
            {
                throw new GatewayException(409, "ticket_cancelled", $"Le bon n°{ticket.OrderNumber:D3} a été annulé.");
            }

            if (ticket.Version != request.ExpectedVersion)
            {
                throw new GatewayException(409, "version_conflict", "Ce bon a été modifié sur un autre écran : il a été actualisé.");
            }

            var from = PrepStatuses.Rank(ticket.Status);
            var to = PrepStatuses.Rank(request.Status);
            var allowed = ticket.Kind == PrepKinds.Order
                ? to > from || to == from - 1
                : (from, to) is (0, 3) or (3, 0); // a correction or cancellation is only acknowledged (or recalled)
            if (!allowed)
            {
                throw new GatewayException(409, "invalid_transition", "Ce changement d'état n'est pas possible pour ce bon.");
            }

            var now = store.Now();
            Apply(connection, tx, ticket, request.Status, actor, request.OperationId, now);
            tx.Commit();
            orderId = ticket.OrderId;
            result = Load(connection, null, ticketId)!;
        }

        Changed?.Invoke([orderId]);
        return result;
    }

    /// <summary>The design's "Marquer prête / servie" on a whole order: every ticket still before that step moves to it.</summary>
    public IReadOnlyList<PrepTicket> SetOrderStatus(PrepActor actor, string orderId, OrderPrepRequest request)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        if (request.Status is not (PrepStatuses.Ready or PrepStatuses.Served))
        {
            throw new GatewayException(400, "invalid_status", "Statut de préparation invalide.");
        }

        List<PrepTicket> moved;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var tickets = OrderTickets(connection, tx, orderId);
            if (Replayed(connection, tx, actor, request.OperationId, "prep.order", $"{orderId}\n{request.Status}"))
            {
                return tickets;
            }

            var target = PrepStatuses.Rank(request.Status);
            var pending = tickets.Where(t => t.Kind == PrepKinds.Order && PrepStatuses.IsProgress(t.Status) && PrepStatuses.Rank(t.Status) < target).ToList();
            if (pending.Count == 0)
            {
                throw new GatewayException(409, "nothing_to_update",
                    tickets.Any(t => t.Kind == PrepKinds.Order) ? "Rien à mettre à jour : la préparation est déjà à cette étape." : "Rien n'a encore été envoyé en préparation.");
            }

            var now = store.Now();
            foreach (var ticket in pending)
            {
                Apply(connection, tx, ticket, request.Status, actor, request.OperationId, now);
            }

            tx.Commit();
            moved = OrderTickets(connection, null, orderId);
        }

        Changed?.Invoke([orderId]);
        return moved;
    }

    private static void Apply(SqliteConnection connection, SqliteTransaction tx, PrepTicket ticket, string status, PrepActor actor, string operationId, string now)
    {
        var rank = PrepStatuses.Rank(status);
        using var update = GatewayStore.Command(connection, tx, """
            UPDATE prep_tickets SET status = $status, version = version + 1,
                started_at = CASE WHEN $rank >= 1 THEN COALESCE(started_at, $now) ELSE NULL END,
                ready_at   = CASE WHEN $rank >= 2 THEN COALESCE(ready_at, $now) ELSE NULL END,
                served_at  = CASE WHEN $rank >= 3 THEN COALESCE(served_at, $now) ELSE NULL END,
                closed_at  = CASE WHEN $rank >= 3 THEN COALESCE(closed_at, $now) ELSE NULL END
            WHERE id = $id;
            """);
        update.Parameters.AddWithValue("$status", status);
        update.Parameters.AddWithValue("$rank", rank);
        update.Parameters.AddWithValue("$now", now);
        update.Parameters.AddWithValue("$id", ticket.Id);
        update.ExecuteNonQuery();
        var evt = PrepStatuses.Rank(status) < PrepStatuses.Rank(ticket.Status) ? "recalled" : status;
        PrepTickets.AddEvent(connection, tx, ticket.Id, ticket.OrderId, now, evt, ticket.Status, status, actor, operationId);
    }

    /// <summary>Idempotency for side operations: same id, same actor and same request → already applied.</summary>
    internal static bool Replayed(SqliteConnection connection, SqliteTransaction tx, PrepActor actor, string operationId, string kind, string request)
    {
        if (!Guid.TryParseExact(operationId, "D", out _))
        {
            throw new GatewayException(400, "invalid_operation_id", "Identifiant d'opération invalide.");
        }

        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{kind}\n{request}")));
        using (var find = GatewayStore.Command(connection, tx, "SELECT actor_key, request_hash FROM side_operations WHERE operation_id = $op;"))
        {
            find.Parameters.AddWithValue("$op", operationId);
            using var reader = find.ExecuteReader();
            if (reader.Read())
            {
                return reader.GetString(0) == actor.Key && reader.GetString(1) == hash
                    ? true
                    : throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
            }
        }

        using var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO side_operations (operation_id, actor_key, kind, request_hash, at) VALUES ($op, $actor, $kind, $hash, $now);
            """);
        insert.Parameters.AddWithValue("$op", operationId);
        insert.Parameters.AddWithValue("$actor", actor.Key);
        insert.Parameters.AddWithValue("$kind", kind);
        insert.Parameters.AddWithValue("$hash", hash);
        insert.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture)); // audit only
        insert.ExecuteNonQuery();
        return false;
    }

    internal static PrepTicket? Load(SqliteConnection connection, SqliteTransaction? tx, string ticketId)
    {
        if (!Guid.TryParseExact(ticketId, "D", out _) && !(ticketId.Length == 32 && ticketId.All(char.IsAsciiHexDigitLower)))
        {
            return null;
        }

        using var query = GatewayStore.Command(connection, tx, $"SELECT {TicketColumns} {TicketFrom} WHERE t.id = $id;");
        query.Parameters.AddWithValue("$id", ticketId);
        return Read(query).SingleOrDefault();
    }

    internal static List<PrepTicket> OrderTickets(SqliteConnection connection, SqliteTransaction? tx, string orderId)
    {
        using var query = GatewayStore.Command(connection, tx, $"SELECT {TicketColumns} {TicketFrom} WHERE t.order_id = $order ORDER BY t.created_at, t.rowid;");
        query.Parameters.AddWithValue("$order", orderId);
        return Read(query);
    }

    private static List<PrepTicket> Read(SqliteCommand query)
    {
        using var reader = query.ExecuteReader();
        var list = new List<PrepTicket>();
        while (reader.Read())
        {
            string? S(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            int? I(int i) => reader.IsDBNull(i) ? null : reader.GetInt32(i);
            list.Add(new PrepTicket(reader.GetString(0), reader.GetString(1), reader.GetInt32(2), reader.GetInt32(3), reader.GetString(4), reader.GetString(5),
                reader.GetString(6), reader.GetInt64(7), JsonSerializer.Deserialize<List<PrepTicketLine>>(reader.GetString(8), PrepTickets.LineJson) ?? [],
                reader.GetInt32(9), reader.GetString(10), I(11), S(12), S(13), I(14), S(15), reader.GetString(16), S(17), S(18), S(19), reader.GetString(20)));
        }

        return list;
    }

    private static GatewayException NotFound() => new(404, "ticket_not_found", "Bon de préparation introuvable.");
}
