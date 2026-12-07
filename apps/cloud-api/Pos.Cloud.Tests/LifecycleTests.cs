using System.Globalization;
using System.Net;
using System.Text.Json;
using Npgsql;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>Phase 2.1G: business and branch lifecycle, offline reconciliation, name uniqueness (doc 17).</summary>
public sealed class LifecycleTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<Account> _accounts = [];

    public Task InitializeAsync() => _cloud.StartAsync();

    public async Task DisposeAsync()
    {
        _accounts.ForEach(a => a.Client.Dispose());
        await _cloud.DisposeAsync();
    }

    private sealed record Account(UserClient Client, string Email, Guid Id);

    private sealed record Tenant(Guid Org, Guid Business1, Guid Branch1, Guid Business2, Guid Branch2, Account Owner)
    {
        public string Path => $"v1/organizations/{Org}";
    }

    private async Task<Account> AccountAsync(string prefix)
    {
        var client = new UserClient(_cloud);
        var email = Auth.NewEmail(prefix);
        await Auth.RegisterVerifiedAsync(_cloud, client, email);
        await Auth.LoginAsync(client, email);
        await Auth.EnableTotpAsync(client);
        var me = await Auth.JsonAsync(await client.GetAsync("v1/me"), HttpStatusCode.OK);
        var account = new Account(client, email, Guid.Parse(me.GetProperty("id").GetString()!));
        _accounts.Add(account);
        return account;
    }

    private async Task<Tenant> TenantAsync(string name)
    {
        var org = _cloud.CreateOrganization(name);
        var b1 = _cloud.CreateBusiness(org, "Café");
        var b2 = _cloud.CreateBusiness(org, "Restaurant");
        var owner = await AccountAsync("owner");
        _cloud.Admin("owner-invite", "--org", org.ToString(), "--email", owner.Email);
        var token = Auth.LatestToken(_cloud, owner.Email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await owner.Client.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        return new Tenant(org, b1, _cloud.CreateBranch(b1, "Centre"), b2, _cloud.CreateBranch(b2, "Port"), owner);
    }

    private async Task<Account> JoinAsync(Tenant t, string role, Guid? businessId = null, Guid? branchId = null)
    {
        var member = await AccountAsync(role);
        await Auth.JsonAsync(await t.Owner.Client.PostAsync($"{t.Path}/invitations", new { email = member.Email, role, businessId, branchId }), HttpStatusCode.Accepted);
        var token = Auth.LatestToken(_cloud, member.Email, "/app/auth/join")!;
        await Auth.JsonAsync(await member.Client.PostAsync("v1/invitations/accept", new { token }), HttpStatusCode.OK);
        return member;
    }

    private static Task<HttpResponseMessage> LifecycleAsync(Account actor, Tenant t, string kind, Guid id, string verb, int expectedVersion) =>
        actor.Client.PostAsync($"{t.Path}/{kind}/{id}/{verb}", new { expectedVersion });

    private static async Task<JsonElement> OkAsync(Task<HttpResponseMessage> response) => await Auth.JsonAsync(await response, HttpStatusCode.OK);

    private long Count(string sql, params object[] parameters) => _cloud.Count(sql, parameters);

    private static SyncBatchResult Result(string body) => JsonSerializer.Deserialize<SyncBatchResult>(body, SyncProtocol.Json)!;

    /// <summary>An order event that occurred after the archive (gateway clock), as a sale taken offline would be.</summary>
    private static SyncEvent Later(long sequence) => TestEvents.Order(sequence, (int)sequence) with
    {
        OccurredAt = DateTimeOffset.UtcNow.AddHours(1).ToString("O", CultureInfo.InvariantCulture),
    };

    [Fact]
    public async Task Archive_and_restore_need_their_permission_a_current_version_and_stay_inside_the_tenant()
    {
        var t = await TenantAsync("Alpha");
        var other = await TenantAsync("Beta");
        var admin = await JoinAsync(t, "admin");
        var manager = await JoinAsync(t, "manager", businessId: t.Business1);
        var viewer = await JoinAsync(t, "viewer");

        // Owner: archive a branch (version 1 → 2), visible as archived; archiving twice is an invalid state.
        var archived = await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "archive", 1));
        Assert.Equal("archived", archived.GetProperty("status").GetString());
        Assert.Equal(2, archived.GetProperty("version").GetInt32());
        Assert.Equal(JsonValueKind.String, archived.GetProperty("archivedAt").ValueKind);
        await Auth.ErrorAsync(await LifecycleAsync(t.Owner, t, "branches", t.Branch1, "archive", 2), HttpStatusCode.Conflict, "invalid_state");
        await Auth.ErrorAsync(await LifecycleAsync(t.Owner, t, "branches", t.Branch1, "restore", 1), HttpStatusCode.Conflict, "version_conflict");

        // Admin: archive a business; its branches are then effectively archived, and cannot be restored alone.
        Assert.Equal("archived", (await OkAsync(LifecycleAsync(admin, t, "businesses", t.Business2, "archive", 1))).GetProperty("status").GetString());
        var port = await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/branches/{t.Branch2}"));
        Assert.Equal("archived", port.GetProperty("status").GetString());
        Assert.Equal("active", (await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/businesses/{t.Business1}"))).GetProperty("status").GetString());

        // Managers and viewers have no archive permission (403, audited); members of another organization see nothing.
        var denied = Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'permission_denied' AND organization_id = @p0", t.Org);
        await Auth.ErrorAsync(await LifecycleAsync(manager, t, "branches", t.Branch1, "restore", 2), HttpStatusCode.Forbidden, "forbidden");
        await Auth.ErrorAsync(await LifecycleAsync(viewer, t, "businesses", t.Business1, "archive", 1), HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal(denied + 2, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'permission_denied' AND organization_id = @p0", t.Org));
        var random = Guid.NewGuid();
        var foreign = await LifecycleAsync(other.Owner, other, "branches", t.Branch1, "restore", 2);
        var missing = await LifecycleAsync(other.Owner, other, "branches", random, "restore", 2);
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(await missing.Content.ReadAsStringAsync(), await foreign.Content.ReadAsStringAsync());
        await Auth.ErrorAsync(await LifecycleAsync(other.Owner, t, "businesses", t.Business1, "archive", 1), HttpStatusCode.NotFound, "not_found");
        Assert.Equal(1, Count("SELECT COUNT(*) FROM businesses WHERE id = @p0 AND archived_at IS NULL AND version = 1", t.Business1));

        // Restore order: the business first, then its branch keeps its own state; restoring the archived branch works.
        Assert.Equal("active", (await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "restore", 2))).GetProperty("status").GetString());
        Assert.Equal("active", (await OkAsync(LifecycleAsync(admin, t, "businesses", t.Business2, "restore", 2))).GetProperty("status").GetString());
        Assert.Equal("active", (await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/branches/{t.Branch2}"))).GetProperty("status").GetString());

        // Restoring a branch whose business is archived is refused until the business is restored.
        await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch2, "archive", 1));
        await OkAsync(LifecycleAsync(t.Owner, t, "businesses", t.Business2, "archive", 3));
        await Auth.ErrorAsync(await LifecycleAsync(t.Owner, t, "branches", t.Branch2, "restore", 2), HttpStatusCode.Conflict, "business_archived");

        // Every change audited with ids and versions.
        foreach (var (auditEvent, expected) in new[] { ("branch_archived", 2L), ("branch_restored", 1L), ("business_archived", 2L), ("business_restored", 1L) })
        {
            Assert.Equal(expected, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = @p0 AND organization_id = @p1 AND details LIKE '%version=%'", auditEvent, t.Org));
        }
    }

    [Fact]
    public async Task Archived_resources_accept_no_new_provisioning_and_keep_their_history()
    {
        var t = await TenantAsync("Groupe");
        var reportKey = _cloud.ReportKey(t.Org);
        using (var gateway = await RawGatewayClient.RegisterAsync(_cloud, t.Branch1))
        {
            await gateway.SendOkAsync(TestEvents.Order(1, 1), TestEvents.Order(2, 2));
        }

        var code = _cloud.GatewayCode(t.Branch1, replace: true); // issued before the archive
        await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "archive", 1));
        await OkAsync(LifecycleAsync(t.Owner, t, "businesses", t.Business2, "archive", 1));

        // Gateways: no new code, and a code issued earlier cannot register (and is not consumed).
        var (codeExit, codeOutput) = _cloud.AdminRaw("gateway-code", "--branch", t.Branch1.ToString());
        Assert.True(codeExit == 2 && codeOutput.Contains("archivée", StringComparison.Ordinal), codeOutput);
        using var newcomer = RawGatewayClient.Unregistered(_cloud);
        var refused = await newcomer.RegisterRawAsync(code, t.Branch1.ToString("D"));
        await Auth.ErrorAsync(refused, HttpStatusCode.Conflict, "branch_archived");
        Assert.Equal(1, Count("SELECT COUNT(*) FROM provisioning_codes WHERE branch_id = @p0 AND used_at IS NULL", t.Branch1));

        // Structure: no branch in an archived business (API and CLI), no rename of archived resources.
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{t.Path}/businesses/{t.Business2}/branches", new { name = "Nouvelle" }), HttpStatusCode.Conflict, "business_archived");
        Assert.Equal(2, _cloud.AdminRaw("branch-create", "--business", t.Business2.ToString(), "--name", "Nouvelle").ExitCode);
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{t.Path}/branches/{t.Branch1}", new { name = "Autre", expectedVersion = 2 }), HttpStatusCode.Conflict, "branch_archived");
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{t.Path}/businesses/{t.Business2}", new { name = "Autre", expectedVersion = 2 }), HttpStatusCode.Conflict, "business_archived");
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{t.Path}/branches/{t.Branch2}", new { name = "Autre", expectedVersion = 1 }), HttpStatusCode.Conflict, "branch_archived");

        // Access and keys: no invitation or report key scoped to an archived resource.
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{t.Path}/invitations", new { email = Auth.NewEmail("x"), role = "viewer", branchId = t.Branch1 }), HttpStatusCode.Conflict, "branch_archived");
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{t.Path}/invitations", new { email = Auth.NewEmail("x"), role = "viewer", businessId = t.Business2 }), HttpStatusCode.Conflict, "business_archived");
        Assert.Equal(2, _cloud.AdminRaw("report-key", "--org", t.Org.ToString(), "--business", t.Business1.ToString(), "--branch", t.Branch1.ToString(), "--name", "x").ExitCode);

        // History is intact and readable: orders, sync events, reports, audit; nothing was deleted.
        Assert.Equal(2, (await _cloud.OrdersAsync(reportKey, t.Branch1)).Count);
        Assert.Equal(2, Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", t.Branch1));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM branches WHERE id = @p0", t.Branch1));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'gateway_registered' AND organization_id = @p0", t.Org));

        // After restore, the earlier code works again.
        await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "restore", 2));
        using var restored = RawGatewayClient.Unregistered(_cloud);
        Assert.Equal(HttpStatusCode.OK, (await restored.RegisterRawAsync(code, t.Branch1.ToString("D"))).StatusCode);
    }

    [Fact]
    public async Task An_offline_gateway_reconciles_earlier_sales_and_holds_later_ones_until_restore_without_losing_any()
    {
        var t = await TenantAsync("Groupe");
        var reportKey = _cloud.ReportKey(t.Org);
        using var gateway = await RawGatewayClient.RegisterAsync(_cloud, t.Branch1);
        await gateway.SendOkAsync(TestEvents.Order(1, 1));

        // Offline: sale 2 happened before the archive, sales 3 and 4 after it. Then the gateway reconnects.
        await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "archive", 1));
        SyncEvent e2 = TestEvents.Order(2, 2), l3 = Later(3), l4 = Later(4), l5 = Later(5);
        var (status, body) = await gateway.SendAsync(e2, l3, l4);
        Assert.Equal(HttpStatusCode.OK, status);
        var result = Result(body);
        Assert.Equal(2, result.LastAcceptedSequence); // the earlier sale is reconciled
        Assert.Equal(SyncRejectionCodes.BranchArchived, result.Rejected?.Code);
        Assert.Equal(3, result.Rejected?.Sequence);
        Assert.Equal(2, (await _cloud.OrdersAsync(reportKey, t.Branch1)).Count);
        Assert.Equal(3, (await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/branches/{t.Branch1}"))).GetProperty("syncHeldFromSequence").GetInt64());

        // Retries (the gateway keeps the events in its outbox): idempotent, nothing duplicated or dropped.
        var retry = Result((await gateway.SendAsync(e2, l3, l4)).Body);
        Assert.Equal(2, retry.LastAcceptedSequence);
        Assert.Equal(SyncRejectionCodes.BranchArchived, retry.Rejected?.Code);
        Assert.Equal(2, Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", t.Branch1));

        // Restore: the held sales synchronize; the hold is cleared; all four sales are in the reports.
        await OkAsync(LifecycleAsync(t.Owner, t, "branches", t.Branch1, "restore", 2));
        var resumed = Result((await gateway.SendAsync(l3, l4)).Body);
        Assert.Equal(4, resumed.LastAcceptedSequence);
        Assert.Null(resumed.Rejected);
        Assert.Equal(4, (await _cloud.OrdersAsync(reportKey, t.Branch1)).Count);
        Assert.Equal(JsonValueKind.Null, (await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/branches/{t.Branch1}"))).GetProperty("syncHeldFromSequence").ValueKind);

        // Archiving the BUSINESS holds its branches' later sales the same way.
        await OkAsync(LifecycleAsync(t.Owner, t, "businesses", t.Business1, "archive", 1));
        var held = Result((await gateway.SendAsync(l5)).Body);
        Assert.Equal(4, held.LastAcceptedSequence);
        Assert.Equal(SyncRejectionCodes.BranchArchived, held.Rejected?.Code);
        await OkAsync(LifecycleAsync(t.Owner, t, "businesses", t.Business1, "restore", 2));
        Assert.Equal(5, Result((await gateway.SendAsync(l5)).Body).LastAcceptedSequence);
        Assert.Equal(5, Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", t.Branch1));

    }

    [Fact]
    public async Task Concurrent_lifecycle_operations_are_serialized()
    {
        var t = await TenantAsync("Groupe");
        var admin = await JoinAsync(t, "admin");
        Account[] actors = [t.Owner, admin];

        // Six archives of the same branch from the same version: one wins.
        var archives = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => LifecycleAsync(actors[i % 2], t, "branches", t.Branch1, "archive", 1)));
        Assert.Equal(1, archives.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.All(archives.Where(r => r.StatusCode != HttpStatusCode.OK), r => Assert.Equal(HttpStatusCode.Conflict, r.StatusCode));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'branch_archived' AND organization_id = @p0", t.Org));

        // A rename and an archive from the same version: exactly one applies.
        var race = await Task.WhenAll(
            t.Owner.Client.PatchAsync($"{t.Path}/branches/{t.Branch2}", new { name = "Quai", expectedVersion = 1 }),
            LifecycleAsync(admin, t, "branches", t.Branch2, "archive", 1));
        Assert.Equal(1, race.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM branches WHERE id = @p0 AND version = 2", t.Branch2));

        // Creating branches while the business is archived: none is created after the archive.
        var creations = Enumerable.Range(0, 4).Select(i => t.Owner.Client.PostAsync($"{t.Path}/businesses/{t.Business2}/branches", new { name = $"Kiosque {i}" })).ToList();
        var archiveBusiness = LifecycleAsync(admin, t, "businesses", t.Business2, "archive", 1);
        var all = await Task.WhenAll([.. creations, archiveBusiness]);
        Assert.Equal(HttpStatusCode.OK, all[^1].StatusCode);
        foreach (var r in all[..^1])
        {
            Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.Conflict, r.StatusCode.ToString());
        }

        Assert.Equal(0, Count("SELECT COUNT(*) FROM branches b JOIN businesses biz ON biz.id = b.business_id WHERE biz.id = @p0 AND b.created_at > biz.archived_at", t.Business2));
    }

    [Fact]
    public async Task Database_enforces_sibling_name_uniqueness_and_reports_legacy_conflicts_without_changing_them()
    {
        var t = await TenantAsync("Groupe");
        var db = _cloud.Database;
        string[] checkConfig = ["check-config", .. _cloud.RunArgs().Skip(1)];
        var (ok, okOutput) = _cloud.AdminRaw(checkConfig);
        Assert.True(ok == 0 && okOutput.Contains("name_uniqueness=enforced", StringComparison.Ordinal), okOutput);

        // The CLI applies the API's rule (case-insensitive), and the database refuses duplicates even from the owner.
        Assert.Equal(2, _cloud.AdminRaw("business-create", "--org", t.Org.ToString(), "--name", "CAFÉ").ExitCode); // ordinal ignore-case folds É/é
        Assert.Equal(2, _cloud.AdminRaw("business-create", "--org", t.Org.ToString(), "--name", "restaurant").ExitCode);
        Assert.Equal(2, _cloud.AdminRaw("branch-create", "--business", t.Business1.ToString(), "--name", "CENTRE").ExitCode);
        var ex = Assert.Throws<PostgresException>(() => PostgresCluster.Instance.Execute(db,
            $"INSERT INTO businesses (organization_id, id, name, created_at, version) VALUES ('{t.Org}', gen_random_uuid(), 'restaurant', now(), 1)"));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, ex.SqlState);

        // A legacy database (index absent, duplicates present): reported, never renamed or deleted, enforced once fixed.
        PostgresCluster.Instance.Execute(db, $"""
            DROP INDEX ux_businesses_name;
            INSERT INTO businesses (organization_id, id, name, created_at, version) VALUES ('{t.Org}', gen_random_uuid(), 'RESTAURANT', now(), 1);
            """);
        var (legacy, legacyOutput) = _cloud.AdminRaw(checkConfig);
        Assert.True(legacy == 0 && legacyOutput.Contains("name_uniqueness=not_enforced", StringComparison.Ordinal), legacyOutput);
        var (conflictExit, conflicts) = _cloud.AdminRaw("name-conflicts");
        Assert.True(conflictExit == 1 && conflicts.Contains($"conflict kind=business organization={t.Org:D}", StringComparison.Ordinal) && conflicts.Contains("conflicts=1", StringComparison.Ordinal), conflicts);
        Assert.Contains(t.Business2.ToString("D"), conflicts, StringComparison.Ordinal);
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'platform_name_conflicts_listed' AND organization_id = @p0 AND details = 'sets=1'", t.Org));
        var (enforceExit, enforceOutput) = _cloud.AdminRaw("enforce-unique-names");
        Assert.True(enforceExit == 1 && enforceOutput.Contains("name_uniqueness=not_enforced", StringComparison.Ordinal), enforceOutput);
        Assert.Equal(2, Count("SELECT COUNT(*) FROM businesses WHERE organization_id = @p0 AND lower(name) = 'restaurant'", t.Org)); // untouched

        // The owner renames the duplicate through the API; enforcement then succeeds.
        var duplicate = (Guid)(await ScalarAsync("SELECT id FROM businesses WHERE organization_id = @p0 AND name = 'RESTAURANT'", t.Org))!;
        await OkAsync(t.Owner.Client.PatchAsync($"{t.Path}/businesses/{duplicate}", new { name = "Restaurant (2)", expectedVersion = 1 }));
        var (fixedExit, fixedOutput) = _cloud.AdminRaw("enforce-unique-names");
        Assert.True(fixedExit == 0 && fixedOutput.Contains("name_uniqueness=enforced", StringComparison.Ordinal), fixedOutput);
        Assert.Equal(0, _cloud.AdminRaw("name-conflicts").ExitCode);
    }

    private async Task<object?> ScalarAsync(string sql, params object[] parameters)
    {
        await using var connection = new NpgsqlConnection(PostgresCluster.Instance.AdminConnection(_cloud.Database));
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        for (var i = 0; i < parameters.Length; i++)
        {
            command.Parameters.AddWithValue($"p{i}", parameters[i]);
        }

        return await command.ExecuteScalarAsync();
    }
}
