using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Pos.Core;
using Pos.Core.Bridge;
using Pos.Core.Catalog;
using Pos.Core.Gateway;
using Pos.Core.Orders;
using Pos.Core.Printing;
using Pos.Core.Setup;

namespace Pos.Gateway.Tests;

/// <summary>
/// Phase 2.3 (doc 21): pairing from the setup wizard. The first till pairs with the gateway of its own PC through the
/// loopback interface (no code to type); further tills use a one-time code issued from a paired till, and only send it to
/// a gateway that first proves it knows the code for the certificate actually presented.
/// </summary>
public sealed class GatewayPairingTests : IAsyncLifetime
{
    private readonly GatewayProcess _gateway = new();
    private readonly List<SimTerminal> _terminals = [];

    public Task InitializeAsync() => _gateway.StartAsync();

    public async Task DisposeAsync()
    {
        foreach (var t in _terminals)
        {
            await t.DisposeAsync();
        }

        await _gateway.DisposeAsync();
    }

    private SimTerminal Terminal()
    {
        var t = SimTerminal.Create();
        _terminals.Add(t);
        return t;
    }

    /// <summary>
    /// The wizard's probe (4 s per attempt) repeated every 3 s like the wizard does: a cold gateway's first TLS answer can
    /// exceed one attempt when many test gateways start at once. The expected state is unchanged.
    /// </summary>
    internal static async Task<LocalGatewayState> ProbeAsync(SetupService setup)
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            var state = await setup.LocalGatewayAsync();
            if (state.State != "absent" || DateTime.UtcNow > deadline)
            {
                return state;
            }

