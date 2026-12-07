using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.5 (doc 30): subscriptions, entitlements and the gateway's signed offline license. Trials start by themselves;
/// the owner asks for a plan, the platform invoices it (CLI) and confirms a manual payment, which activates or renews.
/// Limits and features are enforced by the cloud; on the branch, the gateway enforces its signed license: new sales stop
/// when the subscription has expired (open orders can still be paid), devices beyond the plan are refused, revocations
/// apply, a tampered license is not honoured, a clock moved back cannot extend a validity, and the offline grace ends.
/// </summary>
public sealed class BillingTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<UserClient> _clients = [];
    private UserClient _owner = null!;
    private Guid _org;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _org = _cloud.CreateOrganization("Groupe");
        _business = _cloud.CreateBusiness(_org, "Café Yasmine");
        _owner = await OwnerAsync(_org);
        await Auth.JsonAsync(await _owner.PutAsync($"{Org}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        foreach (var c in _clients)
        {
            c.Dispose();
        }

        await _cloud.DisposeAsync();
    }

    private string Org => $"v1/organizations/{_org}";

    private async Task<UserClient> AccountAsync(string email)
    {
        var client = new UserClient(_cloud);
        _clients.Add(client);
        await Auth.RegisterVerifiedAsync(_cloud, client, email);
        await Auth.LoginAsync(client, email);
        await Auth.EnableTotpAsync(client);
        return client;
    }

    private async Task<UserClient> OwnerAsync(Guid org)
    {
        var email = Auth.NewEmail("owner");
        var owner = await AccountAsync(email);
        _cloud.Admin("owner-invite", "--org", org.ToString(), "--email", email);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await owner.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        return owner;
    }

    private async Task<UserClient> JoinAsync(string role)
    {
        var email = Auth.NewEmail(role);
        var member = await AccountAsync(email);
        await Auth.JsonAsync(await _owner.PostAsync($"{Org}/invitations", new { email, role, businessId = (Guid?)_business }), HttpStatusCode.Accepted);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/join")!;
        await Auth.JsonAsync(await member.PostAsync("v1/invitations/accept", new { token }), HttpStatusCode.OK);
        return member;
    }

    private string Admin(params string[] args) => _cloud.Admin([.. args, "--operator", "conseiller.test"]);

    private Task<JsonElement> SubscriptionAsync(UserClient c) => Auth.JsonAsync(c.GetAsync($"{Org}/subscription").Result, HttpStatusCode.OK);

    private static string State(JsonElement s) => s.GetProperty("status").GetString()!;

    [Fact]
    public async Task A_trial_starts_then_a_requested_plan_is_invoiced_paid_and_renewed_without_lost_days()
    {
        var s = await SubscriptionAsync(_owner);
        Assert.Equal(("trial", "essai", true), (State(s), s.GetProperty("planCode").GetString(), s.GetProperty("canManage").GetBoolean()));
        Assert.Equal(25, s.GetProperty("limits").EnumerateArray().Single(l => l.GetProperty("key").GetString() == "branches").GetProperty("max").GetInt32()); // generous trial
        Assert.Contains(s.GetProperty("plans").EnumerateArray(), p => p.GetProperty("code").GetString() == "pro");

        // A viewer reads the state but neither invoices nor requests.
        var viewer = await JoinAsync("viewer");
        var vs = await SubscriptionAsync(viewer);
        Assert.False(vs.GetProperty("canManage").GetBoolean());
        await Auth.ErrorAsync(await viewer.PostAsync($"{Org}/subscription/requests", new { planCode = "pro", interval = "year", extraBusinesses = 0, extraBranches = 1, extraTerminalsPerBranch = 0 }),
            HttpStatusCode.Forbidden, "forbidden");

        // The owner asks for Pro, annual, one extra branch and the installation package.
        await Auth.ErrorAsync(await _owner.PostAsync($"{Org}/subscription/requests", new { planCode = "nope", interval = "year", extraBusinesses = 0, extraBranches = 0, extraTerminalsPerBranch = 0 }),
            HttpStatusCode.BadRequest, "invalid_request");
        var request = await Auth.JsonAsync(await _owner.PostAsync($"{Org}/subscription/requests",
            new { planCode = "pro", interval = "year", extraBusinesses = 0, extraBranches = 1, extraTerminalsPerBranch = 0, addons = new[] { new { code = "installation", quantity = 1 } } }), HttpStatusCode.OK);
        Assert.Equal(890_000 + 69_000 * 10 + 150_000, request.GetProperty("estimateMinor").GetInt64());

        // The platform applies it: a period invoice and an add-on invoice.
        var applied = Admin("request-apply", "--org", _org.ToString(), "--request", request.GetProperty("id").GetString()!);
        Assert.Contains("kind=period total_minor=1580000", applied, StringComparison.Ordinal);
        Assert.Contains("kind=addons total_minor=150000", applied, StringComparison.Ordinal);
        var invoices = (await SubscriptionAsync(_owner)).GetProperty("invoices").EnumerateArray().ToList();
        Assert.Equal(2, invoices.Count);
        Assert.All(invoices, i => Assert.Equal("issued", i.GetProperty("status").GetString()));
        Assert.Contains("Facture n°", invoices[0].GetProperty("instructions").GetString(), StringComparison.Ordinal);
        Assert.Equal(0, (await SubscriptionAsync(viewer)).GetProperty("invoices").GetArrayLength()); // invoices: owners only

        // Wrong amount refused; the right one activates for a year from today (trial ended early, not extended).
        var (code, output) = _cloud.AdminRaw("payment-confirm", "--org", _org.ToString(), "--invoice", "1", "--method", "transfer", "--reference", "VIR-1", "--amount-minor", "1000", "--operator", "t");
        Assert.NotEqual(0, code);
        Assert.Contains("amount_mismatch", output, StringComparison.Ordinal);
        var before = DateTimeOffset.UtcNow;
        Assert.Contains("state=active", Admin("payment-confirm", "--org", _org.ToString(), "--invoice", "1", "--method", "transfer", "--reference", "VIR-1", "--amount-minor", "1580000"),
            StringComparison.Ordinal);
        Admin("payment-confirm", "--org", _org.ToString(), "--invoice", "2", "--method", "cash", "--reference", "REC-7", "--amount-minor", "150000");
        s = await SubscriptionAsync(_owner);
        Assert.Equal(("active", "pro", "year"), (State(s), s.GetProperty("planCode").GetString(), s.GetProperty("interval").GetString()));
        var end = s.GetProperty("periodEnd").GetDateTimeOffset();
        Assert.InRange(end, before.AddYears(1).AddMinutes(-1), DateTimeOffset.UtcNow.AddYears(1).AddMinutes(1));
        Assert.Equal(2, s.GetProperty("limits").EnumerateArray().Single(l => l.GetProperty("key").GetString() == "branches").GetProperty("max").GetInt32()); // Pro: 1 + 1 extra
        Assert.Contains(s.GetProperty("addons").EnumerateArray(), a => a.GetProperty("code").GetString() == "installation");

        // Renewal while running: from the current end (no lost days).
        Assert.Contains("invoice=3", Admin("invoice-create", "--org", _org.ToString(), "--kind", "period"), StringComparison.Ordinal);
        Admin("payment-confirm", "--org", _org.ToString(), "--invoice", "3", "--method", "cheque", "--reference", "CHQ-42", "--amount-minor", "1580000");
        var renewed = (await SubscriptionAsync(_owner)).GetProperty("periodEnd").GetDateTimeOffset();
        Assert.Equal(end.AddYears(1), renewed);
        Assert.True(_cloud.Count("SELECT COUNT(*) FROM subscription_events WHERE organization_id = @p0 AND kind = 'payment_confirmed' AND actor = 'platform:conseiller.test'", _org) == 3);
        Assert.True(_cloud.Count("SELECT COUNT(*) FROM auth_audit_events WHERE organization_id = @p0 AND event = 'payment_confirmed'", _org) == 3);

        // A paid invoice cannot be paid or voided again.
        Assert.NotEqual(0, _cloud.AdminRaw("invoice-void", "--org", _org.ToString(), "--invoice", "3", "--operator", "t").ExitCode);
    }

    [Fact]
    public async Task Limits_features_expiry_and_suspension_are_enforced_by_the_cloud_and_history_stays_readable()
    {
        // Essentiel: one branch included, extras bought; a second branch is refused until then.
        Admin("subscription-set", "--org", _org.ToString(), "--plan", "essentiel");
        await Auth.ErrorAsync(await _owner.PostAsync($"{Org}/businesses", new { name = "Restaurant", currency = "TND" }), HttpStatusCode.Forbidden, "plan_limit");
        Admin("subscription-set", "--org", _org.ToString(), "--extra-branches", "1");
        await Auth.JsonAsync(await _owner.PostAsync($"{Org}/businesses/{_business}/branches", new { name = "Centre" }), HttpStatusCode.Created);
        var gare = await Auth.JsonAsync(await _owner.PostAsync($"{Org}/businesses/{_business}/branches", new { name = "Gare" }), HttpStatusCode.Created);
        await Auth.ErrorAsync(await _owner.PostAsync($"{Org}/businesses/{_business}/branches", new { name = "Port" }), HttpStatusCode.Forbidden, "plan_limit");
        var gareId = gare.GetProperty("id").GetString()!;

        // A plan without QR ordering: enabling it is refused.
        Admin("subscription-set", "--org", _org.ToString(), "--features", "stock");
        var qr = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/branches/{gareId}/qr"), HttpStatusCode.OK);
        await Auth.ErrorAsync(await _owner.PutAsync($"{Org}/businesses/{_business}/branches/{gareId}/qr/settings",
            new { expectedVersion = qr.GetProperty("settings").GetProperty("version").GetInt32(), enabled = true, mode = "approval" }), HttpStatusCode.Forbidden, "feature_unavailable");
        await Auth.ErrorAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/reports/orders?from=2026-11-01&to=2026-11-02"), HttpStatusCode.Forbidden, "feature_unavailable");
        Admin("subscription-set", "--org", _org.ToString(), "--features", "plan");

        // Renewal reminder: once per step, dashboard notification and an email to the owner.
        Admin("subscription-set", "--org", _org.ToString(), "--period-end", DateTimeOffset.UtcNow.AddDays(2).ToString("O", CultureInfo.InvariantCulture));
        await Auth.MailBarrierAsync(_cloud);
        Assert.Contains("reminders_sent=1", Admin("billing-reminders"), StringComparison.Ordinal);
        Assert.Contains("reminders_sent=0", Admin("billing-reminders"), StringComparison.Ordinal);
        var notes = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/notifications"), HttpStatusCode.OK);
        Assert.Contains(notes.GetProperty("items").EnumerateArray(), n => n.GetProperty("kind").GetString() == "billing" && n.GetProperty("title").GetString()!.Contains("Fin de l’essai", StringComparison.Ordinal));
        var warning = (await SubscriptionAsync(_owner)).GetProperty("warning");
        Assert.Equal("info", warning.GetProperty("tone").GetString());

        // Expired: no new main till, no new branch; history and settings stay readable.
        Admin("subscription-set", "--org", _org.ToString(), "--period-end", DateTimeOffset.UtcNow.AddMinutes(-1).ToString("O", CultureInfo.InvariantCulture));
        var s = await SubscriptionAsync(_owner);
        Assert.Equal("expired", State(s));
        Assert.Equal("err", s.GetProperty("warning").GetProperty("tone").GetString());
        await Auth.ErrorAsync(await _owner.PostAsync($"{Org}/branches/{gareId}/activation-code", new { replace = false }), HttpStatusCode.Forbidden, "subscription_expired");
        await Auth.JsonAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/sales/overview?from=2026-11-01&to=2026-11-01&prevFrom=2026-10-31&prevTo=2026-10-31"), HttpStatusCode.OK);
        await Auth.JsonAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/status"), HttpStatusCode.OK);
        // The expiry notice was sent when the owner opened the dashboard (in-tenant); the platform run finds nothing more to send.
        Assert.Contains("reminders_sent=0", Admin("billing-reminders"), StringComparison.Ordinal);
        Assert.Contains((await Auth.JsonAsync(await _owner.GetAsync($"{Org}/notifications"), HttpStatusCode.OK)).GetProperty("items").EnumerateArray(),
            n => n.GetProperty("title").GetString() == "Abonnement expiré");

        // Suspension by the platform, then resumption.
        Admin("subscription-set", "--org", _org.ToString(), "--period-end", DateTimeOffset.UtcNow.AddDays(20).ToString("O", CultureInfo.InvariantCulture));
        Assert.Contains("state=suspended", Admin("subscription-suspend", "--org", _org.ToString(), "--reason", "Impayé"), StringComparison.Ordinal);
        await Auth.ErrorAsync(await _owner.PostAsync($"{Org}/branches/{gareId}/activation-code", new { replace = false }), HttpStatusCode.Forbidden, "subscription_suspended");
        Assert.Contains("state=trial", Admin("subscription-resume", "--org", _org.ToString()), StringComparison.Ordinal);
        await Auth.JsonAsync(await _owner.PostAsync($"{Org}/branches/{gareId}/activation-code", new { replace = false }), HttpStatusCode.Created);

        // Tenant isolation: another organization's owner sees nothing of this one.
        var other = _cloud.CreateOrganization("Concurrent");
        var stranger = await OwnerAsync(other);
        await Auth.ErrorAsync(await stranger.GetAsync($"{Org}/subscription"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await stranger.PostAsync($"{Org}/subscription/requests", new { planCode = "pro", interval = "month", extraBusinesses = 0, extraBranches = 0, extraTerminalsPerBranch = 0 }),
            HttpStatusCode.NotFound, "not_found");
        var theirs = await Auth.JsonAsync(await stranger.GetAsync($"v1/organizations/{other}/subscription"), HttpStatusCode.OK);
        Assert.Equal("trial", State(theirs));
        Assert.Equal(0, theirs.GetProperty("invoices").GetArrayLength());
    }

    [Fact]
    public void A_license_is_bound_to_its_signature()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var pub = key.ExportSubjectPublicKeyInfo();
        var payload = new LicensePayload(1, "g:1", 1, "o", "b", "br", "g", "pro", "Pro", "active", "2026-12-05T10:00:00.000Z", "2027-01-05T10:00:00.000Z",
            "2027-01-12T10:00:00.000Z", "2026-12-12T10:00:00.000Z", 168, 14, 3, 4, [Features.Stock], []);
        var signed = LicenseProtocol.Sign(payload, LicenseProtocol.KeyId(pub), key);
        Assert.Equal("active", LicenseProtocol.Verify(signed, pub)!.Status);

        // Any byte changed in the payload (a later validity, more tills) and the signature no longer holds.
        var json = Encoding.UTF8.GetString(Convert.FromBase64String(signed.Payload)).Replace("\"terminalLimit\":3", "\"terminalLimit\":30", StringComparison.Ordinal);
        Assert.Null(LicenseProtocol.Verify(signed with { Payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(json)) }, pub));
        using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Assert.Null(LicenseProtocol.Verify(LicenseProtocol.Sign(payload, "x", other), pub));
    }

    private static string Payload(BranchUnderTest branch)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return ReadPayload(branch);
            }
            catch (Microsoft.Data.Sqlite.SqliteException) when (attempt < 10)
            {
                Thread.Sleep(300); // a just-killed gateway's file may be held briefly by the host (antivirus, indexer)
            }
        }
    }

    private static string ReadPayload(BranchUnderTest branch)
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder
        { DataSource = Path.Combine(branch.Gateway.DataDir, "gateway.db"), Mode = Microsoft.Data.Sqlite.SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        connection.Open();
        using var q = connection.CreateCommand();
        q.CommandText = "SELECT payload FROM license_state WHERE id = 1";
        return q.ExecuteScalar() as string ?? "";
    }

    private static JsonElement License(BranchUnderTest branch) => JsonDocument.Parse(Convert.FromBase64String(Payload(branch))).RootElement;

    private static Task WaitLicenseAsync(BranchUnderTest branch, Func<JsonElement, bool> condition, string what) =>
        Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM license_state WHERE payload IS NOT NULL") == 1 && condition(License(branch)), what, 60);

    private static async Task<string> RefusedAsync(Func<Task> action)
    {
        var ex = await Assert.ThrowsAsync<PosValidationException>(action);
        return ex.Code;
    }

    [Fact]
    public async Task The_gateway_enforces_its_signed_license_on_sales_devices_and_revocations()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        await WaitLicenseAsync(branch, l => l.GetProperty("status").GetString() == "trial", "trial license on the gateway");
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM license_keys"));
        Assert.Contains("Abonnement : Essai", branch.Gateway.Run("status"), StringComparison.Ordinal);

        // One till allowed: the second enrollment is refused by the gateway.
        Admin("subscription-set", "--org", _org.ToString(), "--tills-per-branch", "1");
        await WaitLicenseAsync(branch, l => l.GetProperty("terminalLimit").GetInt32() == 1, "limit of 1 till");
        var a = await branch.TerminalAsync("Caisse A");
        await Assert.ThrowsAnyAsync<Exception>(() => branch.TerminalAsync("Caisse B"));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM terminals WHERE status = 'active' AND kind = 'till' AND name LIKE 'Caisse%'"));

        // An order opened before the expiry can still be paid after it; new sales are refused.
        await a.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 100_000, "Fond standard"));
        var open = (await a.Client.CreateOrderAsync(Wait.NewId(), null)).Order;
        open = (await a.Client.AddItemAsync(Wait.NewId(), open.Id, "p-espresso", 2)).Order;
        Admin("subscription-set", "--org", _org.ToString(), "--period-end", DateTimeOffset.UtcNow.AddMinutes(-1).ToString("O", CultureInfo.InvariantCulture));
        await WaitLicenseAsync(branch, l => l.GetProperty("status").GetString() == "expired", "expired license");
        Assert.Equal("subscription_expired", await RefusedAsync(() => a.Client.CreateOrderAsync(Wait.NewId(), null)));
        Assert.Equal("subscription_expired", await RefusedAsync(() => a.Client.AddItemAsync(Wait.NewId(), open.Id, "p-pizza", 1)));
        var paid = (await a.Client.RecordPaymentAsync(Wait.NewId(), open.Id, new RecordPaymentRequest(Wait.NewId(), open.Version, PaymentMethods.Cash, open.TotalMinor, open.TotalMinor))).Order;
        Assert.Equal(SharedOrderStatus.Paid, paid.Status);
        var license = await a.Client.LicenseAsync();
        Assert.Equal(("expired", false), (license.State, license.CanSell));

        // Renewed: sales resume with the next license.
        Admin("subscription-set", "--org", _org.ToString(), "--period-end", DateTimeOffset.UtcNow.AddDays(30).ToString("O", CultureInfo.InvariantCulture));
        await WaitLicenseAsync(branch, l => l.GetProperty("status").GetString() == "trial", "renewed license");
        await a.Client.CreateOrderAsync(Wait.NewId(), null);

        // A till revoked from the dashboard stops on the branch with the next license.
        await Wait.UntilAsync(() => _cloud.Count("SELECT COUNT(*) FROM branch_terminals WHERE branch_id = @p0 AND id = @p1", branch.BranchId, Guid.Parse(a.TerminalId)) == 1, "till published", 60);
        await Auth.JsonAsync(await _owner.PostAsync($"{Org}/branches/{branch.BranchId}/terminals/{a.TerminalId}/revoke"), HttpStatusCode.OK);
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM terminals WHERE id = @t AND status = 'revoked'", ("@t", a.TerminalId)) == 1, "revoked on the gateway", 60);
        Assert.True(_cloud.Count("SELECT COUNT(*) FROM auth_audit_events WHERE organization_id = @p0 AND event = 'terminal_revoked'", _org) == 1);
    }

    [Fact]
    public async Task Tampering_clock_rollback_and_the_offline_grace_cannot_extend_sales()
    {
        Admin("subscription-set", "--org", _org.ToString(), "--offline-hours", "24");
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Gare", catalogPollSeconds: 1);
        await WaitLicenseAsync(branch, l => l.GetProperty("offlineGraceHours").GetInt32() == 24, "license with a 24 h offline grace");
        var a = await branch.TerminalAsync("Caisse A");

        // A license edited on disk (more tills) is not honoured: sales stop until the cloud sends a genuine one.
        await branch.Gateway.KillAsync();
        var doc = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(Convert.FromBase64String(Payload(branch)))!;
        doc["terminalLimit"] = JsonSerializer.SerializeToElement(99);
        var forged = Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(doc));
        branch.ExecuteGatewaySql($"UPDATE license_state SET payload = '{forged}' WHERE id = 1; UPDATE cloud_link SET cloud_url = 'https://127.0.0.1:9/';");
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();
        Assert.Equal("invalid", (await a.Client.LicenseAsync()).State);
        Assert.Equal("subscription_expired", await RefusedAsync(() => a.Client.CreateOrderAsync(Wait.NewId(), null)));

        // Offline beyond the grace (clock +30 h, cloud unreachable): verification required, sales stop. Restored genuine license first.
        await branch.Gateway.KillAsync();
        branch.ExecuteGatewaySql("UPDATE license_state SET payload = NULL, signature = NULL, kid = NULL, serial = 0, issued_at = NULL WHERE id = 1;");
        branch.ExecuteGatewaySql($"UPDATE cloud_link SET cloud_url = '{_cloud.Url}';");
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();
        await WaitLicenseAsync(branch, l => l.GetProperty("terminalLimit").GetInt32() == 10, "genuine license again");
        Assert.True((await a.Client.LicenseAsync()).CanSell);
        await branch.Gateway.KillAsync();
        branch.ExecuteGatewaySql("UPDATE cloud_link SET cloud_url = 'https://127.0.0.1:9/';");
        branch.Gateway.WithEnvironment("POS_GATEWAY_FAULT_CLOCK_OFFSET_HOURS", "30");
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();
        var late = await a.Client.LicenseAsync();
        Assert.Equal(("expired", false, "Vérification requise"), (late.State, late.CanSell, late.Label));

        // Clock moved back afterwards (−60 h): the licensing clock never goes back, still blocked, rollback detected.
        await branch.Gateway.KillAsync();
        branch.Gateway.WithEnvironment("POS_GATEWAY_FAULT_CLOCK_OFFSET_HOURS", "-60");
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();
        var back = await a.Client.LicenseAsync();
        Assert.Equal(("expired", false, true), (back.State, back.CanSell, back.ClockRollback));
        Assert.Equal("subscription_expired", await RefusedAsync(() => a.Client.CreateOrderAsync(Wait.NewId(), null)));
    }
}
