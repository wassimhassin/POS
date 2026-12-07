using System.Net;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Npgsql;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.2C (doc 20): branch staff managed in the cloud, synchronized to real gateway processes, PIN sign-in on tills
/// (offline from the cloud), lockout, manager approval, cancellation with attribution, and revocation.
/// </summary>
public sealed class StaffTests : IAsyncLifetime
{
    private const string WrongPin = "1111"; // repeated digits: never issued
    private readonly CloudProcess _cloud = new();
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
    }

    public async Task DisposeAsync()
    {
        _owner.Dispose();
        await _cloud.DisposeAsync();
    }

    private string Staff(Guid? business = null) => $"v1/organizations/{_org}/businesses/{business ?? _business}/staff";

    private sealed record Created(string Id, string Pin, JsonElement Member);

    private async Task<Created> CreateAsync(string name, string role, Guid branchId, string[]? permissions = null)
    {
        var json = await Auth.JsonAsync(await _owner.PostAsync(Staff(), new { displayName = name, role, branchIds = new[] { branchId }, permissions }), HttpStatusCode.Created);
        var member = json.GetProperty("member");
        return new Created(member.GetProperty("id").GetString()!, json.GetProperty("pin").GetString()!, member);
    }

    private async Task<int> VersionAsync(string id) =>
        (await Auth.JsonAsync(await _owner.GetAsync($"{Staff()}/{id}"), HttpStatusCode.OK)).GetProperty("version").GetInt32();

    private async Task<JsonElement> LifecycleAsync(string id, string action) =>
        await Auth.JsonAsync(await _owner.PostAsync($"{Staff()}/{id}/{action}", new { expectedVersion = await VersionAsync(id) }), HttpStatusCode.OK);

    private long CloudRevision() => _cloud.Count("SELECT staff_revision FROM businesses WHERE id = @p0", _business);

    private static long GatewayRevision(BranchUnderTest branch) => branch.Gateway.Count("SELECT COALESCE((SELECT revision FROM staff_state WHERE id = 1), -1)");

    private async Task StaffSyncedAsync(BranchUnderTest branch)
    {
        var revision = CloudRevision();
        await Wait.UntilAsync(() => GatewayRevision(branch) == revision, $"gateway on staff revision {revision}", 30);
    }

    private static string? GatewayText(BranchUnderTest branch, string sql)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(branch.Gateway.DataDir, "gateway.db"), Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar() as string;
    }

    private static async Task<string> RejectedAsync(Func<Task> action)
    {
        var ex = await Assert.ThrowsAsync<PosValidationException>(action);
        return ex.Code;
    }

    [Fact]
    public async Task Staff_are_managed_in_the_cloud_and_pins_are_returned_once_and_stored_only_as_keyed_verifiers()
    {
        var branch = _cloud.CreateBranch(_business, "Centre");
        var otherBusiness = _cloud.CreateBusiness(_org, "Pâtisserie");
        var foreignBranch = _cloud.CreateBranch(otherBusiness, "Ailleurs");

        var roles = await Auth.JsonAsync(await _owner.GetAsync($"{Staff()}/roles"), HttpStatusCode.OK);
        Assert.Equal(4, roles.GetProperty("pinLength").GetInt32());
        Assert.Equal(["caissier", "serveur", "manager"], roles.GetProperty("roles").EnumerateArray().Select(r => r.GetProperty("id").GetString()!));

        var revision0 = CloudRevision();
        var amira = await CreateAsync("Amira", "caissier", branch);
        Assert.True(StaffPins.IsWellFormed(amira.Pin) && !StaffPins.IsWeak(amira.Pin));
        Assert.Equal(["orders", "payments"], amira.Member.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()!));
        Assert.True(amira.Member.GetProperty("pinSet").GetBoolean());
        Assert.True(CloudRevision() > revision0);

        // Never returned again, never stored in clear: a 64-hex keyed verifier; the key itself is sealed.
        var list = await Auth.JsonAsync(await _owner.GetAsync(Staff()), HttpStatusCode.OK);
        var listed = Assert.Single(list.EnumerateArray());
        Assert.False(listed.TryGetProperty("pin", out _));
        Assert.False(listed.TryGetProperty("pinVerifier", out _));
        Assert.DoesNotContain(amira.Pin, (await (await _owner.GetAsync($"{Staff()}/{amira.Id}")).Content.ReadAsStringAsync()), StringComparison.Ordinal);
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM staff_members WHERE id = @p0 AND pin_verifier ~ '^[0-9A-F]{64}$' AND pin_verifier <> @p1", Guid.Parse(amira.Id), amira.Pin));
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM staff_members WHERE permissions::text LIKE '%' || @p0 || '%' OR display_name LIKE '%' || @p0 || '%'", amira.Pin));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM businesses WHERE id = @p0 AND staff_pin_key IS NOT NULL AND octet_length(staff_pin_key) > 32", _business));
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM auth_audit_events WHERE details LIKE '%' || @p0 || '%' OR details LIKE '%Amira%'", amira.Pin));

        // Validation: unknown role or permission, foreign branch, duplicate active name.
        Assert.Equal(HttpStatusCode.BadRequest, (await _owner.PostAsync(Staff(), new { displayName = "X", role = "chef", branchIds = new[] { branch } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _owner.PostAsync(Staff(), new { displayName = "X", role = "serveur", branchIds = new[] { branch }, permissions = new[] { "settings" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _owner.PostAsync(Staff(), new { displayName = "X", role = "serveur", branchIds = new[] { foreignBranch } })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _owner.PostAsync(Staff(), new { displayName = "amira", role = "serveur", branchIds = new[] { branch } })).StatusCode);

        // Optimistic concurrency on edits.
        var version = await VersionAsync(amira.Id);
        await Auth.JsonAsync(await _owner.PatchAsync($"{Staff()}/{amira.Id}", new { expectedVersion = version, role = "manager", permissions = StaffPermissions.All }), HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.Conflict, (await _owner.PatchAsync($"{Staff()}/{amira.Id}", new { expectedVersion = version, displayName = "Amira B." })).StatusCode);

        // A new PIN replaces the previous one; reactivation issues a new PIN; every change raises the revision.
        var before = CloudRevision();
        var reset = await LifecycleAsync(amira.Id, "reset-pin");
        var newPin = reset.GetProperty("pin").GetString()!;
        Assert.NotEqual(amira.Pin, newPin);
        Assert.True(CloudRevision() > before);
        var deactivated = await LifecycleAsync(amira.Id, "deactivate");
        Assert.Equal("deactivated", deactivated.GetProperty("status").GetString());
        Assert.Empty((await Auth.JsonAsync(await _owner.GetAsync(Staff()), HttpStatusCode.OK)).EnumerateArray());
        Assert.Single((await Auth.JsonAsync(await _owner.GetAsync($"{Staff()}?includeDeactivated=true"), HttpStatusCode.OK)).EnumerateArray());
        var reactivated = await LifecycleAsync(amira.Id, "reactivate");
        Assert.True(StaffPins.IsWellFormed(reactivated.GetProperty("pin").GetString()));

        // The revision is maintained by the database and can never go back.
        var ex = Assert.ThrowsAny<PostgresException>(() => _cloud.Count("UPDATE businesses SET staff_revision = 0 WHERE id = @p0 RETURNING 1", _business));
        Assert.Equal("23514", ex.SqlState);

        // Another business's staff list is separate (same organization, different business).
        Assert.Empty((await Auth.JsonAsync(await _owner.GetAsync(Staff(otherBusiness)), HttpStatusCode.OK)).EnumerateArray());
    }

    [Fact]
    public async Task Tills_sign_in_with_a_pin_and_a_manager_authorizes_a_cancellation_attributed_end_to_end()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        var till = await branch.TerminalAsync("Caisse A");

        // Without staff the branch works as before, but a cancellation needs a person to be accountable.
        await StaffSyncedAsync(branch);
        Assert.False(till.Client.Snapshot().Operator.Required);
        var legacy = await BranchUnderTest.PlaceAsync(till, submit: false);
        Assert.Null(legacy.CreatedByOperatorName);
        Assert.Equal("staff_required", await RejectedAsync(() => till.Client.CancelOrderAsync(Wait.NewId(), legacy.Id, legacy.Version, "Erreur", null)));

        var otherBranch = _cloud.CreateBranch(_business, "Nord");
        var sami = await CreateAsync("Sami", "manager", branch.BranchId);
        var lina = await CreateAsync("Lina", "serveur", branch.BranchId);
        var away = await CreateAsync("Hédi", "manager", otherBranch);
        await StaffSyncedAsync(branch);
        await till.WaitUntilAsync(() => till.Client.Snapshot().Operator.Required, "staff required on the till");
        Assert.Equal(2, branch.Gateway.Count("SELECT COUNT(*) FROM staff_members"));

        // Locked till: shared orders need a signed-in operator; a member of another branch cannot sign in here.
        Assert.Equal("operator_required", await RejectedAsync(() => till.Client.CreateOrderAsync(Wait.NewId(), null)));
        Assert.Equal("pin_invalid", await RejectedAsync(() => till.Client.LoginOperatorAsync(away.Pin)));

        var operatorInfo = await till.Client.LoginOperatorAsync(lina.Pin);
        Assert.Equal("Lina", operatorInfo.Name);
        Assert.Equal("Lina", till.Client.Snapshot().Operator.Current?.Name);
        var order = await BranchUnderTest.PlaceAsync(till);
        Assert.Equal("Lina", order.CreatedByOperatorName);
        Assert.Equal("Lina", order.SubmittedByOperatorName);

        // A server cannot cancel alone, nor authorize; a manager's PIN authorizes ONE cancellation of THIS order.
        Assert.Equal("approval_invalid", await RejectedAsync(() => till.Client.CancelOrderAsync(Wait.NewId(), order.Id, order.Version, "Client parti", null)));
        Assert.Equal("approval_forbidden", await RejectedAsync(() => till.Client.AuthorizeAsync(lina.Pin, StaffPermissions.OrdersCancel, order.Id)));
        var other = await BranchUnderTest.PlaceAsync(till, submit: false);
        var approvalForOther = await till.Client.AuthorizeAsync(sami.Pin, StaffPermissions.OrdersCancel, other.Id);
        Assert.Equal("approval_invalid", await RejectedAsync(() => till.Client.CancelOrderAsync(Wait.NewId(), order.Id, order.Version, "Client parti", approvalForOther.Token)));

        var approval = await till.Client.AuthorizeAsync(sami.Pin, StaffPermissions.OrdersCancel, order.Id);
        Assert.Equal("Sami", approval.ApproverName);
        var operationId = Wait.NewId();
        var cancelled = (await till.Client.CancelOrderAsync(operationId, order.Id, order.Version, "Client parti", approval.Token)).Order;
        Assert.Equal(SharedOrderStatus.Cancelled, cancelled.Status);
        Assert.Equal(("Lina", "Sami", "Client parti"), (cancelled.CancelledByOperatorName, cancelled.CancelApprovedByName, cancelled.CancelReason));
        Assert.Equal(cancelled.Version, (await till.Client.CancelOrderAsync(operationId, order.Id, order.Version, "Client parti", approval.Token)).Order.Version); // replay
        Assert.Equal("order_cancelled", await RejectedAsync(() => till.Client.AddItemAsync(Wait.NewId(), order.Id, "p-espresso", 1)));
        var reused = await till.Client.AuthorizeAsync(sami.Pin, StaffPermissions.OrdersCancel, null);
        await till.Client.CancelOrderAsync(Wait.NewId(), other.Id, other.Version, "Doublon", reused.Token);
        Assert.Equal("approval_invalid", await RejectedAsync(() => till.Client.CancelOrderAsync(Wait.NewId(), legacy.Id, legacy.Version, "Erreur", reused.Token))); // single use

        // A manager cancels without approval; switching operator replaces the session.
        await till.Client.LoginOperatorAsync(sami.Pin);
        var third = await BranchUnderTest.PlaceAsync(till, submit: false);
        var selfCancelled = (await till.Client.CancelOrderAsync(Wait.NewId(), third.Id, third.Version, "Erreur de saisie", null)).Order;
        Assert.Equal(("Sami", (string?)null), (selfCancelled.CancelledByOperatorName, selfCancelled.CancelApprovedByName));

        // The cloud receives status, reason and attribution (with operator ids).
        await branch.WaitSyncedAsync(_cloud);
        Assert.Equal(1, _cloud.Count(
            "SELECT COUNT(*) FROM orders WHERE id = @p0 AND status = 'cancelled' AND cancel_reason = 'Client parti' AND created_by_operator_id = @p1 " +
            "AND created_by_operator_name = 'Lina' AND cancelled_by_operator_name = 'Lina' AND cancel_approved_by_id = @p2 AND cancel_approved_by_name = 'Sami'",
            Guid.Parse(order.Id), lina.Id, sami.Id));
        Assert.Equal(3, _cloud.Count("SELECT COUNT(*) FROM orders WHERE branch_id = @p0 AND status = 'cancelled'", branch.BranchId));
        // Three cancellations, each naming Sami (approver twice, then operator): the event carries the operator ids.
        Assert.Equal(3, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'cancel_order'", branch.BranchId));
        Assert.Equal(3, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'cancel_order' AND payload::text LIKE '%' || @p1 || '%'", branch.BranchId, sami.Id));
        Assert.Equal(2, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'cancel_order' AND payload::text LIKE '%' || @p1 || '%'", branch.BranchId, lina.Id));

        // Locking the till signs the operator out on the gateway too.
        await till.Client.LockOperatorAsync("lock");
        Assert.Null(till.Client.Snapshot().Operator.Current);
        Assert.Equal("operator_required", await RejectedAsync(() => till.Client.CreateOrderAsync(Wait.NewId(), null)));

        // Deactivation in the cloud revokes the signed-in operator on the till (pushed), and the PIN stops working.
        await till.Client.LoginOperatorAsync(lina.Pin);
        await LifecycleAsync(lina.Id, "deactivate");
        await StaffSyncedAsync(branch);
        await till.WaitUntilAsync(() => till.Client.Snapshot().Operator.Current is null, "revoked operator signed out");
        Assert.Equal("pin_invalid", await RejectedAsync(() => till.Client.LoginOperatorAsync(lina.Pin)));

        // No PIN in the gateway's logs or staff audit.
        foreach (var pin in new[] { sami.Pin, lina.Pin })
        {
            Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM staff_audit WHERE COALESCE(detail, '') LIKE '%' || @p || '%'", ("@p", pin)));
        }

        Assert.DoesNotContain(branch.Gateway.Log, l => l.Contains("\"pin\"", StringComparison.OrdinalIgnoreCase));
        Assert.True(branch.Gateway.Count("SELECT COUNT(*) FROM staff_audit WHERE kind IN ('login', 'approval_granted', 'approval_used', 'lock', 'session_revoked')") >= 6);
    }

    [Fact]
    public async Task Repeated_wrong_pins_lock_the_till_then_the_whole_branch_and_the_lock_survives_a_restart()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        var nadia = await CreateAsync("Nadia", "caissier", branch.BranchId);
        var tills = new List<SimTerminal>();
        foreach (var name in new[] { "Caisse A", "Caisse B", "Caisse C", "Caisse D" })
        {
            tills.Add(await branch.TerminalAsync(name));
        }

        await StaffSyncedAsync(branch);
        await tills[0].WaitUntilAsync(() => tills[0].Client.Snapshot().Operator.Required, "staff required");

        // Till A: 4 failures, then the 5th locks it — even the right PIN is refused while locked.
        for (var i = 0; i < OperatorAuthLimits.TillFailures - 1; i++)
        {
            Assert.Equal("pin_invalid", await RejectedAsync(() => tills[0].Client.LoginOperatorAsync(WrongPin)));
        }

        Assert.Equal("pin_locked", await RejectedAsync(() => tills[0].Client.LoginOperatorAsync(WrongPin)));
        Assert.Equal("pin_locked", await RejectedAsync(() => tills[0].Client.LoginOperatorAsync(nadia.Pin)));
        Assert.Equal("Nadia", (await tills[1].Client.LoginOperatorAsync(nadia.Pin)).Name); // per till

        // The lock is persisted: a gateway restart does not reset it.
        await branch.Gateway.KillAsync();
        await branch.Gateway.StartAsync();
        await tills[0].WaitConnectedAsync();
        Assert.Equal("pin_locked", await RejectedAsync(() => tills[0].Client.LoginOperatorAsync(nadia.Pin)));

        // 15 failures across the branch within 15 minutes lock PIN entry on every till for 5 minutes.
        foreach (var till in tills.Skip(1))
        {
            await till.WaitConnectedAsync();
            for (var i = 0; i < OperatorAuthLimits.TillFailures; i++)
            {
                var code = await RejectedAsync(() => till.Client.LoginOperatorAsync(WrongPin));
                Assert.Contains(code, new[] { "pin_invalid", "pin_locked" });
            }
        }

        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM pin_guard WHERE scope = 'branch' AND locked_until IS NOT NULL"));
        var fresh = await branch.TerminalAsync("Caisse E");
        await fresh.WaitUntilAsync(() => fresh.Client.Snapshot().Operator.Required, "staff required");
        Assert.Equal("pin_locked", await RejectedAsync(() => fresh.Client.LoginOperatorAsync(nadia.Pin)));
        Assert.Contains("Trop d'essais", (await Assert.ThrowsAsync<PosValidationException>(() => fresh.Client.LoginOperatorAsync(nadia.Pin))).Message, StringComparison.Ordinal);

        Assert.True(branch.Gateway.Count("SELECT COUNT(*) FROM staff_audit WHERE kind = 'pin_failed'") >= 15);
        Assert.True(branch.Gateway.Count("SELECT COUNT(*) FROM staff_audit WHERE kind = 'pin_lockout'") >= 4);
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM staff_audit WHERE COALESCE(detail, '') LIKE '%' || @p || '%'", ("@p", nadia.Pin)));
        Assert.Null(GatewayText(branch, "SELECT last_error FROM staff_state WHERE id = 1"));
    }
}

/// <summary>Mirrors the gateway's thresholds (Pos.Gateway.OperatorAuth) without referencing the executable's internals.</summary>
internal static class OperatorAuthLimits
{
    public const int TillFailures = 5;
}