            await Task.Delay(500);
        }
    }

    internal static SetupService Setup(SimTerminal terminal, int port, string mode = PosModes.Business) =>
        new(terminal.Database, terminal.Client, new SetupOptions(mode, port, null, "test"), NullLogger<SetupService>.Instance);

    [Fact]
    public async Task First_till_pairs_over_loopback_then_further_tills_pair_with_a_proof_verified_code()
    {
        var main = Terminal();
        var mainSetup = Setup(main, _gateway.Port);
        var local = await GatewayPairingTests.ProbeAsync(mainSetup);
        Assert.Equal("ready", local.State);
        Assert.Equal(_gateway.Fingerprint, local.Fingerprint);

        var registered = await mainSetup.RegisterMainAsync("Caisse 1");
        Assert.Equal(("Caisse 1", SetupService.RoleMain, GatewayProcess.BranchName), (registered.TerminalName, registered.Role, registered.BranchName));
        main.Start();
        await main.WaitConnectedAsync();
        Assert.False(mainSetup.State().Completed);
        mainSetup.Complete();
        Assert.True(mainSetup.State().Completed);

        // The loopback shortcut closes as soon as one till is paired.
        var second = Terminal();
        var secondSetup = Setup(second, _gateway.Port);
        Assert.Equal("terminals_exist", (await Assert.ThrowsAsync<PosValidationException>(() => secondSetup.RegisterMainAsync("Intrus"))).Code);

        // A code from the paired till ("Ajouter une caisse").
        var issued = await main.Client.IssueEnrollmentCodeAsync("Caisse 2");
        Assert.Equal(_gateway.Fingerprint, issued.Fingerprint);

        // A wrong code: the gateway cannot prove it, nothing is sent, nothing is consumed.
        var wrong = await Assert.ThrowsAsync<PosValidationException>(() => secondSetup.PairSecondaryAsync(_gateway.Url, "ABCDEFGHJKMNPQRSTVWX"));
        Assert.Equal("gateway_unverified", wrong.Code);
        Assert.Null(second.Store.GetLink());
        Assert.Equal(1, _gateway.Count("SELECT COUNT(*) FROM enrollment_codes WHERE used_at IS NULL"));

        var paired = await secondSetup.PairSecondaryAsync(_gateway.Url.TrimEnd('/'), issued.Code.ToLowerInvariant());
        Assert.Equal(("Caisse 2", SetupService.RoleSecondary), (paired.TerminalName, paired.Role));
        Assert.Equal(_gateway.Fingerprint, second.Store.GetLink()!.CertificateSha256); // pinned without typing it
        second.Start();
        await second.WaitConnectedAsync();

        var status = await second.Client.BranchStatusAsync();
        Assert.Equal((GatewayProcess.BranchName, 2, false), (status.BranchName, status.ActiveTerminals, status.CloudLinked));
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM enrollment_codes WHERE used_at IS NULL"));
    }

    [Fact]
    public async Task A_till_never_sends_its_code_to_a_gateway_that_cannot_prove_it()
    {
        // Gateway A issues the code; the till is pointed at gateway B (an impostor with its own certificate and codes).
        await using var impostor = new GatewayProcess();
        await impostor.StartAsync();
        impostor.Enroll("Leurre");
        var (code, _) = _gateway.Enroll("Caisse 2");

        var till = Terminal();
        var refused = await Assert.ThrowsAsync<PosValidationException>(() => Setup(till, _gateway.Port).PairSecondaryAsync(impostor.Url, code));
        Assert.Equal("gateway_unverified", refused.Code);
        Assert.Equal(0, impostor.Count("SELECT COUNT(*) FROM terminals"));
        Assert.Equal(0, impostor.Count("SELECT COUNT(*) FROM enrollment_codes WHERE used_at IS NOT NULL"));
        Assert.Null(till.Store.GetLink());

        // The proof endpoint validates its nonce and reveals nothing but the branch name and opaque proofs.
        using var http = RawGateway.Http(_gateway);
        Assert.Equal(HttpStatusCode.BadRequest, (await http.PostAsJsonAsync("v1/enroll/proof", new { nonce = "short" })).StatusCode);
        var body = await (await http.PostAsJsonAsync("v1/enroll/proof", new { nonce = new string('a', 43) })).Content.ReadAsStringAsync();
        Assert.DoesNotContain(GatewayProtocol.NormalizeCode(code), body, StringComparison.Ordinal);
        Assert.DoesNotContain(GatewayProtocol.CodeHash(code), body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Business_mode_blocks_sales_until_the_till_is_set_up_and_its_staff_verified()
    {
        var till = Terminal();
        var setup = Setup(till, _gateway.Port);
        var dispatcher = Dispatcher(till, setup);

        string Send(string type, object payload) => dispatcher.Handle(JsonSerializer.Serialize(new { v = 1, id = "r1", type, payload }));
        static string? Code(string json) =>
            JsonDocument.Parse(json).RootElement.TryGetProperty("error", out var e) ? e.GetProperty("code").GetString() : null;

        var sale = new { orderId = (string?)null, lines = new[] { new { productId = "p-espresso", quantity = 1 } } };
        Assert.Equal("terminal_locked", Code(Send("draft.save", sale)));
        Assert.Equal("terminal_locked", Code(Send("print.receipt", new { orderId = Wait.NewId(), confirmDuplicate = false })));
        Assert.Equal("terminal_locked", Code(Send("shared.create", new { operationId = Wait.NewId(), label = (string?)null })));
        Assert.Null(Code(Send("print.destinations.update", new { id = "receipt", printerName = (string?)null, paperWidthMm = 80 }))); // a wizard step
        Assert.Null(Code(Send("products.list", new { })));
        Assert.Equal("not_paired", Code(Send("setup.complete", new { })));

        await setup.RegisterMainAsync("Caisse 1");
        Assert.Equal("terminal_locked", Code(Send("draft.save", sale))); // paired, not set up
        Assert.Null(Code(Send("setup.complete", new { })));
        Assert.Equal("terminal_locked", Code(Send("draft.save", sale))); // gateway not heard since start: staff unknown

        till.Start();
        await till.WaitConnectedAsync();
        await till.WaitUntilAsync(() => till.Client.StaffRequired == false, "staff status received");
        Assert.Null(Code(Send("draft.save", sale))); // the branch has no staff: no PIN to ask for

        // Development mode (developer workstation, no installer key): never blocked.
        var dev = Terminal();
        var devDispatcher = Dispatcher(dev, Setup(dev, _gateway.Port, PosModes.Development));
        Assert.Null(Code(devDispatcher.Handle(JsonSerializer.Serialize(new { v = 1, id = "r2", type = "draft.save", payload = sale }))));
    }

    private static BridgeDispatcher Dispatcher(SimTerminal till, SetupService setup)
    {
        var drafts = new DraftOrderRepository(till.Database);
        var queue = new PrintQueue(till.Database, NullLogger<PrintQueue>.Instance);
        var printing = new PrintService(till.Database, drafts, new PrintSettingsRepository(till.Database), queue, new NoPrinters(), () => { });
        return new BridgeDispatcher(new ProductRepository(till.Database), drafts, printing, NullLoggerFactory.Instance, till.Client, setup);
    }

    private sealed class NoPrinters : IPrinterGateway
    {
        public IReadOnlyList<PrinterInfo> ListPrinters() => [];

        public PrintAttemptResult PrintRaw(string printerName, string documentName, byte[] data) => PrintAttemptResult.NotSent("none");
    }
}

/// <summary>Phase 2.3: an unconfigured gateway (fresh installation) serves only the setup routes, on the loopback interface.</summary>
public sealed class GatewaySetupModeTests : IAsyncLifetime
{
    private readonly GatewayProcess _gateway = new(initialize: false);
    private SimTerminal? _till;

    public Task InitializeAsync() => _gateway.StartAsync();

    public async Task DisposeAsync()
    {
        if (_till is not null)
        {
            await _till.DisposeAsync();
        }

        await _gateway.DisposeAsync();
    }

    [Fact]
    public async Task Setup_mode_answers_the_wizard_only_and_reports_activation_failures_clearly()
    {
        _till = SimTerminal.Create();
        var setup = GatewayPairingTests.Setup(_till, _gateway.Port);
        var local = await GatewayPairingTests.ProbeAsync(setup);
        Assert.Equal(("setup", _gateway.Fingerprint), (local.State, local.Fingerprint));

        using var http = RawGateway.Http(_gateway);
        Assert.Equal(HttpStatusCode.NotFound, (await http.PostAsJsonAsync("v1/enroll/proof", new { nonce = new string('a', 43) })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await http.PostAsJsonAsync("v1/local/enrollments", new { name = "Caisse 1" })).StatusCode);
        Assert.Equal("gateway_not_ready", (await Assert.ThrowsAsync<PosValidationException>(() => setup.RegisterMainAsync("Caisse 1"))).Code);

        Assert.Equal("invalid_code", (await Assert.ThrowsAsync<PosValidationException>(() => setup.ActivateLocalGatewayAsync("https://127.0.0.1:1", "ABC", null))).Code);
        Assert.Equal("invalid_url", (await Assert.ThrowsAsync<PosValidationException>(() => setup.ActivateLocalGatewayAsync("http://cloud.example", "ABCDEFGHJKMNPQRSTVWX", null))).Code);
        var unreachable = await Assert.ThrowsAsync<PosValidationException>(() => setup.ActivateLocalGatewayAsync("https://127.0.0.1:1", "ABCDEFGHJKMNPQRSTVWX", null));
        Assert.Equal("cloud_unreachable", unreachable.Code);

        // Still unconfigured, also after a restart (power cut during installation).
        await _gateway.KillAsync();
        await _gateway.StartAsync();
        Assert.Equal("setup", (await GatewayPairingTests.ProbeAsync(setup)).State);
        Assert.Equal(0, _gateway.Count("SELECT COUNT(*) FROM gateway_identity"));
    }
}
