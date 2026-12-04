using Microsoft.Data.Sqlite;
using Pos.Core.Data;
using Pos.Core.Gateway;
using Pos.Core.Orders;

namespace Pos.Core.Printing;

/// <param name="UnroutedItems">Names of products with no preparation station (no ticket printed for them).</param>
public sealed record EnqueueResult(IReadOnlyList<PrintJob> Jobs, IReadOnlyList<string> UnroutedItems);

public sealed record PrintPreview(string JobId, int PaperWidthMm, string Text);

/// <summary>
/// Printing use cases exposed to the UI. Ticket content is always built from data persisted in
/// SQLite (the draft order), never from values supplied by the UI.
/// </summary>
public sealed class PrintService(
    PosDatabase database,
    DraftOrderRepository drafts,
    PrintSettingsRepository settings,
    PrintQueue queue,
    IPrinterGateway printers,
    Action signalWorker,
    TimeProvider? timeProvider = null,
    TimeZoneInfo? timeZone = null)
{
    private readonly TimeProvider _time = timeProvider ?? TimeProvider.System;
    private readonly TimeZoneInfo _timeZone = timeZone ?? TimeZoneInfo.Local;

    public IReadOnlyList<PrinterInfo> ListPrinters() => printers.ListPrinters();

    public IReadOnlyList<PrintDestination> ListDestinations() => settings.ListDestinations();

    public PrintDestination UpdateDestination(string id, string? printerName, int paperWidthMm) =>
        settings.UpdateDestination(id, printerName, paperWidthMm);

    public void SetProductStation(string productId, string? stationId) => settings.SetProductStation(productId, stationId);

    public IReadOnlyList<PrintJob> ListJobs() => queue.ListRecent();

    /// <summary>
    /// Phase 2.3 (setup wizard): a short test page sent straight to a printer (not an order ticket, not queued).
    /// "Sent" means the Windows spooler accepted it; whether paper came out is for the operator to check.
    /// </summary>
    public PrintAttemptResult PrintTest(string printerName, int paperWidthMm, string? destinationName)
    {
        if (string.IsNullOrWhiteSpace(printerName) || !printers.ListPrinters().Any(p => p.Name == printerName))
        {
            throw new PosValidationException("printer_not_found", "Imprimante introuvable sur ce poste.");
        }

        if (!TicketLayout.SupportedPaperWidths.Contains(paperWidthMm))
        {
            throw new PosValidationException("invalid_paper_width", "Largeur de papier non prise en charge (58 ou 80 mm).");
        }

        return printers.PrintRaw(printerName, "Test d'impression",
            TicketRenderer.ToEscPos(TicketLayout.TestPage(printerName, destinationName, paperWidthMm, TimeZoneInfo.ConvertTime(_time.GetUtcNow(), _timeZone))));
    }

    /// <summary>
    /// Phase 2.4D: test page on a registry printer driven by this till (network address, USB port or Windows name, as a
    /// <see cref="PrinterTarget"/> string). Nothing is queued; the outcome is returned for the settings screen.
    /// </summary>
    public PrintAttemptResult PrintTestTarget(string target, string printerName, int paperWidthMm, string? destinationName)
    {
        ArgumentNullException.ThrowIfNull(target);
        if (!TicketLayout.SupportedPaperWidths.Contains(paperWidthMm))
        {
            throw new PosValidationException("invalid_paper_width", "Largeur de papier non prise en charge (58 ou 80 mm).");
        }

        var parsed = PrinterTarget.Parse(target);
        var page = TicketRenderer.ToEscPos(TicketLayout.TestPage(printerName, destinationName, paperWidthMm, TimeZoneInfo.ConvertTime(_time.GetUtcNow(), _timeZone)), parsed.Cut);
        return printers.PrintRaw(parsed.Address, "Test d'impression", page);
    }

    public EnqueueResult EnqueueReceipt(string orderId, bool confirmDuplicate)
    {
        var draft = LoadDraft(orderId);
        var source = new TicketSource(TicketLayout.ReceiptKind, OrderNumber(draft.Id), _time.GetUtcNow(), null,
            draft.Lines.Select(l => new TicketItem(l.Name, l.Quantity, l.UnitPriceMinor, l.LineTotalMinor)).ToList(),
            draft.ItemCount, draft.TotalMinor, draft.Currency);

        return InTransaction((connection, tx) =>
        {
            var destination = PrintSettingsRepository.GetDestination(connection, tx, PrintSettingsRepository.ReceiptDestinationId);
            var copy = CheckDuplicate(connection, tx, draft.Id, TicketLayout.ReceiptKind, destination, confirmDuplicate);
            var id = queue.Enqueue(connection, tx, new NewPrintJob(
                TicketLayout.ReceiptKind, destination.Id, draft.Id, source.OrderNumber, source, destination.PaperWidthMm, copy, null));
            return ([id], []);
        });
    }

    /// <summary>
    /// Phase 2.4A: the customer receipt of a settled shared order, built from the order as the gateway holds it (payments,
    /// discount, change, operator). Printing is decoupled from the sale: the job is queued here and a printer failure only
    /// marks the job failed (retry or duplicate later); the payment, already committed on the gateway, is never affected.
    /// </summary>
    public EnqueueResult EnqueueSharedReceipt(SharedOrder order, bool confirmDuplicate)
    {
        ArgumentNullException.ThrowIfNull(order);
        if (order.PaidAt is null || order.Payments is not { Count: > 0 } payments)
        {
            throw new PosValidationException("order_not_paid", "Le reçu client s'imprime une fois la commande encaissée.");
        }

        var discount = order.Discount;
        var settlement = new TicketSettlement(
            order.TotalMinor,
            discount is null ? null : DiscountLabel(discount),
            order.DiscountMinor,
            [.. payments.Select(p => new TicketPayment(PaymentLabel(p), p.AmountMinor))],
            payments.Sum(p => p.ChangeMinor),
            order.RefundedMinor,
            payments[^1].OperatorName,
            order.Label);
        var number = order.Number.ToString("D3", System.Globalization.CultureInfo.InvariantCulture);
        var source = new TicketSource(TicketLayout.ReceiptKind, number, DateTimeOffset.Parse(order.PaidAt, System.Globalization.CultureInfo.InvariantCulture),
            null, [.. order.Lines.Select(l => new TicketItem(l.Name, l.Quantity, l.UnitPriceMinor, l.LineTotalMinor))], order.ItemCount, order.NetMinor,
            order.Currency, settlement);

        return InTransaction((connection, tx) =>
        {
            var destination = PrintSettingsRepository.GetDestination(connection, tx, PrintSettingsRepository.ReceiptDestinationId);
            var copy = CheckDuplicate(connection, tx, order.Id, TicketLayout.ReceiptKind, destination, confirmDuplicate);
            var id = queue.Enqueue(connection, tx, new NewPrintJob(
                TicketLayout.ReceiptKind, destination.Id, order.Id, number, source, destination.PaperWidthMm, copy, null));
            return ([id], []);
        });
    }

    /// <summary>
    /// Phase 2.4D (doc 25): the provisional bill (the design's "Addition" preview), from the order as the gateway holds it.
    /// It may be printed again on request; it is kept apart from the customer receipt (own job key) so the receipt printed
    /// after payment stays an original, and it states that it is not a receipt.
    /// </summary>
    public EnqueueResult EnqueueProvisionalBill(SharedOrder order)
    {
        ArgumentNullException.ThrowIfNull(order);
        if (order.Status is SharedOrderStatus.Cancelled or SharedOrderStatus.Paid || order.Lines.Count == 0)
        {
            throw new PosValidationException("bill_not_available", "L'addition s'imprime pour une commande en cours qui contient des articles.");
        }

        var source = ProvisionalBillSource(order, _time.GetUtcNow());
        var number = source.OrderNumber;
        return InTransaction((connection, tx) =>
        {
            var destination = PrintSettingsRepository.GetDestination(connection, tx, PrintSettingsRepository.ReceiptDestinationId);
            var id = queue.Enqueue(connection, tx, new NewPrintJob(
                TicketLayout.ReceiptKind, destination.Id, order.Id + BillJobSuffix, number, source, destination.PaperWidthMm, 0, null));
            return ([id], []);
        });
    }

    /// <summary>
    /// The provisional bill's content: the order's lines, total and discount, marked as not a receipt. Phase 2.4E: shared with
    /// the branch gateway, which prints the bills requested from waiter phones on a network ticket printer.
    /// </summary>
    public static TicketSource ProvisionalBillSource(SharedOrder order, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(order);
        var settlement = order.DiscountMinor > 0 && order.Discount is { } discount
            ? new TicketSettlement(order.TotalMinor, DiscountLabel(discount), order.DiscountMinor, [], 0, 0, null, order.Label)
            : null;
        var number = order.Number.ToString("D3", System.Globalization.CultureInfo.InvariantCulture);
        return new TicketSource(TicketLayout.ReceiptKind, number, now, null,
            [.. order.Lines.Select(l => new TicketItem(l.Name, l.Quantity, l.UnitPriceMinor, l.LineTotalMinor))], order.ItemCount, order.NetMinor,
            order.Currency, settlement, Provisional: true);
    }

    /// <summary>Provisional bills are queued under the order id plus this suffix (never counted as receipt copies).</summary>
    public const string BillJobSuffix = "#addition";

    /// <summary>
    /// Phase 2.4B (doc 23): the closing report (Z) of a closed cash session, printed from the gateway's session (never from
    /// UI data) on the receipt printer. A second print is a numbered duplicate and needs confirmation, as receipts do.
    /// </summary>
    /// <param name="branchCopy">Phase 2.4C: the copy number recorded by the gateway for the whole branch (1 = original); when set,
    /// it decides the DUPLICATA marking instead of this till's own print history.</param>
    public EnqueueResult EnqueueCashReport(CashSession session, bool confirmDuplicate, int? branchCopy = null)
    {
        ArgumentNullException.ThrowIfNull(session);
        // A cashier receives the session masked (blind count): the report then prints without the expected amount and the
        // difference, exactly as the screen shows it; a manager's copy carries both.
        if (session.Status != CashSessionStatus.Closed || session.ClosedAt is null || session.CountedMinor is not { } counted)
        {
            throw new PosValidationException("cash_session_open", "Le rapport de clôture s'imprime une fois la caisse clôturée.");
        }

        var culture = System.Globalization.CultureInfo.InvariantCulture;
        var zone = TimeZoneInfo.Local;
        string Local(string iso) => TimeZoneInfo.ConvertTime(DateTimeOffset.Parse(iso, culture), zone).ToString("dd/MM/yyyy HH:mm", culture);
        string Count(int n) => n.ToString(culture);
        var r = session.Report;
        long? diff = session.ExpectedMinor is { } exp ? counted - exp : null;
        var balanced = diff is { } d0 ? d0 == 0 : session.Balanced == true;
        var drawer = new List<TicketCashRow>
        {
            new("Fond de caisse", Money.FormatTnd(session.FloatMinor)),
            new("Ventes espèces", Money.FormatTnd(r.CashSalesMinor)),
            new("Remboursements espèces", "-" + Money.FormatTnd(r.CashRefundsMinor)),
            new("Entrées", Money.FormatTnd(r.InsMinor)),
            new("Sorties", "-" + Money.FormatTnd(r.OutsMinor)),
        };
        if (session.ExpectedMinor is { } expected)
        {
            drawer.Add(new("Attendu", Money.FormatTnd(expected), Bold: true));
        }

        drawer.Add(new("Compté", Money.FormatTnd(counted), Bold: true));
        if (diff is { } d)
        {
            drawer.Add(new("Écart", d == 0 ? Money.FormatTnd(0) : (d > 0 ? "+" : "-") + Money.FormatTnd(Math.Abs(d)), Bold: true));
        }

        var sections = new List<TicketCashSection>
        {
            new("Ventes", [
                new("Commandes encaissées", Count(r.OrdersCount)),
                new("Chiffre d'affaires", Money.FormatTnd(r.SalesMinor), Bold: true),
                new($"Espèces ({Count(r.CashPayments)})", Money.FormatTnd(r.CashSalesMinor)),
                new($"Carte bancaire ({Count(r.CardPayments)})", Money.FormatTnd(r.CardSalesMinor)),
                new("Remises", Money.FormatTnd(r.DiscountMinor)),
                new("Remboursements", Money.FormatTnd(r.RefundsMinor)),
                new($"Annulations ({Count(r.CancelledCount)})", Money.FormatTnd(r.CancelledMinor)),
                new($"Paiements partiels ({Count(r.PartialOrders)})", Money.FormatTnd(r.PartialMinor)),
            ]),
            new("Tiroir-caisse", drawer),
        };
        if (session.Movements.Count > 0)
        {
            sections.Add(new("Mouvements", [.. session.Movements.Select(m => new TicketCashRow(
                $"{(m.Kind == CashMovementKinds.In ? "Entrée" : "Sortie")} · {m.Reason}{(m.Note is null ? "" : $" ({m.Note})")}",
                (m.Kind == CashMovementKinds.In ? "" : "-") + Money.FormatTnd(m.AmountMinor)))]));
        }

        var people = new List<TicketCashRow>
        {
            new("Ouverture", session.OpenedByName ?? session.TerminalName),
            new("Clôture", session.ClosedByName ?? session.TerminalName),
        };
        if (session.ApprovedByName is not null)
        {
            people.Add(new("Validée par", session.ApprovedByName));
        }

        if (session.Recounts > 0)
        {
            people.Add(new("Recomptages", Count(session.Recounts)));
        }

        sections.Add(new("Responsables", people));
        var footer = balanced ? "Caisse équilibrée" : session.DiffReason is null ? null : $"Motif de l'écart : {session.DiffReason}";
        var closedAt = DateTimeOffset.Parse(session.ClosedAt, culture);
        var report = new TicketCashReport(session.Code, session.TerminalName, $"{Local(session.OpenedAt)} -> {Local(session.ClosedAt)}", sections, footer);
        var source = new TicketSource(TicketLayout.ReceiptKind, session.Code, closedAt, null, [], 0, counted, "TND", null, report);

        return InTransaction((connection, tx) =>
        {
            var destination = PrintSettingsRepository.GetDestination(connection, tx, PrintSettingsRepository.ReceiptDestinationId);
            var copy = branchCopy is { } c ? Math.Max(0, c - 1)
                : CheckDuplicate(connection, tx, session.Id, TicketLayout.ReceiptKind, destination, confirmDuplicate);
            var id = queue.Enqueue(connection, tx, new NewPrintJob(
                TicketLayout.ReceiptKind, destination.Id, session.Id, session.Code, source, destination.PaperWidthMm, copy, null));
            return ([id], []);
        });
    }

    /// <summary>The design's wording: "Remise 10 % · Fidélité" or "Remise · Fidélité".</summary>
    public static string DiscountLabel(OrderDiscount discount)
    {
        ArgumentNullException.ThrowIfNull(discount);
        if (discount.Kind != DiscountKinds.Percent)
        {
            return $"Remise · {discount.Reason}";
        }

        var pct = (discount.Value / 1000m).ToString("0.###", System.Globalization.CultureInfo.InvariantCulture).Replace('.', ',');
        return $"Remise {pct} % · {discount.Reason}";
    }

    private static string PaymentLabel(OrderPayment p)
    {
        var name = p.Method == PaymentMethods.Cash ? "Espèces" : "Carte bancaire";
        var received = p.Method == PaymentMethods.Cash && p.TenderedMinor != p.AmountMinor ? $" · reçu {Money.FormatTnd(p.TenderedMinor)}" : "";
        return p.Label is null ? name + received : $"{name} · {p.Label}{received}";
    }

    /// <summary>One ticket per preparation station that has items in the order (routing from SQLite).</summary>
    public EnqueueResult EnqueueStationTickets(string orderId, bool confirmDuplicate)
    {
        var draft = LoadDraft(orderId);
        var orderedAt = _time.GetUtcNow();

        return InTransaction((connection, tx) =>
        {
            var routing = LoadRouting(connection, tx, draft.Lines.Select(l => l.ProductId));
            var stations = settings.ListDestinations().Where(d => d.Kind == TicketLayout.StationKind).ToList();
            var unrouted = draft.Lines.Where(l => routing.GetValueOrDefault(l.ProductId) is null).Select(l => l.Name).ToList();

            // Validate every station before enqueuing anything: all tickets or none.
            var planned = new List<(PrintDestination Station, List<DraftLine> Lines, int Copy)>();
            foreach (var station in stations)
            {
                var lines = draft.Lines.Where(l => routing.GetValueOrDefault(l.ProductId) == station.Id).ToList();
                if (lines.Count > 0)
                {
                    planned.Add((station, lines, CheckDuplicate(connection, tx, draft.Id, TicketLayout.StationKind, station, confirmDuplicate)));
                }
            }

            if (planned.Count == 0)
            {
                throw new PosValidationException("nothing_to_route", "Aucun article de la commande n'est routé vers un poste de préparation.");
            }

            var ids = new List<string>();
            foreach (var (station, lines, copy) in planned)
            {
                var source = new TicketSource(TicketLayout.StationKind, OrderNumber(draft.Id), orderedAt, station.Name,
                    lines.Select(l => new TicketItem(l.Name, l.Quantity, l.UnitPriceMinor, l.LineTotalMinor)).ToList(),
                    lines.Sum(l => l.Quantity), lines.Sum(l => l.LineTotalMinor), draft.Currency);
                ids.Add(queue.Enqueue(connection, tx, new NewPrintJob(
                    TicketLayout.StationKind, station.Id, draft.Id, source.OrderNumber, source, station.PaperWidthMm, copy, null)));
            }

            return (ids, unrouted);
        });
    }

    /// <summary>
    /// Reprints a job that was sent or whose outcome is uncertain, as a new job clearly marked as a
    /// duplicate. Requires explicit confirmation because the original may already be on paper.
    /// </summary>
    public EnqueueResult Reprint(string jobId, bool confirmDuplicate)
    {
        var (source, original) = queue.LoadSource(jobId);
        if (original.Status is not (PrintJobStatus.Sent or PrintJobStatus.Uncertain))
        {
            throw new PosValidationException(
                "reprint_not_allowed",
                "Seuls les tickets transmis ou au résultat incertain peuvent être réimprimés. Utilisez « Réessayer » pour un échec.");
        }

        if (!confirmDuplicate)
        {
            throw DuplicateConfirmationRequired();
        }

        return InTransaction((connection, tx) =>
        {
            var destination = PrintSettingsRepository.GetDestination(connection, tx, original.DestinationId);
            var copy = Math.Max(1, PrintQueue.NextCopyNumber(connection, tx, original.OrderId, original.Kind, destination.Id));
            var id = queue.Enqueue(connection, tx, new NewPrintJob(
                original.Kind, destination.Id, original.OrderId, original.OrderNumber, source, destination.PaperWidthMm, copy, original.Id));
            return ([id], []);
        });
    }

    public PrintJob Retry(string jobId)
    {
        var job = queue.Retry(jobId);
        signalWorker();
        return job;
    }

    public PrintPreview Preview(string jobId)
    {
        var (source, job) = queue.LoadSource(jobId);
        var lines = TicketLayout.Build(source, job.PaperWidthMm, job.CopyNumber, _timeZone);
        return new PrintPreview(job.Id, job.PaperWidthMm, TicketRenderer.ToText(lines, job.PaperWidthMm));
    }

    internal static string OrderNumber(string orderId) => orderId.Replace("-", string.Empty, StringComparison.Ordinal)[..6].ToUpperInvariant();

    private DraftOrder LoadDraft(string orderId) =>
        drafts.Get(orderId) ?? throw new PosValidationException("draft_not_found", "La commande en cours n'existe plus.");

    private static int CheckDuplicate(SqliteConnection connection, SqliteTransaction tx, string orderId, string kind, PrintDestination destination, bool confirmDuplicate)
    {
        var copy = PrintQueue.NextCopyNumber(connection, tx, orderId, kind, destination.Id);
        if (copy > 0 && !confirmDuplicate)
        {
            throw DuplicateConfirmationRequired();
        }

        return copy;
    }

    private static PosValidationException DuplicateConfirmationRequired() => new(
        "duplicate_confirmation_required",
        "Ce ticket a peut-être déjà été imprimé. Une nouvelle impression produira un DOUBLON marqué comme tel.");

    private static Dictionary<string, string?> LoadRouting(SqliteConnection connection, SqliteTransaction tx, IEnumerable<string> productIds)
    {
        var routing = new Dictionary<string, string?>(StringComparer.Ordinal);
        using var query = connection.CreateCommand();
        query.Transaction = tx;
        query.CommandText = "SELECT station_id FROM products WHERE id = $id;";
        var id = query.Parameters.Add("$id", SqliteType.Text);
        foreach (var productId in productIds.Distinct(StringComparer.Ordinal))
        {
            id.Value = productId;
            routing[productId] = query.ExecuteScalar() as string;
        }

        return routing;
    }

    private EnqueueResult InTransaction(Func<SqliteConnection, SqliteTransaction, (IReadOnlyList<string> Ids, IReadOnlyList<string> Unrouted)> work)
    {
        IReadOnlyList<string> ids;
        IReadOnlyList<string> unrouted;
        using (var connection = database.OpenConnection())
        using (var tx = connection.BeginTransaction())
        {
            (ids, unrouted) = work(connection, tx);
            tx.Commit();
        }

        signalWorker();
        return new EnqueueResult(ids.Select(id => queue.Get(id)!).ToList(), unrouted);
    }
}
