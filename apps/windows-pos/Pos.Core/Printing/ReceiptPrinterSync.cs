using Pos.Core.Gateway;

namespace Pos.Core.Printing;

/// <summary>
/// Phase 2.4D (doc 25): a till prints its customer tickets (receipts, provisional bills, cash reports) itself. Once the
/// branch registry names a ticket printer for this till (its own USB / Bluetooth printer, or a network one), the till's
/// receipt destination follows it. Without one, the local configuration (setup wizard) is left as it is.
/// </summary>
public static class ReceiptPrinterSync
{
    /// <summary>Returns the receipt target now in use when it changed, otherwise null.</summary>
    public static string? Apply(PrintSettingsRepository settings, PrintersSnapshot snapshot, string terminalId)
    {
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(snapshot);
        var current = settings.ListDestinations().Single(d => d.Id == PrintSettingsRepository.ReceiptDestinationId);
        var mine = snapshot.Printers
            .Where(p => p.Enabled && p.Destinations.Contains(PrinterDestinations.Ticket))
            .OrderByDescending(p => p.HostTerminalId == terminalId)
            .FirstOrDefault(p => p.HostTerminalId == terminalId || p.Connection == PrinterConnections.Lan);
        if (mine is null)
        {
            // A printer this till took from the registry and that is gone (removed, disabled): tickets wait, with an alert.
            return current.PrinterName is { } name && IsRegistryTarget(name)
                ? Update(settings, null, current.PaperWidthMm)
                : null;
        }

        var target = PrinterTarget.Format(Address(mine), mine.Copies, mine.Cut);
        return target == current.PrinterName && mine.PaperWidthMm == current.PaperWidthMm ? null : Update(settings, target, mine.PaperWidthMm);
    }

    public static string Address(BranchPrinter printer) => printer.Connection switch
    {
        PrinterConnections.Usb => "port:" + printer.Address,
        PrinterConnections.Bluetooth => "bt:" + printer.Address,
        _ => PrinterTarget.Network(printer.Address, printer.Port ?? 9100),
    };

    private static bool IsRegistryTarget(string name) =>
        name.StartsWith("tcp://", StringComparison.Ordinal) || name.StartsWith("port:", StringComparison.Ordinal) || name.StartsWith("bt:", StringComparison.Ordinal);

    private static string Update(PrintSettingsRepository settings, string? target, int width)
    {
        settings.UpdateDestination(PrintSettingsRepository.ReceiptDestinationId, target, width);
        return target ?? "";
    }
}
