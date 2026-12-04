using System.Globalization;
using System.Net.Sockets;

namespace Pos.Core.Printing;

/// <summary>
/// Phase 2.4D (doc 25): where and how a job prints. <see cref="Address"/> is one of
/// <list type="bullet">
/// <item><c>tcp://192.168.1.41:9100</c>: a network printer driven in raw ESC/POS (port 9100);</item>
/// <item><c>port:USB001</c>: the Windows printer installed on that port (the design's "Port USB");</item>
/// <item><c>bt:00:1B:7F:3A:22:C1</c>: a Bluetooth printer (not driven directly, see <see cref="CompositePrinter"/>);</item>
/// <item>anything else: a Windows printer name (Phase 1.2 configuration).</item>
/// </list>
/// Stored as one string (<see cref="Format"/>) so a till keeps its receipt printer in its existing settings row.
/// </summary>
public sealed record PrinterTarget(string Address, int Copies = 1, bool Cut = true)
{
    public const int MaxCopies = 3;
    private const string OptionsMark = "#";

    public static string Format(string address, int copies, bool cut) =>
        copies == 1 && cut ? address : $"{address}{OptionsMark}copies={Math.Clamp(copies, 1, MaxCopies).ToString(CultureInfo.InvariantCulture)};cut={(cut ? 1 : 0)}";

    public static PrinterTarget Parse(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var mark = value.LastIndexOf(OptionsMark, StringComparison.Ordinal);
        if (mark < 0 || !value[(mark + 1)..].StartsWith("copies=", StringComparison.Ordinal))
        {
            return new PrinterTarget(value);
        }

        var copies = 1;
        var cut = true;
        foreach (var part in value[(mark + 1)..].Split(';'))
        {
            if (part.StartsWith("copies=", StringComparison.Ordinal) && int.TryParse(part[7..], NumberStyles.None, CultureInfo.InvariantCulture, out var c))
            {
                copies = Math.Clamp(c, 1, MaxCopies);
            }
            else if (part == "cut=0")
            {
                cut = false;
            }
        }

        return new PrinterTarget(value[..mark], copies, cut);
    }

    /// <summary>"192.168.1.41", 9100 → <c>tcp://192.168.1.41:9100</c>.</summary>
    public static string Network(string host, int port) => $"tcp://{host}:{port.ToString(CultureInfo.InvariantCulture)}";
}

/// <summary>
/// Routes an attempt by address: raw TCP for network printers, the Windows spooler otherwise (by name, or by the port a
/// printer is installed on). Never throws, like every <see cref="IPrinterGateway"/>.
/// </summary>
public sealed class CompositePrinter(IPrinterGateway spooler, TimeSpan? connectTimeout = null) : IPrinterGateway
{
    private readonly TimeSpan _connectTimeout = connectTimeout ?? TimeSpan.FromSeconds(3);

    public IReadOnlyList<PrinterInfo> ListPrinters() => spooler.ListPrinters();

    public PrintAttemptResult PrintRaw(string printerName, string documentName, byte[] data)
    {
        ArgumentNullException.ThrowIfNull(printerName);
        if (printerName.StartsWith("tcp://", StringComparison.Ordinal))
        {
            return TryEndpoint(printerName, out var host, out var port)
                ? SendTcp(host, port, data)
                : PrintAttemptResult.NotSent("Adresse réseau d'imprimante invalide.");
        }

        if (printerName.StartsWith("port:", StringComparison.Ordinal))
        {
            var port = printerName[5..];
            var installed = spooler.ListPrinters().FirstOrDefault(p => string.Equals(p.PortName, port, StringComparison.OrdinalIgnoreCase));
            return installed is null
                ? PrintAttemptResult.NotSent($"Aucune imprimante Windows n'est installée sur le port {port}.")
                : spooler.PrintRaw(installed.Name, documentName, data);
        }

        if (printerName.StartsWith("bt:", StringComparison.Ordinal))
        {
            return PrintAttemptResult.NotSent(
                "Imprimante Bluetooth : appairez-la dans Windows puis indiquez son port (connexion USB) pour l'utiliser.");
        }

        return spooler.PrintRaw(printerName, documentName, data);
    }

    /// <summary>Checks that a network printer accepts a connection (diagnostics); nothing is printed.</summary>
    public string? Probe(string address)
    {
        if (!address.StartsWith("tcp://", StringComparison.Ordinal))
        {
            return null;
        }

        if (!TryEndpoint(address, out var host, out var port))
        {
            return "Adresse réseau d'imprimante invalide.";
        }

        try
        {
            using var client = new TcpClient();
            return client.ConnectAsync(host, port).Wait(_connectTimeout) ? null : $"{host}:{port} ne répond pas.";
        }
#pragma warning disable CA1031 // diagnostics: any failure is reported, never thrown
        catch (Exception ex)
#pragma warning restore CA1031
        {
            return $"{host}:{port} injoignable ({(ex.InnerException ?? ex).Message}).";
        }
    }

    internal static bool TryEndpoint(string address, out string host, out int port)
    {
        host = string.Empty;
        port = 0;
        var rest = address["tcp://".Length..];
        var colon = rest.LastIndexOf(':');
        if (colon <= 0 || !int.TryParse(rest[(colon + 1)..], NumberStyles.None, CultureInfo.InvariantCulture, out port) || port is < 1 or > 65535)
        {
            return false;
        }

        host = rest[..colon];
        return true;
    }

    private PrintAttemptResult SendTcp(string host, int port, byte[] data)
    {
        using var client = new TcpClient { SendTimeout = 5000, NoDelay = true };
        try
        {
            if (!client.ConnectAsync(host, port).Wait(_connectTimeout))
            {
                return PrintAttemptResult.NotSent($"{host}:{port} ne répond pas.");
            }
        }
#pragma warning disable CA1031 // not connected: nothing reached the printer
        catch (Exception ex)
#pragma warning restore CA1031
        {
            return PrintAttemptResult.NotSent($"{host}:{port} injoignable ({(ex.InnerException ?? ex).Message}).");
        }

        try
        {
            using var stream = client.GetStream();
            stream.Write(data);
            stream.Flush();
            client.Client.Shutdown(SocketShutdown.Send);
            return new PrintAttemptResult(PrintOutcome.Sent);
        }
#pragma warning disable CA1031 // connected: part of the ticket may have printed
        catch (Exception ex)
#pragma warning restore CA1031
        {
            return PrintAttemptResult.Uncertain($"Envoi interrompu vers {host}:{port} ({ex.Message}).");
        }
    }
}
