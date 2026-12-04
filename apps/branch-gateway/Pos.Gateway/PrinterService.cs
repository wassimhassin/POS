using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Core.Printing;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4D (doc 25): the branch's printer registry (the design's Paramètres › Imprimantes) and the preparation print
/// alerts. Network printers are driven by the gateway itself (raw TCP); USB printers by the Windows spooler of the PC
/// they are plugged into: the gateway's PC for station tickets, the till that declared them for its customer tickets.
/// </summary>
public sealed partial class PrinterService(GatewayStore store, PrintQueue queue, CompositePrinter printer, ILogger<PrinterService> logger)
{
    public const int MaxPrinters = 24;
    public static readonly TimeSpan AlertWindow = TimeSpan.FromHours(24);

    /// <summary>The registry or the alerts changed (tills reload them).</summary>
    public Action? Changed { get; set; }

    /// <summary>Wakes the print worker after a retry or a reprint.</summary>
    public Action? JobsQueued { get; set; }

    public PrintersSnapshot Snapshot()
    {
        using var connection = store.Database.OpenConnection();
        return new PrintersSnapshot(Revision(connection, null), List(connection, null), Alerts(connection));
    }

    /// <summary>Creates or updates one printer (optimistic version), recorded in <c>printer_revisions</c>.</summary>
    public (BranchPrinter Printer, bool Replayed) Save(TerminalSession session, OperatorRef? actor, SavePrinterRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        var clean = Validate(request);
        BranchPrinter result;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var who = new PrepActor(PrepActor.Terminal, session.TerminalId, session.TerminalName);
            if (PrepService.Replayed(connection, tx, who, request.OperationId, "printer.save", JsonSerializer.Serialize(request with { OperationId = "", ApprovalToken = null })))
            {
                return (Find(connection, tx, LastRevisionPrinter(connection, tx, request.OperationId) ?? request.PrinterId ?? "") ?? throw NotFound(), true);
            }

            var existing = List(connection, tx);
            if (existing.Any(p => p.Id != request.PrinterId && string.Equals(p.Name, clean.Name, StringComparison.OrdinalIgnoreCase)))
            {
                throw new GatewayException(409, "printer_name_taken", "Une imprimante porte déjà ce nom.");
            }

            var now = store.Now();
            string printerId;
            if (request.PrinterId is null)
            {
                if (existing.Count >= MaxPrinters)
                {
                    throw new GatewayException(409, "too_many_printers", $"{MaxPrinters} imprimantes au maximum par établissement.");
                }

                printerId = Guid.NewGuid().ToString("D");
                using var insert = GatewayStore.Command(connection, tx, """
                    INSERT INTO printers (id, name, model, conn, address, port, dests, enabled, paper_width_mm, copies, cut, host_terminal_id, sort_order,
                                          created_at, updated_at)
                    VALUES ($id, $name, $model, $conn, $address, $port, $dests, $enabled, $width, $copies, $cut, $host,
                            (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM printers), $now, $now);
                    """);
                Bind(insert, printerId, clean, session, now);
                insert.ExecuteNonQuery();
            }
            else
            {
                var current = existing.FirstOrDefault(p => p.Id == request.PrinterId) ?? throw NotFound();
                if (current.Version != request.ExpectedVersion)
                {
                    throw new GatewayException(409, "version_conflict", "Cette imprimante a été modifiée sur une autre caisse : elle a été actualisée.");
                }

                printerId = current.Id;
                using var update = GatewayStore.Command(connection, tx, """
                    UPDATE printers SET name = $name, model = $model, conn = $conn, address = $address, port = $port, dests = $dests, enabled = $enabled,
                        paper_width_mm = $width, copies = $copies, cut = $cut,
                        host_terminal_id = CASE WHEN $conn = 'lan' THEN NULL ELSE COALESCE(host_terminal_id, $host) END,
                        version = version + 1, updated_at = $now,
                        health = CASE WHEN address = $address AND conn = $conn AND COALESCE(port, 0) = COALESCE($port, 0) THEN health ELSE 'unknown' END
                    WHERE id = $id;
                    """);
                Bind(update, printerId, clean, session, now);
                update.ExecuteNonQuery();
            }

            Audit(connection, tx, printerId, request.PrinterId is null ? "created" : "updated", session, actor, request.OperationId, now);
            tx.Commit();
            result = Find(connection, null, printerId)!;
        }

