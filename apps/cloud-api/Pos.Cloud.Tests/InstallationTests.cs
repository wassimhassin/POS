using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Pos.Core;
using Pos.Core.Setup;
using Pos.Gateway.Tests;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.3 (doc 21): a fresh installation (Setup.exe) activated from the setup wizard — the owner issues a one-time
/// activation code for a branch in the dashboard, the gateway of the main till's PC registers with it (its branch comes
/// from the code), adopts the cloud catalog on its own, receives the staff, and the till pairs over the loopback.
/// </summary>
public sealed class InstallationTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<IAsyncDisposable> _owned = [];
    private UserClient _owner = null!;
    private Guid _org;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _org = _cloud.CreateOrganization("Groupe");
        _business = _cloud.CreateBusiness(_org, "Café");
        _owner = new UserClient(_cloud);
        var email = Auth.NewEmail("owner");
        await Auth.RegisterVerifiedAsync(_cloud, _owner, email);
        await Auth.LoginAsync(_owner, email);
        await Auth.EnableTotpAsync(_owner);
        _cloud.Admin("owner-invite", "--org", _org.ToString(), "--email", email);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await _owner.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        await Auth.JsonAsync(await _owner.PutAsync($"{OrgPath}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        for (var i = _owned.Count - 1; i >= 0; i--)
        {
            await _owned[i].DisposeAsync();
        }

        _owner.Dispose();
        await _cloud.DisposeAsync();
    }

    private string OrgPath => $"v1/organizations/{_org}";

    private async Task<GatewayProcess> FreshGatewayAsync()
    {
        var gateway = new GatewayProcess(initialize: false);
        gateway.RunArguments.AddRange(["--sync-max-backoff", "1", "--sync-timeout", "5", "--catalog-poll", "1"]);
        _owned.Add(gateway);
        await gateway.StartAsync();
        return gateway;
    }

    private SimTerminal Till()
    {
        var till = SimTerminal.Create();
        _owned.Add(till);
        return till;
    }

    private static SetupService Setup(SimTerminal till, GatewayProcess gateway) =>
        new(till.Database, till.Client, new SetupOptions(PosModes.Business, gateway.Port, null, "test"), NullLogger<SetupService>.Instance);

    private async Task<JsonElement> ActivationCodeAsync(Guid branch, bool replace = false) =>
        await Auth.JsonAsync(await _owner.PostAsync($"{OrgPath}/branches/{branch}/activation-code", new { replace }), HttpStatusCode.Created);

    [Fact]
    public async Task A_fresh_installation_activates_with_an_owner_code_adopts_the_catalog_and_pairs_its_till()
    {
        var branch = _cloud.CreateBranch(_business, "Centre-ville");
        var drinks = (await Auth.JsonAsync(await _owner.PostAsync($"{OrgPath}/businesses/{_business}/catalog/categories", new { name = "Boissons", sortOrder = 0 }), HttpStatusCode.Created))
            .GetProperty("id").GetString();
        await Auth.JsonAsync(await _owner.PostAsync($"{OrgPath}/businesses/{_business}/catalog/products", new { categoryId = drinks, name = "Café express", priceMinor = 2500, destination = "bar" }),
            HttpStatusCode.Created);
        await Auth.JsonAsync(await _owner.PostAsync($"{OrgPath}/businesses/{_business}/staff", new { displayName = "Lina Ben Salah", role = "manager", branchIds = new[] { branch.ToString() } }),
            HttpStatusCode.Created);

        // Dashboard: no active gateway yet; a one-time code, shown once, valid one hour.
        var gatewayInfo = await Auth.JsonAsync(await _owner.GetAsync($"{OrgPath}/branches/{branch}/gateway"), HttpStatusCode.OK);
        Assert.False(gatewayInfo.GetProperty("active").GetBoolean());
        var issued = await ActivationCodeAsync(branch);
        var code = issued.GetProperty("code").GetString()!;
        Assert.Equal(20, code.Replace("-", "", StringComparison.Ordinal).Length);
        Assert.Equal("Centre-ville", issued.GetProperty("branchName").GetString());
        Assert.InRange(issued.GetProperty("expiresAt").GetDateTimeOffset() - DateTimeOffset.UtcNow, TimeSpan.FromMinutes(55), TimeSpan.FromMinutes(61));
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM provisioning_codes WHERE code_hash = @p0", code)); // only its hash is stored
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'platform_gateway_code_issued' AND organization_id = @p0 AND details NOT LIKE @p1",
            _org, $"%{code}%"));

        // Setup wizard on the main till's PC: the gateway is unconfigured, activation takes its branch from the code.
        var gateway = await FreshGatewayAsync();
        var till = Till();
        var setup = Setup(till, gateway);
        Assert.Equal("setup", (await setup.LocalGatewayAsync()).State);
        var activated = await setup.ActivateLocalGatewayAsync(_cloud.Url, code.ToLowerInvariant(), _cloud.Fingerprint);
        Assert.Equal((branch.ToString("D"), "Centre-ville", "Café", "Groupe"), (activated.BranchId, activated.BranchName, activated.BusinessName, activated.OrganizationName));
        Assert.Equal("ready", (await setup.LocalGatewayAsync()).State);

        var paired = await setup.RegisterMainAsync("Caisse 1");
        Assert.Equal("Centre-ville", paired.BranchName);
        till.Start();
        await till.WaitConnectedAsync();

        // First synchronization without any operator command: catalog adopted, staff received (PIN now required).
        await Wait.UntilAsync(() => gateway.Count("SELECT COUNT(*) FROM catalog_state WHERE mode = 'cloud'") == 1, "cloud catalog adopted automatically", 45);
        await till.WaitUntilAsync(() => till.Client.StaffRequired == true, "staff received", 45);
        var status = await till.Client.BranchStatusAsync();
        Assert.Equal(("cloud", 1, 1, true), (status.CatalogMode, status.ActiveProducts, status.StaffMembers, status.CloudLinked));
        setup.Complete();
        Assert.Equal("Caisse verrouillée : identifiez-vous avec votre code PIN.", setup.SalesBlockReason());
        Assert.True((await Auth.JsonAsync(await _owner.GetAsync($"{OrgPath}/branches/{branch}/gateway"), HttpStatusCode.OK)).GetProperty("active").GetBoolean());

        // The code is single-use; a second main till for the branch needs an explicit replacement code.
        var other = await FreshGatewayAsync();
        var otherSetup = Setup(Till(), other);
        Assert.Equal("invalid_code", (await Assert.ThrowsAsync<PosValidationException>(() => otherSetup.ActivateLocalGatewayAsync(_cloud.Url, code, _cloud.Fingerprint))).Code);
        var second = (await ActivationCodeAsync(branch)).GetProperty("code").GetString()!;
        var refused = await Assert.ThrowsAsync<PosValidationException>(() => otherSetup.ActivateLocalGatewayAsync(_cloud.Url, second, _cloud.Fingerprint));
        Assert.Equal("gateway_already_active", refused.Code);
        Assert.Contains("remplacement", refused.Message, StringComparison.Ordinal);
        Assert.Equal("setup", (await otherSetup.LocalGatewayAsync()).State); // nothing half-configured
    }

    [Fact]
    public async Task Activation_codes_follow_branch_scope_and_lifecycle()
    {
        var branch = _cloud.CreateBranch(_business, "Port");
        using var anonymous = new UserClient(_cloud);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync($"{OrgPath}/branches/{branch}/activation-code", new { replace = false })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _owner.PostAsync($"{OrgPath}/branches/{Guid.NewGuid()}/activation-code", new { replace = false })).StatusCode);

        var otherOrg = _cloud.CreateOrganization("Autre");
        var foreignBranch = _cloud.CreateBranch(_cloud.CreateBusiness(otherOrg, "Ailleurs"), "Ailleurs");
        Assert.Equal(HttpStatusCode.NotFound, (await _owner.PostAsync($"{OrgPath}/branches/{foreignBranch}/activation-code", new { replace = false })).StatusCode);
        Assert.NotEqual(HttpStatusCode.Created, (await _owner.PostAsync($"v1/organizations/{otherOrg}/branches/{foreignBranch}/activation-code", new { replace = false })).StatusCode);

        var list = await Auth.JsonAsync(await _owner.GetAsync($"{OrgPath}/businesses/{_business}/branches"), HttpStatusCode.OK);
        var version = list.EnumerateArray().Single(b => b.GetProperty("id").GetString() == branch.ToString()).GetProperty("version").GetInt32();
        await Auth.JsonAsync(await _owner.PostAsync($"{OrgPath}/branches/{branch}/archive", new { expectedVersion = version }), HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.Conflict, (await _owner.PostAsync($"{OrgPath}/branches/{branch}/activation-code", new { replace = false })).StatusCode);
    }
}
