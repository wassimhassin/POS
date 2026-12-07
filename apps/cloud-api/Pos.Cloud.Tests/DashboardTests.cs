using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using Pos.Gateway.Tests;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.4H (doc 29): the Owner Dashboard's figures. Known orders, payments, refunds, discounts and cancellations are
/// written as the sync would store them, around local midnight in two time zones; the overview, the order list, the CSV
/// reports and the cash sessions must give the exact millimes, on the branches' local days, inside each member's scope.
/// The branch's tills and waiter phones reach the dashboard through the gateway's terminals_published event.
/// </summary>
public sealed class DashboardTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<UserClient> _clients = [];
    private UserClient _owner = null!;
    private Guid _org;
    private Guid _business;
    private Guid _a;
    private Guid _b;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _org = _cloud.CreateOrganization("Groupe");
        _business = _cloud.CreateBusiness(_org, "Café Yasmine");
        _a = _cloud.CreateBranch(_business, "La Marsa");
        _b = _cloud.CreateBranch(_business, "Lyon");
        _owner = await OwnerAsync(_org);
        await Auth.JsonAsync(await _owner.PutAsync($"{Org}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        foreach (var c in _clients)
        {
            c.Dispose();
        }

        if (Environment.GetEnvironmentVariable("POS_TEST_CLOUD_LOG") is { Length: > 0 } log)
        {
            await File.WriteAllLinesAsync(log, _cloud.Log);
        }

        await _cloud.DisposeAsync();
    }

    private string Org => $"v1/organizations/{_org}";

    private string Biz => $"{Org}/businesses/{_business}";

    private async Task<UserClient> AccountAsync(string prefix, string? email = null)
    {
        var client = new UserClient(_cloud);
        _clients.Add(client);
        email ??= Auth.NewEmail(prefix);
        await Auth.RegisterVerifiedAsync(_cloud, client, email);
        await Auth.LoginAsync(client, email);
        await Auth.EnableTotpAsync(client);
        return client;
    }

    private async Task<UserClient> OwnerAsync(Guid org)
    {
        var email = Auth.NewEmail("owner");
        var owner = await AccountAsync("owner", email);
        _cloud.Admin("owner-invite", "--org", org.ToString(), "--email", email);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await owner.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        return owner;
    }

    private async Task<UserClient> JoinAsync(string role, Guid? businessId = null, Guid? branchId = null)
    {
        var email = Auth.NewEmail(role);
        var member = await AccountAsync(role, email);
        await Auth.JsonAsync(await _owner.PostAsync($"{Org}/invitations", new { email, role, businessId, branchId }), HttpStatusCode.Accepted);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/join")!;
        await Auth.JsonAsync(await member.PostAsync("v1/invitations/accept", new { token }), HttpStatusCode.OK);
        return member;
    }

    private void Sql(string sql) => PostgresCluster.Instance.Execute(_cloud.Database, sql);

    private static string Q(string? v) => v is null ? "NULL" : "'" + v.Replace("'", "''", StringComparison.Ordinal) + "'";

    private int _number;

    /// <summary>An order as the sync stores it (lines, payments, refunds), timestamps in UTC.</summary>
    private Guid Order(Guid branch, string status, (string Product, string Name, long Price, int Qty)[] lines, long discount = 0, string? paidAt = null,
        (string Method, long Amount, long Change)[]? payments = null, (string Method, long Amount, string At)[]? refunds = null, string? cancelledAt = null,
        string created = "2026-11-10T07:00:00Z", string? discountReason = null, string? cancelReason = null)
    {
        var id = Guid.NewGuid();
        var total = lines.Sum(l => l.Price * l.Qty);
        var paid = (payments ?? []).Sum(p => p.Amount);
        var refunded = (refunds ?? []).Sum(r => r.Amount);
        var n = ++_number;
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"""
            INSERT INTO orders (organization_id, business_id, branch_id, id, number, status, version, currency, item_count, total_minor, created_by_name, updated_by_name,
              created_at, updated_at, created_by_operator_name, cancelled_at, cancel_reason, discount_kind, discount_value, discount_minor, discount_reason, discount_at,
              net_minor, paid_minor, refunded_minor, paid_at, mode, rounds, last_sequence{(status == "discarded" ? ", discarded_at" : "")})
            VALUES ('{_org}', '{_business}', '{branch}', '{id}', {n}, '{status}', 3, 'TND', {lines.Sum(l => l.Qty)}, {total}, 'Caisse 1', 'Caisse 1',
              '{created}', '{created}', 'Amira', {Q(cancelledAt)}, {Q(cancelReason)}, {(discount > 0 ? "'amount'" : "NULL")}, {(discount > 0 ? discount.ToString(CultureInfo.InvariantCulture) : "NULL")},
              {discount}, {Q(discountReason)}, {(discount > 0 ? Q(paidAt ?? created) : "NULL")}, {total - discount}, {paid}, {refunded}, {Q(paidAt)}, 'counter', 1, {n}{(status == "discarded" ? ", " + Q(created) : "")});
            """);
        var no = 0;
        foreach (var l in lines)
        {
            sb.Append(CultureInfo.InvariantCulture, $"""
                INSERT INTO order_lines (branch_id, order_id, product_id, line_no, name, unit_price_minor, quantity, line_total_minor, sent_quantity)
                VALUES ('{branch}', '{id}', '{l.Product}', {++no}, {Q(l.Name)}, {l.Price}, {l.Qty}, {l.Price * l.Qty}, {l.Qty});
                """);
        }

        var seq = 0;
        foreach (var p in payments ?? [])
        {
            sb.Append(CultureInfo.InvariantCulture, $"""
                INSERT INTO order_payments (branch_id, order_id, id, seq, method, amount_minor, tendered_minor, change_minor, operator_name, terminal_id, at, sequence)
                VALUES ('{branch}', '{id}', '{Guid.NewGuid()}', {++seq}, '{p.Method}', {p.Amount}, {p.Amount + p.Change}, {p.Change}, 'Amira', '{Guid.NewGuid()}', {Q(paidAt)}, {n * 10 + seq});
                """);
        }

        seq = 0;
        foreach (var r in refunds ?? [])
        {
            sb.Append(CultureInfo.InvariantCulture, $"""
                INSERT INTO order_refunds (branch_id, order_id, id, seq, method, amount_minor, reason, operator_name, approved_by_name, terminal_id, at, sequence)
                VALUES ('{branch}', '{id}', '{Guid.NewGuid()}', {++seq}, '{r.Method}', {r.Amount}, 'Erreur de commande', 'Amira', 'Karim', '{Guid.NewGuid()}', '{r.At}', {n * 10 + 5 + seq});
                """);
        }

        Sql(sb.ToString());
        return id;
    }

    /// <summary>
    /// La Marsa (Africa/Tunis, UTC+1) and Lyon (set to UTC). 10 November local: O1 (discount, split cash/card), O2 (card, refunded
    /// on the 11th), O6 at Lyon 23:30 UTC; O3 paid 23:30 UTC = 00:30 on the 11th at La Marsa; O4 cancelled unpaid; O5 discarded.
    /// </summary>
    private void Seed()
    {
        Sql($"UPDATE branches SET time_zone = 'UTC' WHERE id = '{_b}'");
        Order(_a, "paid", [("p-esp", "Espresso", 2_500, 2), ("p-cro", "Croissant", 1_500, 1)], discount: 500, paidAt: "2026-11-10T09:00:00Z",
            payments: [("cash", 4_000, 1_000), ("card", 2_000, 0)], discountReason: "Fidélité");
        Order(_a, "paid", [("p-esp", "Espresso", 2_500, 1)], paidAt: "2026-11-10T22:30:00Z", payments: [("card", 2_500, 0)], refunds: [("card", 1_000, "2026-11-11T08:00:00Z")]);
        Order(_a, "paid", [("p-the", "Thé", 3_000, 1)], paidAt: "2026-11-10T23:30:00Z", payments: [("cash", 3_000, 0)]);
        Order(_a, "cancelled", [("p-piz", "Pizza", 4_000, 1)], cancelledAt: "2026-11-10T12:00:00Z", cancelReason: "Client parti");
        Order(_a, "discarded", [("p-piz", "Pizza", 4_000, 1)]);
        Order(_b, "paid", [("p-x", "=HYPERLINK(\"http://x\")", 1_000, 1)], paidAt: "2026-11-10T23:30:00Z", payments: [("cash", 1_000, 0)], created: "2026-11-10T23:00:00Z");
        Order(_a, "open", [("p-esp", "Espresso", 2_500, 1)], created: "2026-11-10T10:00:00Z");
    }

    private static long L(JsonElement e, string p) => e.GetProperty(p).GetInt64();

    [Fact]
    public async Task Figures_are_exact_in_millimes_on_each_branch_local_day()
    {
        Seed();
        var day = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/overview?from=2026-11-10&to=2026-11-10&prevFrom=2026-11-03&prevTo=2026-11-03"), HttpStatusCode.OK);
        var c = day.GetProperty("current");
        // O1 6 500 − 500, O2 2 500 (its refund is dated the 11th), O6 1 000 at Lyon (UTC); O3 belongs to the 11th at La Marsa.
        Assert.Equal((10_000L, 500L, 9_500L, 0L, 9_500L, 3L), (L(c, "grossMinor"), L(c, "discountMinor"), L(c, "salesMinor"), L(c, "refundMinor"), L(c, "netMinor"), L(c, "orders")));
        Assert.Equal((1L, 1L, 4_000L), (L(c, "discountedOrders"), L(c, "cancelled"), L(c, "cancelledMinor")));
        Assert.Equal("hour", day.GetProperty("bucket").GetString());
        Assert.Equal(9_500L, day.GetProperty("buckets").EnumerateArray().Sum(b => L(b, "netMinor")));
        var pays = day.GetProperty("payments").EnumerateArray().ToDictionary(p => p.GetProperty("method").GetString()!, p => (L(p, "amountMinor"), L(p, "count")));
        Assert.Equal((5_000L, 2L), pays["cash"]);
        Assert.Equal((4_500L, 2L), pays["card"]);
        var esp = day.GetProperty("products").EnumerateArray().Single(p => p.GetProperty("productId").GetString() == "p-esp");
        Assert.Equal((3L, 7_500L), (L(esp, "quantity"), L(esp, "revenueMinor")));
        var branches = day.GetProperty("branches").EnumerateArray().ToDictionary(b => b.GetProperty("branchId").GetString()!, b => L(b, "netMinor"));
        Assert.Equal((8_500L, 1_000L), (branches[_a.ToString("D")], branches[_b.ToString("D")]));

        // The 11th at La Marsa: O3 (3 000) and O2's refund (− 1 000).
        var next = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/overview?branchId={_a}&from=2026-11-11&to=2026-11-11&prevFrom=2026-11-10&prevTo=2026-11-10"), HttpStatusCode.OK);
        var n = next.GetProperty("current");
        Assert.Equal((3_000L, 1_000L, 2_000L, 1L), (L(n, "salesMinor"), L(n, "refundMinor"), L(n, "netMinor"), L(n, "orders")));
        Assert.Equal(8_500L, L(next.GetProperty("previous"), "netMinor"));

        // Order list: statuses, facets, summary and paging; the discarded order never appears, the open one does.
        var list = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/orders?from=2026-11-10&to=2026-11-10&size=10"), HttpStatusCode.OK);
        var statuses = list.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("status").GetString()).Order().ToList();
        Assert.Equal(["done", "done", "open", "partial", "void"], statuses);
        Assert.Equal(9_500L, L(list.GetProperty("summary"), "salesMinor"));
        var card = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/orders?from=2026-11-10&to=2026-11-10&method=card"), HttpStatusCode.OK);
        Assert.Equal(2, card.GetProperty("total").GetInt32());
        var split = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/orders?from=2026-11-10&to=2026-11-10&method=split"), HttpStatusCode.OK);
        Assert.Equal(1, split.GetProperty("total").GetInt32());
        var o1 = split.GetProperty("rows")[0];
        Assert.Equal((6_500L, 500L, 0L, 6_000L), (L(o1, "grossMinor"), L(o1, "discountMinor"), L(o1, "refundMinor"), L(o1, "netMinor")));
        Assert.Equal("2026-11-10T10:00:00", o1.GetProperty("at").GetString()![..19]); // 09:00 UTC = 10:00 at La Marsa
        var detail = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/orders/{o1.GetProperty("id").GetString()}"), HttpStatusCode.OK);
        Assert.Equal(2, detail.GetProperty("payments").GetArrayLength());
        Assert.Equal(1_000L, L(detail.GetProperty("payments").EnumerateArray().Single(p => p.GetProperty("method").GetString() == "cash"), "changeMinor"));
        Assert.Contains(detail.GetProperty("history").EnumerateArray(), h => h.GetProperty("kind").GetString() == "discount");

        // Invalid ranges are refused.
        await Auth.ErrorAsync(await _owner.GetAsync($"{Biz}/sales/overview?from=2026-11-10&to=2026-11-09&prevFrom=2026-11-03&prevTo=2026-11-03"), HttpStatusCode.BadRequest, "invalid_range");
        await Auth.ErrorAsync(await _owner.GetAsync($"{Biz}/sales/orders?from=2025-01-01&to=2026-11-10"), HttpStatusCode.BadRequest, "invalid_range");
    }

    [Fact]
    public async Task Csv_reports_carry_the_same_millimes_and_neutralize_formulas()
    {
        Seed();
        var r = await _owner.GetAsync($"{Biz}/reports/orders?from=2026-11-10&to=2026-11-10");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("text/csv", r.Content.Headers.ContentType?.MediaType);
        var bytes = await r.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes[..3]);
        var csv = Encoding.UTF8.GetString(bytes[3..]);
        var lines = csv.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Contains(';', lines[0]);
        Assert.Equal(6, lines.Length); // header + 5 orders (the discarded one excluded)
        Assert.Contains(lines, l => l.Contains("6,500", StringComparison.Ordinal) && l.Contains("6,000", StringComparison.Ordinal));

        var products = Encoding.UTF8.GetString(await (await _owner.GetAsync($"{Biz}/reports/products?from=2026-11-10&to=2026-11-10")).Content.ReadAsByteArrayAsync());
        Assert.Contains("'=HYPERLINK", products, StringComparison.Ordinal); // a product name never becomes a formula
        Assert.DoesNotContain(";=HYPERLINK", products, StringComparison.Ordinal);

        foreach (var kind in new[] { "payments", "discounts", "cancellations", "refunds", "cash-sessions" })
        {
            Assert.Equal(HttpStatusCode.OK, (await _owner.GetAsync($"{Biz}/reports/{kind}?from=2026-11-10&to=2026-11-11")).StatusCode);
        }

        var refunds = Encoding.UTF8.GetString(await (await _owner.GetAsync($"{Biz}/reports/refunds?from=2026-11-11&to=2026-11-11")).Content.ReadAsByteArrayAsync());
        Assert.Contains("1,000", refunds, StringComparison.Ordinal);
        Assert.Contains("Karim", refunds, StringComparison.Ordinal);
        await Auth.ErrorAsync(await _owner.GetAsync($"{Biz}/reports/secrets?from=2026-11-10&to=2026-11-10"), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task Members_see_only_their_scope_and_only_permitted_roles_export()
    {
        Seed();
        const string q = "from=2026-11-10&to=2026-11-10&prevFrom=2026-11-03&prevTo=2026-11-03";
        var viewer = await JoinAsync("viewer", businessId: _business);
        var ov = await Auth.JsonAsync(await viewer.GetAsync($"{Biz}/sales/overview?{q}"), HttpStatusCode.OK);
        Assert.Equal(9_500L, L(ov.GetProperty("current"), "netMinor"));
        await Auth.ErrorAsync(await viewer.GetAsync($"{Biz}/reports/orders?from=2026-11-10&to=2026-11-10"), HttpStatusCode.Forbidden, "forbidden");
        await Auth.ErrorAsync(await viewer.PutAsync($"{Org}/branches/{_a}/settings", new { expectedVersion = 1, timeZone = "UTC" }), HttpStatusCode.Forbidden, "forbidden");
        await Auth.ErrorAsync(await viewer.GetAsync($"{Org}/audit"), HttpStatusCode.Forbidden, "forbidden");

        // A manager of La Marsa only: "all branches" is their branch; Lyon does not exist for them.
        var manager = await JoinAsync("manager", businessId: _business, branchId: _a);
        var mine = await Auth.JsonAsync(await manager.GetAsync($"{Biz}/sales/overview?{q}"), HttpStatusCode.OK);
        Assert.Equal((8_500L, 2L), (L(mine.GetProperty("current"), "netMinor"), L(mine.GetProperty("current"), "orders")));
        Assert.Single(mine.GetProperty("branches").EnumerateArray());
        await Auth.ErrorAsync(await manager.GetAsync($"{Biz}/sales/overview?branchId={_b}&{q}"), HttpStatusCode.NotFound, "not_found");
        var rows = await Auth.JsonAsync(await manager.GetAsync($"{Biz}/sales/orders?from=2026-11-10&to=2026-11-10"), HttpStatusCode.OK);
        Assert.All(rows.GetProperty("rows").EnumerateArray(), r => Assert.Equal(_a.ToString("D"), r.GetProperty("branchId").GetString()));
        var csv = Encoding.UTF8.GetString(await (await manager.GetAsync($"{Biz}/reports/orders?from=2026-11-10&to=2026-11-10")).Content.ReadAsByteArrayAsync());
        Assert.DoesNotContain("Lyon", csv, StringComparison.Ordinal);
        var status = await Auth.JsonAsync(await manager.GetAsync($"{Biz}/status"), HttpStatusCode.OK);
        Assert.Equal([_a.ToString("D")], status.GetProperty("branches").EnumerateArray().Select(b => b.GetProperty("id").GetString()).ToList());

        // Another organization's owner: everything is "not found", nothing leaks.
        var otherOrg = _cloud.CreateOrganization("Concurrent");
        var stranger = await OwnerAsync(otherOrg);
        await Auth.ErrorAsync(await stranger.GetAsync($"{Biz}/sales/overview?{q}"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await stranger.GetAsync($"v1/organizations/{otherOrg}/businesses/{_business}/sales/overview?{q}"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await stranger.GetAsync($"v1/organizations/{otherOrg}/businesses/{_business}/reports/orders?from=2026-11-10&to=2026-11-10"), HttpStatusCode.NotFound, "not_found");

        // Owner: reporting time zone change, versioned and audited.
        var st = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/status"), HttpStatusCode.OK);
        var a = st.GetProperty("branches").EnumerateArray().Single(b => b.GetProperty("id").GetString() == _a.ToString("D"));
        Assert.Equal("Africa/Tunis", a.GetProperty("timeZone").GetString());
        await Auth.ErrorAsync(await _owner.PutAsync($"{Org}/branches/{_a}/settings", new { expectedVersion = a.GetProperty("version").GetInt32(), timeZone = "Mars/Olympus" }), HttpStatusCode.BadRequest, "invalid_time_zone");
        await Auth.JsonAsync(await _owner.PutAsync($"{Org}/branches/{_a}/settings", new { expectedVersion = a.GetProperty("version").GetInt32(), timeZone = "UTC" }), HttpStatusCode.OK);
        var utc = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/sales/overview?branchId={_a}&{q}"), HttpStatusCode.OK);
        Assert.Equal(11_500L, L(utc.GetProperty("current"), "netMinor")); // O3 (23:30 UTC) is now the 10th
        var audit = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/audit?limit=20"), HttpStatusCode.OK);
        Assert.Contains(audit.EnumerateArray(), e => e.GetProperty("event").GetString() == "branch_settings_changed");
        var sub = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/subscription"), HttpStatusCode.OK); // Phase 2.5: a trial starts by itself
        Assert.Equal("trial", sub.GetProperty("status").GetString());
        Assert.Equal(2, sub.GetProperty("limits").EnumerateArray().Single(u => u.GetProperty("key").GetString() == "branches").GetProperty("used").GetInt32());
    }

    [Fact]
    public async Task The_branch_publishes_its_tills_and_the_status_shows_connectivity()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Gare");
        var till = await branch.TerminalAsync("Caisse Gare");
        await BranchUnderTest.PlaceAsync(till);
        await Wait.UntilAsync(() => _cloud.Count("SELECT COUNT(*) FROM branch_terminals WHERE branch_id = @p0 AND name = 'Caisse Gare' AND kind = 'till' AND status = 'active'", branch.BranchId) == 1,
            "terminals published to the cloud", 60);
        var st = await Auth.JsonAsync(await _owner.GetAsync($"{Biz}/status"), HttpStatusCode.OK);
        var gare = st.GetProperty("branches").EnumerateArray().Single(b => b.GetProperty("id").GetString() == branch.BranchId.ToString("D"));
        Assert.True(gare.GetProperty("gatewayActive").GetBoolean());
        Assert.True(gare.GetProperty("online").GetBoolean());
        Assert.Contains(gare.GetProperty("terminals").EnumerateArray(), t => t.GetProperty("name").GetString() == "Caisse Gare");
        // The QR relay's internal terminal is never published.
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM branch_terminals WHERE branch_id = @p0 AND name ILIKE '%qr%'", branch.BranchId));
        // Unchanged terminals are not re-published on every cycle.
        var events = _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'terminals_published'", branch.BranchId);
        await Task.Delay(TimeSpan.FromSeconds(4));
        Assert.Equal(events, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0 AND type = 'terminals_published'", branch.BranchId));
    }
}
