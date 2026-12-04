using System.Net;
using System.Net.Sockets;
using Pos.Core.Gateway;
using Pos.Core.Printing;

namespace Pos.Core.Tests;

/// <summary>Phase 2.4D (doc 25): preparation ticket layout, printer targets, network printing, provisional bill, ticket printer mapping.</summary>
public sealed class PrepPrintingTests
{
    private static TicketSource Station(string? banner, int round, params TicketItem[] items) =>
        new(TicketLayout.StationKind, "042", new DateTimeOffset(2026, 12, 4, 12, 30, 0, TimeSpan.Zero), "Cuisine", items, items.Sum(i => i.Quantity),
            0, "TND", Prep: new TicketPrep(banner, "Table 7 · Terrasse · 4 couv.", "Sami", round));

    [Fact]
    public void Preparation_ticket_shows_place_round_operator_quantities_and_notes()
    {
        var text = TicketRenderer.ToText(TicketLayout.Build(Station(null, 2, new TicketItem("Pizza margherita", 2, 0, 0, "Sans oignon")), 80, 0, TimeZoneInfo.Utc), 80);
        var dense = text.Replace(" ", "", StringComparison.Ordinal); // large lines are letter-spaced in the text preview
        Assert.Contains("Commande #042", text, StringComparison.Ordinal);
        Assert.Contains("Table7·Terrasse·4", dense, StringComparison.Ordinal);
        Assert.Contains("suite 2", text, StringComparison.Ordinal);
        Assert.Contains("Par : Sami", text, StringComparison.Ordinal);
        Assert.Contains("2xPizzamargherita", dense, StringComparison.Ordinal);
        Assert.Contains("> Sans oignon", text, StringComparison.Ordinal);
        Assert.DoesNotContain("***", text, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("ANNULATION", "Ne pas preparer")]
    [InlineData("CORRECTION", "Retirer les quantites")]
    public void Cancellation_and_correction_tickets_cannot_be_read_as_orders(string banner, string instruction)
    {
        foreach (var width in TicketLayout.SupportedPaperWidths)
        {
            var text = TicketRenderer.ToText(TicketLayout.Build(Station(banner, 1, new TicketItem("Café express", 1, 0, 0)), width, 0, TimeZoneInfo.Utc), width);
            var dense = text.Replace(" ", "", StringComparison.Ordinal);
            Assert.Contains(width == 80 ? $"\n***{banner}***\n" : $"\n{banner}\n", dense, StringComparison.Ordinal); // never split
            Assert.Contains(instruction, text, StringComparison.Ordinal);
            Assert.Contains("-1xCafé", dense, StringComparison.Ordinal);
            Assert.DoesNotContain("suite", text, StringComparison.Ordinal);
            Assert.All(text.Split('\n'), l => Assert.True(l.Length <= TicketLayout.Columns(width), l));
        }
    }

    [Fact]
    public void Targets_round_trip_and_clamp()
    {
        Assert.Equal("tcp://192.168.1.40:9100", PrinterTarget.Format("tcp://192.168.1.40:9100", 1, true));
        var parsed = PrinterTarget.Parse(PrinterTarget.Format("port:USB001", 2, false));
        Assert.Equal(new PrinterTarget("port:USB001", 2, false), parsed);
        Assert.Equal(3, PrinterTarget.Parse("EPSON TM#copies=9;cut=1").Copies);
        Assert.Equal(new PrinterTarget("Imprimante #2"), PrinterTarget.Parse("Imprimante #2"));
    }

    [Fact]
    public void Cut_is_optional_in_esc_pos()
    {
        IReadOnlyList<TicketLine> lines = [new("x")];
        var cut = TicketRenderer.ToEscPos(lines);
        var noCut = TicketRenderer.ToEscPos(lines, cut: false);
        Assert.True(cut.Length > noCut.Length);
        Assert.Equal(noCut, cut[..noCut.Length]);
    }

    [Fact]
    public async Task Network_printers_get_raw_bytes_and_unreachable_ones_are_not_sent()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var received = Task.Run(async () =>
        {
            using var client = await listener.AcceptTcpClientAsync();
            using var buffer = new MemoryStream();
            await client.GetStream().CopyToAsync(buffer);
            return buffer.ToArray();
        });
        var spooler = new FakePrinterGateway();
        var printer = new CompositePrinter(spooler, TimeSpan.FromSeconds(3));
        var result = printer.PrintRaw(PrinterTarget.Network("127.0.0.1", port), "t", [1, 2, 3]);
        Assert.Equal(PrintOutcome.Sent, result.Outcome);
        Assert.Equal(new byte[] { 1, 2, 3 }, await received.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Null(printer.Probe(PrinterTarget.Network("127.0.0.1", port)));
        listener.Stop();

        Assert.Equal(PrintOutcome.NotSent, printer.PrintRaw(PrinterTarget.Network("127.0.0.1", port), "t", [1]).Outcome);
        Assert.NotNull(printer.Probe(PrinterTarget.Network("127.0.0.1", port)));
        Assert.Equal(PrintOutcome.NotSent, printer.PrintRaw("tcp://nowhere", "t", [1]).Outcome);
        Assert.Equal(PrintOutcome.NotSent, printer.PrintRaw("bt:00:1B:7F:3A:22:C1", "t", [1]).Outcome);
        Assert.Empty(spooler.Printed);

        // A USB port resolves to the Windows printer installed on it; a plain name goes to the spooler as before.
        Assert.Equal(PrintOutcome.Sent, printer.PrintRaw("port:usb002", "t", [9]).Outcome);
        Assert.Equal("Thermal 58", spooler.Printed.Single().Printer);
        Assert.Equal(PrintOutcome.NotSent, printer.PrintRaw("port:USB009", "t", [9]).Outcome);
    }

    [Fact]
    public void Provisional_bill_is_marked_and_never_turns_the_receipt_into_a_duplicate()
    {
        using var f = new PrintFixture();
        var order = new SharedOrder(Guid.NewGuid().ToString("D"), 12, null, SharedOrderStatus.Submitted, 3,
            [new SharedOrderLine("p-pizza", "Pizza margherita", 14_000, 2, 28_000, "kitchen", 2)], 2, 28_000, "TND", "Caisse", "Caisse",
            "2026-12-04T12:00:00Z", "2026-12-04T12:00:00Z", "2026-12-04T12:01:00Z", "Caisse", NetMinor: 28_000, DueMinor: 28_000);
        f.Service.EnqueueProvisionalBill(order);
        f.Service.EnqueueProvisionalBill(order); // asked again: no confirmation needed
        var jobs = f.Queue.ListRecent(10);
        Assert.Equal(2, jobs.Count);
        var text = f.Service.Preview(jobs[0].Id).Text;
        Assert.Contains("NOTE PROVISOIRE", text, StringComparison.Ordinal);
        Assert.Contains("ne vaut pas ticket de caisse", text, StringComparison.Ordinal);
        Assert.Contains("28,000", text, StringComparison.Ordinal);
        Assert.All(jobs, j => Assert.Equal(0, j.CopyNumber));

        Assert.Equal(0, PrintQueueCopy(f, order.Id));
        Assert.Throws<PosValidationException>(() => f.Service.EnqueueProvisionalBill(order with { Status = SharedOrderStatus.Cancelled }));
    }

    private static int PrintQueueCopy(PrintFixture f, string orderId)
    {
        using var connection = f.Test.Database.OpenConnection();
        using var tx = connection.BeginTransaction();
        return PrintQueue.NextCopyNumber(connection, tx, orderId, TicketLayout.ReceiptKind, PrintSettingsRepository.ReceiptDestinationId);
    }

    private static BranchPrinter Registry(string id, string conn, string address, string? host, bool enabled = true, params string[] dests) =>
        new(id, id, null, conn, address, conn == PrinterConnections.Lan ? 9100 : null, dests, enabled, 58, 2, false, host, null, 1, "unknown", null, null);

    [Fact]
    public void Ticket_printer_follows_the_registry_for_this_till_only()
    {
        using var f = new PrintFixture();
        f.Settings.UpdateDestination(PrintSettingsRepository.ReceiptDestinationId, "Thermal 80", 80);
        var other = Registry("a", PrinterConnections.Usb, "USB001", "other-till", true, PrinterDestinations.Ticket);
        Assert.Null(ReceiptPrinterSync.Apply(f.Settings, new PrintersSnapshot(1, [other], []), "me"));
        Assert.Equal("Thermal 80", Receipt(f).PrinterName); // the setup wizard's choice stays

        var mine = Registry("b", PrinterConnections.Usb, "USB002", "me", true, PrinterDestinations.Ticket, PrinterDestinations.Bar);
        Assert.Equal("port:USB002#copies=2;cut=0", ReceiptPrinterSync.Apply(f.Settings, new PrintersSnapshot(2, [other, mine], []), "me"));
        Assert.Equal((58, "port:USB002#copies=2;cut=0"), (Receipt(f).PaperWidthMm, Receipt(f).PrinterName));
        Assert.Null(ReceiptPrinterSync.Apply(f.Settings, new PrintersSnapshot(3, [other, mine], []), "me")); // unchanged

        // Disabled in the registry: tickets wait (alert) instead of going to a printer that was switched off.
        Assert.Equal("", ReceiptPrinterSync.Apply(f.Settings, new PrintersSnapshot(4, [mine with { Enabled = false }], []), "me"));
        Assert.Null(Receipt(f).PrinterName);
    }

    private static PrintDestination Receipt(PrintFixture f) => f.Settings.ListDestinations().Single(d => d.Id == PrintSettingsRepository.ReceiptDestinationId);
}