        LogSaved(logger, result.Id, result.Connection, result.Destinations.Count);
        Changed?.Invoke();
        return (result, false);
    }

    public bool Delete(TerminalSession session, OperatorRef? actor, string printerId, DeletePrinterRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var who = new PrepActor(PrepActor.Terminal, session.TerminalId, session.TerminalName);
            if (PrepService.Replayed(connection, tx, who, request.OperationId, "printer.delete", $"{printerId}\n{request.ExpectedVersion}"))
            {
                return true;
            }

            var current = Find(connection, tx, printerId) ?? throw NotFound();
            if (current.Version != request.ExpectedVersion)
            {
                throw new GatewayException(409, "version_conflict", "Cette imprimante a été modifiée sur une autre caisse : elle a été actualisée.");
            }

            var now = store.Now();
            using (var archive = GatewayStore.Command(connection, tx, "UPDATE printers SET archived_at = $now, version = version + 1, updated_at = $now WHERE id = $id;"))
            {
                archive.Parameters.AddWithValue("$id", printerId);
                archive.Parameters.AddWithValue("$now", now);
                archive.ExecuteNonQuery();
            }

            // Its waiting tickets are not lost: they move to another active printer of the same station, or stay in alert.
            Reassign(connection, tx, printerId, current.Destinations, now);
            Audit(connection, tx, printerId, "archived", session, actor, request.OperationId, now);
            tx.Commit();
        }

        Changed?.Invoke();
        JobsQueued?.Invoke();
        return true;
    }

    /// <summary>Prints the test page from the gateway (network printers, and USB printers on the gateway's PC).</summary>
    public PrinterTestResult Test(string printerId)
    {
        BranchPrinter target;
        using (var connection = store.Database.OpenConnection())
        {
            target = Find(connection, null, printerId) ?? throw NotFound();
        }

        var destination = string.Join(", ", target.Destinations.Select(DestinationName));
        var page = TicketRenderer.ToEscPos(TicketLayout.TestPage(target.Name, destination, target.PaperWidthMm,
            TimeZoneInfo.ConvertTime(store.UtcNow, TimeZoneInfo.Local)), target.Cut);
        var attempt = printer.PrintRaw(Address(target), "Test d'impression", page);
        RecordHealth(target.Id, attempt.Outcome == PrintOutcome.Sent ? null : attempt.Error ?? "Échec d'impression.");
        return new PrinterTestResult(attempt.Outcome == PrintOutcome.Sent, attempt.Outcome == PrintOutcome.Sent ? null : attempt.Error);
    }

    /// <summary>Checks that every active network printer answers (diagnostics, no paper). Returns true when a status changed.</summary>
    public bool ProbeAll()
    {
        List<BranchPrinter> printers;
        using (var connection = store.Database.OpenConnection())
        {
            printers = List(connection, null).Where(p => p.Enabled && p.Connection == PrinterConnections.Lan).ToList();
        }

        var changed = false;
        foreach (var p in printers)
        {
            changed |= RecordHealth(p.Id, printer.Probe(Address(p)), notify: false);
        }

        if (changed)
        {
            Changed?.Invoke();
        }

        return changed;
    }

    /// <summary>Health from a real print attempt (worker) or a probe. Returns true when the visible state changed.</summary>
    public bool RecordHealth(string printerId, string? error, bool notify = true)
    {
        int rows;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var update = GatewayStore.Command(connection, null, """
                UPDATE printers SET health = $health, last_error = $error, checked_at = $now
                WHERE id = $id AND (health <> $health OR last_error IS NOT $error);
                """);
            update.Parameters.AddWithValue("$id", printerId);
            update.Parameters.AddWithValue("$health", error is null ? "ok" : "error");
            update.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
            update.Parameters.AddWithValue("$now", store.Now());
            rows = update.ExecuteNonQuery();
        }

        if (rows > 0 && notify)
        {
            Changed?.Invoke();
        }

        return rows > 0;
    }

    /// <summary>The print worker's resolver: a registry printer id → its <see cref="PrinterTarget"/> string (null if archived or off).</summary>
    public string? ResolveTarget(string printerId)
    {
        using var connection = store.Database.OpenConnection();
        var p = Find(connection, null, printerId);
        return p is { Enabled: true } ? PrinterTarget.Format(Address(p), p.Copies, p.Cut) : null;
    }

    /// <summary>Phase 2.4E: provisional bills printed by the gateway (waiter phones) are watched like station tickets.</summary>
    private static bool IsBill(string kind, string orderId) => kind == TicketLayout.ReceiptKind && orderId.EndsWith(PrintService.BillJobSuffix, StringComparison.Ordinal);

    /// <summary>
    /// Phase 2.4E (doc 26): prints an order's provisional bill from the gateway, for a waiter phone, on the branch's network
    /// ticket printer (the only kind the gateway reaches for customer tickets). Idempotent by operation id. Returns the
    /// printer's name, or null when the branch has no enabled network ticket printer (the bill is then printed at a till).
    /// </summary>
    public string? PrintBill(PrepActor actor, string operationId, SharedOrder order)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(order);
        if (order.Status is SharedOrderStatus.Cancelled or SharedOrderStatus.Paid || order.Lines.Count == 0)
        {
            throw new GatewayException(409, "bill_not_available", "L'addition s'imprime pour une commande en cours qui contient des articles.");
        }

        var source = PrintService.ProvisionalBillSource(order, DateTimeOffset.UtcNow);
        string? name;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var target = List(connection, tx).FirstOrDefault(p => p.Enabled && p.Connection == PrinterConnections.Lan
                && p.Destinations.Contains(PrinterDestinations.Ticket, StringComparer.Ordinal));
            if (target is null)
            {
                return null;
            }

            name = target.Name;
            if (PrepService.Replayed(connection, tx, actor, operationId, "print.bill", order.Id))
            {
                return name;
            }

            queue.Enqueue(connection, tx, new NewPrintJob(TicketLayout.ReceiptKind, PrintSettingsRepository.ReceiptDestinationId, order.Id + PrintService.BillJobSuffix,
                source.OrderNumber, source, target.PaperWidthMm, 0, null, target.Id));
            tx.Commit();
        }

        LogBillQueued(logger, order.Id, name);
        JobsQueued?.Invoke();
        return name;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Provisional bill of order {OrderId} queued on {PrinterName}")]
    private static partial void LogBillQueued(ILogger logger, string orderId, string printerName);

    /// <summary>Retry (failed), reprint as DUPLICATA (uncertain or sent, confirmed), or acknowledge (checked on paper).</summary>
    public PrintersSnapshot Act(TerminalSession session, OperatorRef? actor, string jobId, PrintJobActionRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        var job = queue.Get(jobId);
        if (job is null || job.Kind != TicketLayout.StationKind && !IsBill(job.Kind, job.OrderId))
        {
            throw new GatewayException(404, "job_not_found", "Bon d'impression introuvable.");
        }

        try
        {
            switch (request.Action)
            {
                case "retry":
                    // Idempotent by nature: a job already queued again (no attempt yet) is left as it is.
                    if (job.Status != PrintJobStatus.Queued || job.Attempts > 0)
                    {
                        queue.Retry(jobId);
                    }

                    break;
                case "reprint":
                    if (!Reprint(new PrepActor(PrepActor.Terminal, session.TerminalId, session.TerminalName), request.OperationId, job, request.ConfirmDuplicate))
                    {
                        return Snapshot(); // replayed: the DUPLICATA was queued once
                    }

                    break;
                case "ack":
                    Acknowledge(session, actor, job);
                    break;
                default:
                    throw new GatewayException(400, "invalid_action", "Action d'impression invalide.");
            }
        }
        catch (PosValidationException ex)
        {
            throw new GatewayException(409, ex.Code, ex.Message);
        }

        LogJobAction(logger, jobId, request.Action);
        JobsQueued?.Invoke();
        Changed?.Invoke();
        return Snapshot();
    }

    private bool Reprint(PrepActor who, string operationId, PrintJob original, bool confirm)
    {
        if (original.Status is not (PrintJobStatus.Sent or PrintJobStatus.Uncertain))
        {
            throw new PosValidationException("reprint_not_allowed", "Seuls les bons transmis ou au résultat incertain se réimpriment. Utilisez « Réessayer » pour un échec.");
        }

        if (!confirm)
        {
            throw new PosValidationException("duplicate_confirmation_required", "Ce bon est peut-être déjà sorti : confirmez la réimpression (DUPLICATA).");
        }

        var (source, _) = queue.LoadSource(original.Id);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            if (PrepService.Replayed(connection, tx, who, operationId, "print.reprint", original.Id))
            {
                return false;
            }

            var copy = Math.Max(1, PrintQueue.NextCopyNumber(connection, tx, original.OrderId, original.Kind, original.DestinationId));
            queue.Enqueue(connection, tx, new NewPrintJob(original.Kind, original.DestinationId, original.OrderId, original.OrderNumber, source,
                original.PaperWidthMm, copy, original.Id, original.PrinterId));
            tx.Commit();
        }

        return true;
    }

    private void Acknowledge(TerminalSession session, OperatorRef? actor, PrintJob job)
    {
        if (job.Status is not (PrintJobStatus.Uncertain or PrintJobStatus.Failed))
        {
            throw new PosValidationException("ack_not_allowed", "Seuls les bons en échec ou incertains peuvent être marqués comme vérifiés.");
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var insert = GatewayStore.Command(connection, null, """
                INSERT OR IGNORE INTO print_job_acks (job_id, terminal_id, operator_name, at) VALUES ($job, $terminal, $name, $now);
                """);
            insert.Parameters.AddWithValue("$job", job.Id);
            insert.Parameters.AddWithValue("$terminal", session.TerminalId);
            insert.Parameters.AddWithValue("$name", (object?)actor?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$now", store.Now());
            insert.ExecuteNonQuery();
        }
    }

    // --- validation ---

    internal sealed record Clean(string Name, string? Model, string Conn, string Address, int? Port, IReadOnlyList<string> Dests, bool Enabled, int Width,
        int Copies, bool Cut);

    internal static Clean Validate(SavePrinterRequest r)
    {
        var name = (r.Name ?? "").Trim();
        if (name.Length is < 1 or > 40 || name.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_printer_name", "Nom requis (40 caractères maximum).");
        }

        if (!PrinterConnections.IsKnown(r.Connection))
        {
            throw new GatewayException(400, "invalid_connection", "Type de connexion invalide.");
        }

        var dests = (r.Destinations ?? []).Distinct(StringComparer.Ordinal).ToList();
        if (dests.Count == 0 || dests.Any(d => !PrinterDestinations.All.Contains(d)))
        {
            throw new GatewayException(400, "invalid_destinations", "Choisissez au moins une destination.");
        }

        if (r.PaperWidthMm is not (58 or 80))
        {
            throw new GatewayException(400, "invalid_paper_width", "Largeur de papier non prise en charge (58 ou 80 mm).");
        }

        if (r.Copies is < 1 or > PrinterTarget.MaxCopies)
        {
            throw new GatewayException(400, "invalid_copies", "De 1 à 3 exemplaires.");
        }

        var address = (r.Address ?? "").Trim();
        int? port = null;
        switch (r.Connection)
        {
            case PrinterConnections.Lan:
                if (!IPAddress.TryParse(address, out var ip) || ip.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork || !Ipv4().IsMatch(address)
                    || !GatewayApi.IsLocalNetwork(ip))
                {
                    throw new GatewayException(400, "invalid_address", "Adresse IP invalide (réseau local, ex. 192.168.1.40).");
                }

                if (r.Port is not { } p || p is < 1 or > 65535)
                {
                    throw new GatewayException(400, "invalid_port", "Port invalide (1 à 65535).");
                }

                port = p;
                break;
            case PrinterConnections.Usb:
                if (!UsbPort().IsMatch(address))
                {
                    throw new GatewayException(400, "invalid_address", "Port USB invalide (ex. USB001).");
                }

                address = address.ToUpperInvariant();
                break;
            default:
                if (!Mac().IsMatch(address))
                {
                    throw new GatewayException(400, "invalid_address", "Adresse Bluetooth invalide (ex. 00:1B:7F:3A:22:C1).");
                }

                address = address.ToUpperInvariant();
                break;
        }

        var model = string.IsNullOrWhiteSpace(r.Model) ? null : r.Model.Trim();
        if (model is { Length: > 60 } || model?.Any(char.IsControl) == true)
        {
            throw new GatewayException(400, "invalid_model", "Modèle trop long (60 caractères maximum).");
        }

        return new Clean(name, model, r.Connection, address, port, PrinterDestinations.All.Where(dests.Contains).ToList(), r.Enabled, r.PaperWidthMm, r.Copies, r.Cut);
    }

    /// <summary>Where the spooler / socket reaches it (see <see cref="PrinterTarget"/>).</summary>
    public static string Address(BranchPrinter p) => p.Connection switch
    {
        PrinterConnections.Lan => PrinterTarget.Network(p.Address, p.Port ?? 9100),
        PrinterConnections.Usb => "port:" + p.Address,
        _ => "bt:" + p.Address,
    };

    public static string DestinationName(string id) => id switch
    {
        PrinterDestinations.Ticket => "Ticket client",
        PrinterDestinations.Kitchen => "Cuisine",
        PrinterDestinations.Bar => "Bar",
        PrinterDestinations.Counter => "Comptoir",
        _ => id,
    };

    [GeneratedRegex(@"^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$")]
    private static partial Regex Ipv4();

    [GeneratedRegex(@"^(?i:usb)\d{3}$")]
    private static partial Regex UsbPort();

    [GeneratedRegex(@"^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$")]
    private static partial Regex Mac();

    // --- storage ---

    private static void Bind(SqliteCommand command, string id, Clean c, TerminalSession session, string now)
    {
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$name", c.Name);
        command.Parameters.AddWithValue("$model", (object?)c.Model ?? DBNull.Value);
        command.Parameters.AddWithValue("$conn", c.Conn);
        command.Parameters.AddWithValue("$address", c.Address);
        command.Parameters.AddWithValue("$port", (object?)c.Port ?? DBNull.Value);
        command.Parameters.AddWithValue("$dests", JsonSerializer.Serialize(c.Dests));
        command.Parameters.AddWithValue("$enabled", c.Enabled ? 1 : 0);
        command.Parameters.AddWithValue("$width", c.Width);
        command.Parameters.AddWithValue("$copies", c.Copies);
        command.Parameters.AddWithValue("$cut", c.Cut ? 1 : 0);
        // A USB or Bluetooth printer belongs to the till that declares it (its customer tickets print there).
        command.Parameters.AddWithValue("$host", c.Conn == PrinterConnections.Lan ? DBNull.Value : session.TerminalId);
        command.Parameters.AddWithValue("$now", now);
    }

    private static void Audit(SqliteConnection connection, SqliteTransaction tx, string printerId, string change, TerminalSession session, OperatorRef? actor,
        string operationId, string now)
    {
        var snapshot = Find(connection, tx, printerId, includeArchived: true)!;
        using var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO printer_revisions (revision, printer_id, change, snapshot_json, terminal_id, operator_id, operator_name, at)
            VALUES ((SELECT COALESCE(MAX(revision), 0) + 1 FROM printer_revisions), $id, $change, $snapshot, $terminal, $opId, $opName, $now);
            """);
        insert.Parameters.AddWithValue("$id", printerId);
        insert.Parameters.AddWithValue("$change", change + " op=" + operationId);
        insert.Parameters.AddWithValue("$snapshot", JsonSerializer.Serialize(snapshot with { Health = "unknown", LastError = null, CheckedAt = null }));
        insert.Parameters.AddWithValue("$terminal", session.TerminalId);
        insert.Parameters.AddWithValue("$opId", (object?)actor?.Id ?? DBNull.Value);
        insert.Parameters.AddWithValue("$opName", (object?)actor?.Name ?? DBNull.Value);
        insert.Parameters.AddWithValue("$now", now);
        insert.ExecuteNonQuery();
    }

    private static string? LastRevisionPrinter(SqliteConnection connection, SqliteTransaction tx, string operationId)
    {
        using var query = GatewayStore.Command(connection, tx, "SELECT printer_id FROM printer_revisions WHERE change LIKE '% op=' || $op ORDER BY revision DESC LIMIT 1;");
        query.Parameters.AddWithValue("$op", operationId);
        return query.ExecuteScalar() as string;
    }

    /// <summary>Waiting jobs of an archived printer go to another active printer of their station; otherwise they fail (alert).</summary>
    private static void Reassign(SqliteConnection connection, SqliteTransaction tx, string printerId, IReadOnlyList<string> dests, string now)
    {
        foreach (var station in dests.Where(d => d != PrinterDestinations.Ticket))
        {
            var other = PrepTickets.StationPrinters(connection, tx, station).Select(p => p.Id).FirstOrDefault(id => id != printerId);
            using var move = GatewayStore.Command(connection, tx, other is null
                ? "UPDATE print_jobs SET status = 'failed', last_error = 'Imprimante supprimée.', next_attempt_at = NULL, updated_at = $now WHERE printer_id = $old AND destination_id = $station AND status = 'queued';"
                : "UPDATE print_jobs SET printer_id = $new, updated_at = $now WHERE printer_id = $old AND destination_id = $station AND status = 'queued';");
            move.Parameters.AddWithValue("$old", printerId);
            move.Parameters.AddWithValue("$new", (object?)other ?? DBNull.Value);
            move.Parameters.AddWithValue("$station", station);
            move.Parameters.AddWithValue("$now", now);
            move.ExecuteNonQuery();
        }
    }

    private static long Revision(SqliteConnection connection, SqliteTransaction? tx) =>
        Convert.ToInt64(GatewayStore.Scalar(connection, tx, "SELECT COALESCE(MAX(revision), 0) FROM printer_revisions;"), CultureInfo.InvariantCulture);

    private const string PrinterColumns = """
        p.id, p.name, p.model, p.conn, p.address, p.port, p.dests, p.enabled, p.paper_width_mm, p.copies, p.cut, p.host_terminal_id, t.name,
        p.version, p.health, p.last_error, p.checked_at
        """;

    internal static List<BranchPrinter> List(SqliteConnection connection, SqliteTransaction? tx)
    {
        using var query = GatewayStore.Command(connection, tx, $"""
            SELECT {PrinterColumns} FROM printers p LEFT JOIN terminals t ON t.id = p.host_terminal_id WHERE p.archived_at IS NULL ORDER BY p.sort_order, p.id;
            """);
        return Read(query);
    }

    internal static BranchPrinter? Find(SqliteConnection connection, SqliteTransaction? tx, string id, bool includeArchived = false)
    {
        using var query = GatewayStore.Command(connection, tx, $"""
            SELECT {PrinterColumns} FROM printers p LEFT JOIN terminals t ON t.id = p.host_terminal_id
            WHERE p.id = $id {(includeArchived ? "" : "AND p.archived_at IS NULL")};
            """);
        query.Parameters.AddWithValue("$id", id);
        return Read(query).SingleOrDefault();
    }

    private static List<BranchPrinter> Read(SqliteCommand query)
    {
        using var reader = query.ExecuteReader();
        var list = new List<BranchPrinter>();
        while (reader.Read())
        {
            string? S(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
            list.Add(new BranchPrinter(reader.GetString(0), reader.GetString(1), S(2), reader.GetString(3), reader.GetString(4),
                reader.IsDBNull(5) ? null : reader.GetInt32(5), JsonSerializer.Deserialize<List<string>>(reader.GetString(6)) ?? [],
                reader.GetInt64(7) == 1, reader.GetInt32(8), reader.GetInt32(9), reader.GetInt64(10) == 1, S(11), S(12),
                reader.GetInt64(13), reader.GetString(14), S(15), S(16)));
        }

        return list;
    }

    /// <summary>Preparation prints needing attention in the last 24 h (not yet reprinted, retried to success or acknowledged).</summary>
    private List<PrintAlert> Alerts(SqliteConnection connection)
    {
        using var query = GatewayStore.Command(connection, null, """
            SELECT j.id, j.printer_id, COALESCE(p.name, d.name), j.destination_id, j.order_number, j.status, j.last_error, j.attempts, j.updated_at
            FROM print_jobs j JOIN print_destinations d ON d.id = j.destination_id LEFT JOIN printers p ON p.id = j.printer_id
            WHERE (j.kind = 'station' OR j.kind = 'receipt' AND j.order_id LIKE '%#addition') AND j.created_at >= $since
              AND (j.status IN ('failed', 'uncertain') OR (j.status = 'queued' AND j.attempts > 0) OR (j.status = 'queued' AND j.printer_id IS NULL AND d.printer_name IS NULL))
              AND NOT EXISTS (SELECT 1 FROM print_jobs r WHERE r.reprint_of = j.id)
              AND NOT EXISTS (SELECT 1 FROM print_job_acks a WHERE a.job_id = j.id)
            ORDER BY j.created_at DESC LIMIT 50;
            """);
        query.Parameters.AddWithValue("$since", store.Now(-AlertWindow));
        using var reader = query.ExecuteReader();
        var list = new List<PrintAlert>();
        while (reader.Read())
        {
            list.Add(new PrintAlert(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.GetString(4), reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), reader.GetInt32(7), reader.GetString(8)));
        }

        return list;
    }

    private static GatewayException NotFound() => new(404, "printer_not_found", "Imprimante introuvable.");

    [LoggerMessage(Level = LogLevel.Information, Message = "Printer {PrinterId} saved ({Connection}, {DestinationCount} destinations)")]
    private static partial void LogSaved(ILogger logger, string printerId, string connection, int destinationCount);

    [LoggerMessage(Level = LogLevel.Information, Message = "Print job {JobId}: operator action {Action}")]
    private static partial void LogJobAction(ILogger logger, string jobId, string action);
}

/// <summary>Probes network printers every 30 s (status shown in the settings and the network popover).</summary>
internal sealed class PrinterProbeWorker(PrinterService printers, ILogger<PrinterProbeWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            try
            {
                await Task.Run(printers.ProbeAll, stoppingToken);
            }
#pragma warning disable CA1031 // diagnostics only: the next round tries again
            catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
            {
                logger.LogWarning(ex, "Printer probe failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
