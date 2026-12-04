using System.Globalization;
using System.Text;

namespace Pos.Core.Printing;

/// <summary>Immutable snapshot of what a ticket prints. Stored as JSON with each print job.</summary>
/// <param name="Kind">"receipt" or "station".</param>
public sealed record TicketSource(
    string Kind,
    string OrderNumber,
    DateTimeOffset OrderedAt,
    string? StationName,
    IReadOnlyList<TicketItem> Items,
    int ItemCount,
    long TotalMinor,
    string Currency,
    TicketSettlement? Settlement = null,
    TicketCashReport? CashReport = null,
    TicketPrep? Prep = null,
    bool Provisional = false);

/// <summary>
/// Phase 2.4D (doc 25): what a preparation ticket says besides its items. <see cref="Banner"/> is null for a normal round,
/// "ANNULATION" (order cancelled) or "CORRECTION" (sent units taken back); their quantities are units to NOT prepare.
/// </summary>
public sealed record TicketPrep(string? Banner, string? Place, string? Operator, int Round);

/// <summary>
/// Phase 2.4B (doc 23): a cash session closing report (Z), printed on the receipt printer. Snapshotted from the gateway's
/// session when queued; a duplicate prints the same snapshot with a DUPLICATA banner.
/// </summary>
public sealed record TicketCashReport(string Code, string Terminal, string Period, IReadOnlyList<TicketCashSection> Sections, string? Footer);

public sealed record TicketCashSection(string Title, IReadOnlyList<TicketCashRow> Rows);

/// <param name="Value">Already formatted (amount, count, name).</param>
public sealed record TicketCashRow(string Label, string Value, bool Bold = false);

public sealed record TicketItem(string Name, int Quantity, long UnitPriceMinor, long LineTotalMinor, string? Note = null);

/// <summary>
/// Phase 2.4A: how a shared order was settled, snapshotted from the gateway when the receipt is queued (a duplicate prints
/// the same snapshot). <see cref="TicketSource.TotalMinor"/> is then the net total; <see cref="GrossMinor"/> the lines' total.
/// </summary>
public sealed record TicketSettlement(
    long GrossMinor,
    string? DiscountLabel,
    long DiscountMinor,
    IReadOnlyList<TicketPayment> Payments,
    long ChangeMinor,
    long RefundedMinor,
    string? ServedBy,
    string? Place);

/// <param name="Label">e.g. "Espèces · reçu 20,000" or "Carte · Part 1 sur 3".</param>
public sealed record TicketPayment(string Label, long AmountMinor);

public enum LineAlign
{
    Left,
    Center,
    Right,
}

/// <summary>One physical printed line. Large = double width + double height (half the columns).</summary>
public readonly record struct TicketLine(string Text, LineAlign Align = LineAlign.Left, bool Bold = false, bool Large = false);

/// <summary>
/// Lays out receipts and preparation tickets into fixed-width lines for 58 mm (32 columns) or
/// 80 mm (48 columns) paper (Font A, 12×24 dots — typical ESC/POS defaults; verify per printer model).
/// </summary>
public static class TicketLayout
{
    public const string ReceiptKind = "receipt";
    public const string StationKind = "station";
    public const string BusinessName = "CAFE PROTOTYPE";

    public static readonly IReadOnlyList<int> SupportedPaperWidths = [58, 80];

    public static int Columns(int paperWidthMm) => paperWidthMm switch
    {
        58 => 32,
        80 => 48,
        _ => throw new ArgumentOutOfRangeException(nameof(paperWidthMm), paperWidthMm, "Supported paper widths: 58, 80 mm."),
    };

