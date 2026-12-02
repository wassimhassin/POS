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

        var columns = TicketLayout.Columns(paperWidthMm);
        var now = TimeZoneInfo.ConvertTime(_time.GetUtcNow(), _timeZone).ToString("dd/MM/yyyy HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        IReadOnlyList<TicketLine> lines =
        [
            new("TEST", LineAlign.Center, Bold: true, Large: true),
            new("Impression de test", LineAlign.Center, Bold: true),
            new(new string('-', columns)),
            new($"Imprimante : {printerName}"),
            new($"Destination : {destinationName ?? "-"}"),
            new($"Papier : {paperWidthMm} mm ({columns} colonnes)"),
            new($"Date : {now}"),
            new("Accents : é è à ç ô ù €"),
            new(new string('-', columns)),
            new("Si ce ticket est lisible,", LineAlign.Center),
            new("l'imprimante est prête.", LineAlign.Center),
        ];
        return printers.PrintRaw(printerName, "Test d'impression", TicketRenderer.ToEscPos(lines));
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
