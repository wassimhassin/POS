using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.4F (doc 27): customer QR ordering through the real cloud and a real gateway process. A customer reaches a
/// table by its code (no account), sees only QR-enabled available products at server prices, submits idempotently, and
/// follows the gateway's decision; ordering is refused while the gateway cannot be confirmed; sessions end with the table's
/// order and with code rotation; customers see only their own orders; tenants and businesses stay apart.
/// </summary>
public sealed class QrOrderingTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<IDisposable> _clients = [];
    private readonly List<IAsyncDisposable> _branches = [];
    private UserClient _owner = null!;
    private Guid _org;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _org = _cloud.CreateOrganization("Groupe");
        _business = _cloud.CreateBusiness(_org, "Café Yasmine");
        _owner = new UserClient(_cloud);
        _clients.Add(_owner);
        var email = Auth.NewEmail("owner");
        await Auth.RegisterVerifiedAsync(_cloud, _owner, email);
        await Auth.LoginAsync(_owner, email);
        await Auth.EnableTotpAsync(_owner);
        _cloud.Admin("owner-invite", "--org", _org.ToString(), "--email", email);
        var token = Auth.LatestToken(_cloud, email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await _owner.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        await Auth.JsonAsync(await _owner.PutAsync($"v1/organizations/{_org}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        foreach (var b in _branches)
        {
            await b.DisposeAsync(); // its gateway process and tills
        }

        foreach (var c in _clients)
        {
            c.Dispose();
        }

        await _cloud.DisposeAsync();
    }

    private string Catalog => $"v1/organizations/{_org}/businesses/{_business}/catalog";

    private string Qr(Guid branch) => $"v1/organizations/{_org}/businesses/{_business}/branches/{branch}/qr";

    private sealed record Products(string Espresso, string Couscous, string Hidden, string SoldOut);

    private async Task<string> ProductAsync(string category, string name, long price, string destination, bool qr, bool available = true) =>
        (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog}/products", new { categoryId = category, name, priceMinor = price, destination, available, qrEnabled = qr }), HttpStatusCode.Created))
            .GetProperty("id").GetString()!;

    private async Task<Products> MenuAsync()
    {
        var drinks = (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog}/categories", new { name = "Boissons", sortOrder = 0 }), HttpStatusCode.Created)).GetProperty("id").GetString()!;
        var food = (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog}/categories", new { name = "Plats", sortOrder = 1 }), HttpStatusCode.Created)).GetProperty("id").GetString()!;
        return new Products(
            await ProductAsync(drinks, "Café express", 2_500, "bar", qr: true),
            await ProductAsync(food, "Couscous au poisson", 26_000, "cuisine", qr: true),
            await ProductAsync(food, "Plat du personnel", 5_000, "cuisine", qr: false),
            await ProductAsync(food, "Ojja merguez", 15_000, "cuisine", qr: true, available: false));
    }

    /// <summary>A linked gateway on the cloud catalog with a two-table floor plan published to the cloud.</summary>
    private async Task<(BranchUnderTest Branch, SimTerminal Till)> BranchAsync()
    {
        var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        _branches.Add(branch);
        var till = await branch.TerminalAsync("Caisse A");
        var revision = _cloud.Count("SELECT catalog_revision FROM businesses WHERE id = @p0", _business);
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(staged_revision, -1) FROM catalog_state") == revision, "cloud catalog staged", 30);
        branch.Gateway.Run("catalog-adopt");
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE qr_enabled = 1 AND is_active = 1") == 3, "QR flags on the gateway", 30);
        var floor = await till.Client.FloorAsync();
        await till.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", floor.Revision, [new FloorSpace("salle", "Salle")],
        [
            new FloorTable("t1", 1, "salle", TableShapes.Round, 40, 40, 84, 84, 2),
            new FloorTable("t2", 2, "salle", TableShapes.Square, 160, 40, 100, 100, 4),
        ]));
        await Wait.UntilAsync(() => _cloud.Count("SELECT COUNT(*) FROM branch_floors WHERE branch_id = @p0 AND table_count = 2", branch.BranchId) == 1, "floor plan in the cloud", 30);
        return (branch, till);
    }

    private async Task<Dictionary<int, string>> CodesAsync(Guid branch, string mode = "approval")
    {
        var info = await Auth.JsonAsync(await _owner.GetAsync(Qr(branch)), HttpStatusCode.OK);
        var version = info.GetProperty("settings").GetProperty("version").GetInt32();
        await Auth.JsonAsync(await _owner.PutAsync($"{Qr(branch)}/settings", new { expectedVersion = version, enabled = true, mode }), HttpStatusCode.OK);
        var codes = await Auth.JsonAsync(await _owner.PostAsync($"{Qr(branch)}/codes"), HttpStatusCode.OK);
        return codes.GetProperty("tables").EnumerateArray().ToDictionary(t => t.GetProperty("number").GetInt32(), t => t.GetProperty("url").GetString()!.Split('/')[^1]);
    }

    private Customer NewCustomer()
    {
        var c = new Customer(_cloud);
        _clients.Add(c);
        return c;
    }

    private static object Order(string operationId, params (string Product, int Quantity, string? Note)[] lines) =>
        new { operationId, customerName = "Nour", lines = lines.Select(l => new { productId = l.Product, quantity = l.Quantity, note = l.Note }).ToArray() };

    [Fact]
    public async Task Customers_order_at_their_table_and_follow_the_restaurant_decision_until_the_table_closes()
    {
        var menu = await MenuAsync();
        var (branch, till) = await BranchAsync();
        var codes = await CodesAsync(branch.BranchId);
        Assert.Equal(22, codes[1].Length);
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM qr_table_codes WHERE code_hash = @p0", codes[1])); // only its hash is stored

        var customer = NewCustomer();
        var scanned = await Auth.JsonAsync(await customer.PostAsync("v1/qr/scan", new { code = codes[1] }), HttpStatusCode.OK);
        Assert.Equal("Café Yasmine", scanned.GetProperty("session").GetProperty("businessName").GetString());
        Assert.Equal(1, scanned.GetProperty("session").GetProperty("tableNumber").GetInt32());
        var cookie = customer.Cookies.GetCookies(new Uri(_cloud.Url))[Customer.CookieName]!;
        Assert.True(cookie is { HttpOnly: true, Secure: true });
        await UntilAsync(async () => (await customer.SessionAsync()).GetProperty("session").GetProperty("available").GetBoolean(), "gateway presence confirmed", 30);

        // The menu: only active, available, QR-enabled products, with the cloud's prices.
        var products = (await Auth.JsonAsync(await customer.GetAsync("v1/qr/menu"), HttpStatusCode.OK)).GetProperty("products").EnumerateArray()
            .ToDictionary(p => p.GetProperty("id").GetString()!, p => p.GetProperty("priceMinor").GetInt64());
        Assert.Equal(new Dictionary<string, long> { [menu.Espresso] = 2_500, [menu.Couscous] = 26_000 }, products);

        // Server-side checks (another phone at the table): no price is accepted from the client, hidden or sold-out
        // products, quantities, CSRF, foreign origin.
        var probe = NewCustomer();
        await Auth.JsonAsync(await probe.PostAsync("v1/qr/scan", new { code = codes[1] }), HttpStatusCode.OK);
        await Auth.ErrorAsync(await probe.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Hidden, 1, null))), HttpStatusCode.Conflict, "product_unavailable");
        await Auth.ErrorAsync(await probe.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.SoldOut, 1, null))), HttpStatusCode.Conflict, "product_unavailable");
        await Auth.ErrorAsync(await probe.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 21, null))), HttpStatusCode.BadRequest, "invalid_request");
        var withPrice = new { operationId = Wait.NewId(), customerName = (string?)null, lines = new[] { new { productId = menu.Espresso, quantity = 1, note = (string?)null, priceMinor = 1 } } };
        Assert.Equal(HttpStatusCode.BadRequest, (await probe.PostAsync("v1/qr/orders", withPrice)).StatusCode); // unknown member refused
        Assert.Equal(HttpStatusCode.Forbidden, (await probe.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 1, null)), csrf: false)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await probe.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 1, null)), origin: "https://evil.example")).StatusCode);
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM qr_submissions"));

        // Idempotent: the same operation is one submission; reusing its id for another content is refused.
        var op = Wait.NewId();
        var first = await Auth.JsonAsync(await customer.PostAsync("v1/qr/orders", Order(op, (menu.Espresso, 2, "Bien chaud"), (menu.Couscous, 1, null))), HttpStatusCode.OK);
        var again = await Auth.JsonAsync(await customer.PostAsync("v1/qr/orders", Order(op, (menu.Espresso, 2, "Bien chaud"), (menu.Couscous, 1, null))), HttpStatusCode.OK);
        Assert.Equal(first.GetProperty("id").GetString(), again.GetProperty("id").GetString());
        Assert.Equal(31_000, first.GetProperty("totalMinor").GetInt64());
        await Auth.ErrorAsync(await customer.PostAsync("v1/qr/orders", Order(op, (menu.Espresso, 1, null))), HttpStatusCode.Conflict, "operation_conflict");
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM qr_submissions"));
        var id = first.GetProperty("id").GetString()!;

        // Staff approval (default): delivered to the gateway, shown "received" — never accepted before the gateway says so.
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM qr_requests WHERE id = $id AND status = 'pending'", ("$id", id)) == 1, "request on the gateway", 30);
        await UntilAsync(async () => Status(await customer.SessionAsync(), id) == "received", "customer sees it received", 30);
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM qr_requests"));
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM shared_orders"));

        // Another customer at the same table sees none of these orders.
        var neighbour = NewCustomer();
        Assert.Empty((await Auth.JsonAsync(await neighbour.PostAsync("v1/qr/scan", new { code = codes[1] }), HttpStatusCode.OK)).GetProperty("orders").EnumerateArray());

        // Automatic mode: the next submission is applied by the gateway through the regular order path, once.
        var settings = (await Auth.JsonAsync(await _owner.GetAsync(Qr(branch.BranchId)), HttpStatusCode.OK)).GetProperty("settings").GetProperty("version").GetInt32();
        await Auth.JsonAsync(await _owner.PutAsync($"{Qr(branch.BranchId)}/settings", new { expectedVersion = settings, enabled = true, mode = "auto" }), HttpStatusCode.OK);
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM qr_state WHERE mode = 'auto'") == 1, "auto mode on the gateway", 30);
        var auto = (await Auth.JsonAsync(await customer.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Couscous, 1, "Sans piment"))), HttpStatusCode.OK)).GetProperty("id").GetString()!;
        await UntilAsync(async () => Status(await customer.SessionAsync(), auto) == "accepted", "accepted automatically", 30);
        var order = (await customer.SessionAsync()).GetProperty("orders").EnumerateArray().Single(o => o.GetProperty("id").GetString() == auto);
        Assert.True(order.GetProperty("orderNumber").GetInt32() >= 1);
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM shared_orders WHERE table_id = 't1'"));
        Assert.True(branch.Gateway.Count("SELECT COUNT(*) FROM prep_tickets WHERE operation_id = $op AND terminal_name = 'Commande QR client'", ("$op", auto)) >= 1);
        Assert.Equal("received", Status(await customer.SessionAsync(), id)); // the first one still waits for the staff

        // The table's order moves to another table: the customer's session (bound to it) ends.
        await till.WaitUntilAsync(() => till.Client.Snapshot().Orders.Any(o => o.TableId == "t1"), "till sees the QR order");
        var placed = till.Client.Snapshot().Orders.Single(o => o.TableId == "t1");
        await till.Client.TransferOrderAsync(Wait.NewId(), placed.Id, placed.Version, "t2");
        await UntilAsync(async () => (await customer.GetAsync("v1/qr/session")).StatusCode == HttpStatusCode.Unauthorized, "session ended with the table", 30);
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM qr_sessions WHERE ended_reason = 'table_closed'"));

        // A rotated code stops at once (scans and the sessions it opened).
        Assert.Equal(HttpStatusCode.OK, (await neighbour.GetAsync("v1/qr/session")).StatusCode);
        await Auth.JsonAsync(await _owner.PostAsync($"{Qr(branch.BranchId)}/tables/t1/rotate"), HttpStatusCode.OK);
        await Auth.ErrorAsync(await NewCustomer().PostAsync("v1/qr/scan", new { code = codes[1] }), HttpStatusCode.NotFound, "qr_code_invalid");
        Assert.Equal(HttpStatusCode.Unauthorized, (await neighbour.GetAsync("v1/qr/session")).StatusCode);

        // Nothing secret in the cloud's log.
        Assert.DoesNotContain(_cloud.Log, l => l.Contains(codes[1], StringComparison.Ordinal) || l.Contains(cookie.Value, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Ordering_is_refused_while_the_gateway_is_unconfirmed_and_tenants_stay_apart()
    {
        var menu = await MenuAsync();
        var (branch, _) = await BranchAsync();
        var codes = await CodesAsync(branch.BranchId);
        var customer = NewCustomer();
        await Auth.JsonAsync(await customer.PostAsync("v1/qr/scan", new { code = codes[2] }), HttpStatusCode.OK);
        await UntilAsync(async () => (await customer.SessionAsync()).GetProperty("session").GetProperty("available").GetBoolean(), "gateway presence confirmed", 30);

        // The gateway goes away: once its presence is older than the window, nothing can be submitted (and nothing is stored).
        await branch.Gateway.KillAsync();
        PostgresCluster.Instance.Execute(_cloud.Database, $"UPDATE branch_qr_settings SET gateway_seen_at = now() - interval '2 minutes' WHERE branch_id = '{branch.BranchId}'");
        var session = (await customer.SessionAsync()).GetProperty("session");
        Assert.False(session.GetProperty("available").GetBoolean());
        Assert.Equal("offline", session.GetProperty("unavailable").GetString());
        await Auth.ErrorAsync(await customer.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 1, null))), HttpStatusCode.Conflict, "qr_unavailable");
        Assert.Equal(0, _cloud.Count("SELECT COUNT(*) FROM qr_submissions"));

        // Back: ordering resumes, and a submission made just before the gateway polls again is delivered, not lost.
        await branch.Gateway.StartAsync();
        await UntilAsync(async () => (await customer.SessionAsync()).GetProperty("session").GetProperty("available").GetBoolean(), "gateway back", 45);
        var id = (await Auth.JsonAsync(await customer.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 1, null))), HttpStatusCode.OK)).GetProperty("id").GetString()!;
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM qr_requests WHERE id = $id", ("$id", id)) == 1, "delivered after the outage", 30);

        // Another tenant: its own code opens its own business only; this tenant's products cannot be ordered there.
        var otherOrg = _cloud.CreateOrganization("Autre groupe");
        var otherBusiness = _cloud.CreateBusiness(otherOrg, "Autre café");
        var otherBranch = _cloud.CreateBranch(otherBusiness, "Ailleurs");
        var code = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("pos-qr-table-v1\n" + code)));
        var layout = JsonSerializer.Serialize(new SyncFloor(1, [new SyncFloorSpace("s", "Salle")], [new SyncFloorTable("x1", 9, "s", "round", 0, 0, 84, 84, 2)]), SyncProtocol.Json);
        PostgresCluster.Instance.Execute(_cloud.Database, $"""
            UPDATE businesses SET currency = 'TND' WHERE id = '{otherBusiness}';
            INSERT INTO branch_floors (organization_id, business_id, branch_id, revision, layout, table_count, updated_at, last_sequence)
              VALUES ('{otherOrg}', '{otherBusiness}', '{otherBranch}', 1, '{layout}'::jsonb, 1, now(), 0);
            INSERT INTO branch_qr_settings (organization_id, business_id, branch_id, enabled, mode, version, updated_at, inbox_seq, delivered_seq, gateway_seen_at)
              VALUES ('{otherOrg}', '{otherBusiness}', '{otherBranch}', true, 'approval', 1, now(), 0, 0, now() + interval '1 hour');
            INSERT INTO qr_table_codes (organization_id, business_id, branch_id, id, table_id, code_hash, sealed_code, created_at)
              VALUES ('{otherOrg}', '{otherBusiness}', '{otherBranch}', gen_random_uuid(), 'x1', '{hash}', '\x00'::bytea, now());
            """);
        var stranger = NewCustomer();
        var there = await Auth.JsonAsync(await stranger.PostAsync("v1/qr/scan", new { code }), HttpStatusCode.OK);
        Assert.Equal("Autre café", there.GetProperty("session").GetProperty("businessName").GetString());
        Assert.Empty(there.GetProperty("orders").EnumerateArray());
        Assert.Empty((await Auth.JsonAsync(await stranger.GetAsync("v1/qr/menu"), HttpStatusCode.OK)).GetProperty("products").EnumerateArray());
        await Auth.ErrorAsync(await stranger.PostAsync("v1/qr/orders", Order(Wait.NewId(), (menu.Espresso, 1, null))), HttpStatusCode.Conflict, "product_unavailable");

        // The owner of this organization cannot reach the other tenant's QR settings; a forged code is refused before any lookup.
        Assert.Equal(HttpStatusCode.NotFound, (await _owner.GetAsync($"v1/organizations/{_org}/businesses/{otherBusiness}/branches/{otherBranch}/qr")).StatusCode);
        Assert.Contains((await _owner.GetAsync($"v1/organizations/{otherOrg}/businesses/{otherBusiness}/branches/{otherBranch}/qr")).StatusCode, new[] { HttpStatusCode.Forbidden, HttpStatusCode.NotFound });
        await Auth.ErrorAsync(await NewCustomer().PostAsync("v1/qr/scan", new { code = "../../etc/passwd" }), HttpStatusCode.NotFound, "qr_code_invalid");
        Assert.Equal(HttpStatusCode.Unauthorized, (await NewCustomer().GetAsync("v1/qr/menu")).StatusCode);
    }

    private static async Task UntilAsync(Func<Task<bool>> condition, string what, int timeoutSeconds)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        while (!await condition())
        {
            if (DateTime.UtcNow > deadline)
            {
                throw new TimeoutException($"Timed out waiting for: {what}");
            }

            await Task.Delay(250);
        }
    }

    private static string? Status(JsonElement state, string id) =>
        state.GetProperty("orders").EnumerateArray().FirstOrDefault(o => o.GetProperty("id").GetString() == id) is { ValueKind: JsonValueKind.Object } o
            ? o.GetProperty("status").GetString()
            : null;

    /// <summary>A customer's phone browser: its own cookie jar, same-origin requests carrying the page's header.</summary>
    private sealed class Customer : IDisposable
    {
        public const string CookieName = "__Host-pos_qr";
        private static int s_next;
        private readonly CloudProcess _cloud;

        public Customer(CloudProcess cloud)
        {
            _cloud = cloud;
            Http = cloud.Http(source: IPAddress.Parse($"127.0.1.{1 + (Interlocked.Increment(ref s_next) % 250)}"), cookies: Cookies);
        }

        public CookieContainer Cookies { get; } = new();

        public HttpClient Http { get; }

        public Task<HttpResponseMessage> PostAsync(string path, object body, bool csrf = true, string? origin = null)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, body.GetType(), options: SyncProtocol.Json) };
            if (csrf)
            {
                request.Headers.Add("X-QR-Request", "1");
            }

            request.Headers.Add("Origin", origin ?? CloudProcess.PublicOrigin);
            return Http.SendAsync(request);
        }

        public Task<HttpResponseMessage> GetAsync(string path) => Http.GetAsync(path);

        public async Task<JsonElement> SessionAsync() => await Auth.JsonAsync(await GetAsync("v1/qr/session"), HttpStatusCode.OK);

        public void Dispose() => Http.Dispose();
    }
}