    /// <param name="copyNumber">0 = original; n > 0 prints a visible DUPLICATA / RÉIMPRESSION banner.</param>
    public static IReadOnlyList<TicketLine> Build(TicketSource source, int paperWidthMm, int copyNumber, TimeZoneInfo timeZone)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(timeZone);
        var columns = Columns(paperWidthMm);
        var localTime = TimeZoneInfo.ConvertTime(source.OrderedAt, timeZone)
            .ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);
        var lines = new List<TicketLine>();

        return source.Kind switch
        {
            ReceiptKind when source.CashReport is { } report => BuildCashReport(lines, report, columns, copyNumber),
            ReceiptKind => BuildReceipt(lines, source, columns, copyNumber, localTime),
            StationKind => BuildStation(lines, source, columns, copyNumber, localTime),
            _ => throw new ArgumentException($"Unknown ticket kind '{source.Kind}'.", nameof(source)),
        };
    }

    private static List<TicketLine> BuildReceipt(List<TicketLine> lines, TicketSource s, int columns, int copyNumber, string localTime)
    {
        AddWrapped(lines, BusinessName, columns / 2, LineAlign.Center, bold: true, large: true);
        lines.Add(new TicketLine(s.Provisional ? "ADDITION - NOTE PROVISOIRE" : "Ticket client - NON FISCAL", LineAlign.Center, Bold: s.Provisional));
        if (copyNumber > 0)
        {
            lines.Add(new TicketLine(string.Empty));
            lines.Add(new TicketLine($"*** DUPLICATA n°{copyNumber} ***", LineAlign.Center, Bold: true));
        }

        lines.Add(Rule(columns));
        lines.Add(Columns2("Commande", $"#{s.OrderNumber}", columns));
        lines.Add(Columns2("Date", localTime, columns));
        if (s.Settlement?.Place is { } place)
        {
            AddWrapped(lines, place, columns, LineAlign.Left);
        }

        lines.Add(Rule(columns));
        foreach (var item in s.Items)
        {
            AddColumns(lines, item.Name, Money.FormatTnd(item.LineTotalMinor), columns);
            if (item.Quantity > 1)
            {
                lines.Add(new TicketLine($"  {item.Quantity} x {Money.FormatTnd(item.UnitPriceMinor)}"));
            }
        }

        lines.Add(Rule(columns));
        if (s.Settlement is { DiscountMinor: > 0 } discounted)
        {
            lines.Add(Columns2("Sous-total", Money.FormatTnd(discounted.GrossMinor), columns));
            AddColumns(lines, discounted.DiscountLabel ?? "Remise", "-" + Money.FormatTnd(discounted.DiscountMinor), columns);
        }

        lines.Add(Columns2($"TOTAL ({CurrencyLabel(s.Currency)})", Money.FormatTnd(s.TotalMinor), columns) with { Bold = true });
        lines.Add(Columns2("Articles", s.ItemCount.ToString(CultureInfo.InvariantCulture), columns));
        lines.Add(Rule(columns));
        if (s.Settlement is { } settled)
        {
            foreach (var payment in settled.Payments)
            {
                AddColumns(lines, payment.Label, Money.FormatTnd(payment.AmountMinor), columns);
            }

            if (settled.ChangeMinor > 0)
            {
                lines.Add(Columns2("Rendu", Money.FormatTnd(settled.ChangeMinor), columns));
            }

            if (settled.RefundedMinor > 0)
            {
                lines.Add(Columns2("Remboursé", "-" + Money.FormatTnd(settled.RefundedMinor), columns));
            }

            if (settled.ServedBy is not null)
            {
                AddWrapped(lines, $"Servi par {settled.ServedBy}", columns, LineAlign.Left);
            }

            lines.Add(Rule(columns));
        }

        if (s.Provisional)
        {
            AddWrapped(lines, "Note provisoire - ne vaut pas ticket de caisse", columns, LineAlign.Center, bold: true);
        }

        lines.Add(new TicketLine("Merci de votre visite", LineAlign.Center));
        AddWrapped(lines, "Document de test sans valeur fiscale", columns, LineAlign.Center);
        return lines;
    }

    private static List<TicketLine> BuildCashReport(List<TicketLine> lines, TicketCashReport r, int columns, int copyNumber)
    {
        AddWrapped(lines, BusinessName, columns / 2, LineAlign.Center, bold: true, large: true);
        lines.Add(new TicketLine("RAPPORT DE CLOTURE", LineAlign.Center, Bold: true));
        lines.Add(new TicketLine(r.Code, LineAlign.Center, Bold: true));
        if (copyNumber > 0)
        {
            lines.Add(new TicketLine(string.Empty));
            lines.Add(new TicketLine($"*** DUPLICATA n°{copyNumber} ***", LineAlign.Center, Bold: true));
        }

        lines.Add(Rule(columns));
        AddWrapped(lines, r.Terminal, columns, LineAlign.Left);
        AddWrapped(lines, r.Period, columns, LineAlign.Left);
        foreach (var section in r.Sections)
        {
            lines.Add(Rule(columns));
            lines.Add(new TicketLine(section.Title.ToUpperInvariant(), Bold: true));
            foreach (var row in section.Rows)
            {
                var wrapped = Wrap(row.Label, columns - row.Value.Length - 1);
                lines.Add(new TicketLine(wrapped[0].PadRight(columns - row.Value.Length) + row.Value, Bold: row.Bold));
                foreach (var rest in wrapped.Skip(1))
                {
                    lines.Add(new TicketLine(rest, Bold: row.Bold));
                }
            }
        }

        lines.Add(Rule(columns));
        if (r.Footer is not null)
        {
            AddWrapped(lines, r.Footer, columns, LineAlign.Center);
        }

        AddWrapped(lines, "Document de test sans valeur fiscale", columns, LineAlign.Center);
        return lines;
    }

    private static List<TicketLine> BuildStation(List<TicketLine> lines, TicketSource s, int columns, int copyNumber, string localTime)
    {
        var largeColumns = columns / 2;
        AddWrapped(lines, (s.StationName ?? "PREPARATION").ToUpperInvariant(), largeColumns, LineAlign.Center, bold: true, large: true);
        if (copyNumber > 0)
        {
            // Kitchen staff must not prepare twice: make the duplicate impossible to miss.
            AddWrapped(lines, $"REIMPRESSION n°{copyNumber}", largeColumns, LineAlign.Center, bold: true, large: true);
            AddWrapped(lines, "Ne pas preparer en double", columns, LineAlign.Center, bold: true);
        }

        var prep = s.Prep;
        if (prep?.Banner is { } banner)
        {
            // A cancellation or correction must never be read as an order to prepare.
            var heading = $"*** {banner} ***";
            AddWrapped(lines, heading.Length <= largeColumns ? heading : banner, largeColumns, LineAlign.Center, bold: true, large: true); // one line, even on 58 mm
            AddWrapped(lines, banner == "ANNULATION" ? "Ne pas preparer / arreter" : "Retirer les quantites ci-dessous", columns, LineAlign.Center, bold: true);
        }

        lines.Add(new TicketLine($"Commande #{s.OrderNumber}", LineAlign.Center, Bold: true));
        if (prep?.Place is { } place)
        {
            AddWrapped(lines, place, largeColumns, LineAlign.Center, bold: true, large: true);
        }

        lines.Add(new TicketLine(prep is { Round: > 1, Banner: null } ? $"{localTime} - suite {prep.Round.ToString(CultureInfo.InvariantCulture)}" : localTime, LineAlign.Center));
        if (prep?.Operator is { } who)
        {
            AddWrapped(lines, $"Par : {who}", columns, LineAlign.Center);
        }

        lines.Add(Rule(columns));
        foreach (var item in s.Items)
        {
            var prefix = prep?.Banner is null ? $"{item.Quantity} x " : $"-{item.Quantity} x ";
            var wrapped = Wrap(item.Name, largeColumns - prefix.Length);
            for (var i = 0; i < wrapped.Count; i++)
            {
                var lead = i == 0 ? prefix : new string(' ', prefix.Length);
                lines.Add(new TicketLine(lead + wrapped[i], Bold: true, Large: true));
            }

            if (!string.IsNullOrWhiteSpace(item.Note))
            {
                foreach (var part in Wrap("> " + item.Note.Trim(), columns - 2))
                {
                    lines.Add(new TicketLine("  " + part, Bold: true));
                }
            }
        }

        lines.Add(Rule(columns));
        lines.Add(new TicketLine($"Articles : {s.ItemCount.ToString(CultureInfo.InvariantCulture)}"));
        return lines;
    }

    /// <summary>A short page proving a printer prints readable text (settings and setup "Tester").</summary>
    public static IReadOnlyList<TicketLine> TestPage(string printerName, string? destinationName, int paperWidthMm, DateTimeOffset localNow)
    {
        var columns = Columns(paperWidthMm);
        return
        [
            new("TEST", LineAlign.Center, Bold: true, Large: true),
            new("Impression de test", LineAlign.Center, Bold: true),
            new(new string('-', columns)),
            new($"Imprimante : {printerName}"),
            new($"Destination : {destinationName ?? "-"}"),
            new($"Papier : {paperWidthMm} mm ({columns} colonnes)"),
            new($"Date : {localNow.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture)}"),
            new("Accents : é è à ç ô ù €"),
            new(new string('-', columns)),
            new("Si ce ticket est lisible,", LineAlign.Center),
            new("l'imprimante est prête.", LineAlign.Center),
        ];
    }

    private static string CurrencyLabel(string currency) => currency == "TND" ? "DT" : currency;

    private static TicketLine Rule(int columns) => new(new string('-', columns));

    /// <summary>Left text and right-aligned value on one line (left truncated if necessary).</summary>
    private static TicketLine Columns2(string left, string right, int columns)
    {
        var space = columns - right.Length - 1;
        var l = left.Length > space ? left[..space] : left;
        return new TicketLine(l.PadRight(space + 1) + right);
    }

    /// <summary>Left text wraps; the value is printed on the first line.</summary>
    private static void AddColumns(List<TicketLine> lines, string left, string right, int columns)
    {
        var wrapped = Wrap(left, columns - right.Length - 1);
        lines.Add(new TicketLine(wrapped[0].PadRight(columns - right.Length) + right));
        foreach (var rest in wrapped.Skip(1))
        {
            lines.Add(new TicketLine(rest));
        }
    }

    private static void AddWrapped(List<TicketLine> lines, string text, int width, LineAlign align, bool bold = false, bool large = false)
    {
        foreach (var part in Wrap(text, width))
        {
            lines.Add(new TicketLine(part, align, bold, large));
        }
    }

    /// <summary>Word wrap; words longer than the width are hard-split.</summary>
    internal static IReadOnlyList<string> Wrap(string text, int width)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(width, 1);
        var result = new List<string>();
        var current = new StringBuilder();
        foreach (var word in text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var remaining = word;
            while (remaining.Length > 0)
            {
                var needed = current.Length == 0 ? remaining.Length : current.Length + 1 + remaining.Length;
                if (needed <= width)
                {
                    if (current.Length > 0)
                    {
                        current.Append(' ');
                    }

                    current.Append(remaining);
                    remaining = string.Empty;
                }
                else if (current.Length > 0)
                {
                    result.Add(current.ToString());
                    current.Clear();
                }
                else
                {
                    result.Add(remaining[..width]);
                    remaining = remaining[width..];
                }
            }
        }

        if (current.Length > 0 || result.Count == 0)
        {
            result.Add(current.ToString());
        }

        return result;
    }
}
