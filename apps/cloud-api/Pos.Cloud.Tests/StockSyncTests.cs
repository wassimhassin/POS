using System.Net;
using System.Text.Json;
using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.4G (doc 28): stock between a real gateway (the authority) and the cloud. Till movements and paid sales reach the
/// dashboard (mirror and immutable ledger); dashboard changes are commands the branch applies in order, refused ones
/// reported back; alerts become notifications, and out-of-stock alerts are emailed to members who opted in; the customer
/// QR menu follows the stock and a price changed since the customer's order is never applied silently.
/// </summary>
public sealed class StockSyncTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<IAsyncDisposable> _branches = [];
    private UserClient _owner = null!;
    private string _email = "";
    private Guid _org;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _org = _cloud.CreateOrganization("Groupe");
        _business = _cloud.CreateBusiness(_org, "Café Yasmine");
        _owner = new UserClient(_cloud);
        _email = Auth.NewEmail("owner");
        await Auth.RegisterVerifiedAsync(_cloud, _owner, _email);
        await Auth.LoginAsync(_owner, _email);
        await Auth.EnableTotpAsync(_owner);
        _cloud.Admin("owner-invite", "--org", _org.ToString(), "--email", _email);
        var token = Auth.LatestToken(_cloud, _email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await _owner.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        await Auth.JsonAsync(await _owner.PutAsync($"{Org}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        foreach (var b in _branches)
        {
            await b.DisposeAsync();
        }

        _owner.Dispose();
        await _cloud.DisposeAsync();
    }

    private string Org => $"v1/organizations/{_org}";

    private string Catalog => $"{Org}/businesses/{_business}/catalog";

    private async Task<string> ProductAsync(string category, string name, long price, bool qr) =>
        (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog}/products", new { categoryId = category, name, priceMinor = price, destination = "bar", qrEnabled = qr }),
            HttpStatusCode.Created)).GetProperty("id").GetString()!;

    private async Task<(BranchUnderTest Branch, SimTerminal Till, string Espresso, string Tea)> BranchAsync()
    {
        var drinks = (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog}/categories", new { name = "Boissons", sortOrder = 0 }), HttpStatusCode.Created)).GetProperty("id").GetString()!;
        var espresso = await ProductAsync(drinks, "Café express", 2_500, qr: true);
        var tea = await ProductAsync(drinks, "Thé à la menthe", 3_000, qr: true);
        var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        _branches.Add(branch);
        var till = await branch.TerminalAsync("Caisse A");
        var revision = _cloud.Count("SELECT catalog_revision FROM businesses WHERE id = @p0", _business);
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(staged_revision, -1) FROM catalog_state") == revision, "cloud catalog staged", 30);
        branch.Gateway.Run("catalog-adopt");
        await till.WaitUntilAsync(() => till.Client.Catalog?.Revision == revision, "till on the cloud catalog");
        return (branch, till, espresso, tea);
    }

    private long Cloud(string sql, params object[] p) => _cloud.Count(sql, p);

    private static async Task UntilAsync(Func<Task<bool>> condition, string what, int timeoutSeconds = 30)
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

    [Fact]
    public async Task Stock_flows_between_branch_and_dashboard_and_raises_alerts()
    {
        var (branch, till, espresso, _) = await BranchAsync();
        await Auth.JsonAsync(await _owner.PutAsync($"{Org}/notification-preferences", new { stockEmail = true }), HttpStatusCode.OK);

        // Till: tracking and an entry reach the cloud mirror and its ledger.
        await till.Client.StockSettingsAsync(new StockSettingsRequest(Wait.NewId(), espresso, true, 3, "pièce"));
        await till.Client.StockMoveAsync(new StockMoveRequest(Wait.NewId(), espresso, StockKinds.In, 6, "Livraison", null));
        await Wait.UntilAsync(() => Cloud("SELECT COALESCE(MAX(quantity), -1) FROM branch_stock_items WHERE product_id = @p0 AND tracked", espresso) == 6, "mirror at 6");
        var overview = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/stock"), HttpStatusCode.OK);
        var level = overview.GetProperty("products").EnumerateArray().Single(p => p.GetProperty("id").GetString() == espresso).GetProperty("levels")[0];
        Assert.Equal(("ok", 6), (level.GetProperty("status").GetString(), level.GetProperty("quantity").GetInt32()));

        // Dashboard: a withdrawal is a command applied by the branch (attributed, in order); a refused one comes back refused.
        var commands = $"{Org}/businesses/{_business}/branches/{branch.BranchId}/stock/commands";
        await Auth.ErrorAsync(await _owner.PostAsync(commands, new { kind = "move", productId = espresso, moveKind = "out", quantity = 2, reason = "Cadeau" }), HttpStatusCode.BadRequest, "invalid_request");
        var cmd = await Auth.JsonAsync(await _owner.PostAsync(commands, new { kind = "move", productId = espresso, moveKind = "out", quantity = 3, reason = "Perte / casse" }), HttpStatusCode.OK);
        Assert.Equal("pending", cmd.GetProperty("status").GetString());
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT quantity FROM stock_items WHERE product_id = $p", ("$p", espresso)) == 3, "applied by the branch", 30);
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM stock_commands WHERE id = @p0 AND status = 'applied'", Guid.Parse(cmd.GetProperty("id").GetString()!)) == 1, "command applied", 30);
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM stock_movements WHERE by_name LIKE '%(tableau de bord)' AND reason = 'Perte / casse'"));
        var refused = await Auth.JsonAsync(await _owner.PostAsync(commands, new { kind = "move", productId = espresso, moveKind = "out", quantity = 9, reason = "Périmé" }), HttpStatusCode.OK);
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM stock_commands WHERE id = @p0 AND status = 'refused' AND error LIKE 'Sortie impossible%'",
            Guid.Parse(refused.GetProperty("id").GetString()!)) == 1, "command refused and reported", 30);
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM notifications WHERE kind = 'stock_low' AND product_id = @p0", espresso) == 1, "low-stock notification", 30);

        // A paid sale deducts once at the branch; reaching 0 notifies and emails the member who opted in.
        await till.Client.OpenCashSessionAsync(Wait.NewId(), new OpenCashSessionRequest("", 50_000, null));
        var order = (await till.Client.CreateOrderAsync(Wait.NewId(), null)).Order;
        order = (await till.Client.AddItemAsync(Wait.NewId(), order.Id, espresso, 3)).Order;
        order = (await till.Client.SubmitAsync(Wait.NewId(), order.Id, order.Version)).Order;
        await till.Client.RecordPaymentAsync(Wait.NewId(), order.Id, new RecordPaymentRequest(Wait.NewId(), order.Version, PaymentMethods.Card, order.TotalMinor));
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM stock_movements WHERE kind = 'sale' AND product_id = @p0 AND next = 0", espresso) == 1, "sale in the cloud ledger", 30);
        try
        {
            await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM notifications WHERE kind = 'stock_out' AND emailed_at IS NOT NULL") == 1, "out-of-stock alert emailed", 30);
        }
        catch (TimeoutException)
        {
            throw new TimeoutException($"out={Cloud("SELECT COUNT(*) FROM notifications WHERE kind = 'stock_out'")} prefs={Cloud("SELECT COUNT(*) FROM notification_preferences WHERE stock_email")} "
                + $"members={Cloud("SELECT COUNT(*) FROM organization_memberships WHERE organization_id = @p0 AND revoked_at IS NULL", _org)} "
                + $"items={Cloud("SELECT COUNT(*) FROM branch_stock_items WHERE quantity = 0")} log={string.Join(" | ", _cloud.Log.Where(l => l.Contains("fail", StringComparison.OrdinalIgnoreCase) || l.Contains("xception", StringComparison.Ordinal)).Take(3))}");
        }
        await Wait.UntilAsync(() => Directory.GetFiles(_cloud.MailDirectory, "*.eml").Any(f => File.ReadAllText(f).Contains("Rupture", StringComparison.Ordinal)), "alert email delivered", 30);
        var list = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/notifications"), HttpStatusCode.OK);
        Assert.Equal(2, list.GetProperty("unread").GetInt32());
        Assert.Equal(0, (await Auth.JsonAsync(await _owner.PostAsync($"{Org}/notifications/read", new { ids = (string[]?)null }), HttpStatusCode.OK)).GetProperty("unread").GetInt32());
        var moves = await Auth.JsonAsync(await _owner.GetAsync($"{Org}/businesses/{_business}/stock/movements?productId={espresso}"), HttpStatusCode.OK);
        Assert.Equal(["sale", "out", "in"], moves.EnumerateArray().Select(m => m.GetProperty("kind").GetString()!).ToArray());

        // The cloud ledger is append-only too; another business's stock is out of reach.
        Assert.ThrowsAny<Exception>(() => PostgresCluster.Instance.Execute(_cloud.Database, "UPDATE stock_movements SET delta = 0"));
        Assert.Equal(HttpStatusCode.NotFound, (await _owner.PostAsync($"{Org}/businesses/{Guid.NewGuid()}/branches/{branch.BranchId}/stock/commands",
            new { kind = "policy", blockOversell = false })).StatusCode);
    }

    [Fact]
    public async Task The_qr_menu_follows_the_stock_and_a_changed_price_is_refused_not_applied()
    {
        var (branch, till, espresso, tea) = await BranchAsync();
        var floor = await till.Client.FloorAsync();
        await till.Client.SaveFloorAsync(Wait.NewId(), new SaveFloorRequest("", floor.Revision, [new FloorSpace("salle", "Salle")],
            [new FloorTable("t1", 1, "salle", TableShapes.Round, 40, 40, 84, 84, 2)]));
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM branch_floors WHERE branch_id = @p0 AND table_count = 1", branch.BranchId) == 1, "floor in the cloud");
        var qr = $"{Org}/businesses/{_business}/branches/{branch.BranchId}/qr";
        var info = await Auth.JsonAsync(await _owner.GetAsync(qr), HttpStatusCode.OK);
        await Auth.JsonAsync(await _owner.PutAsync($"{qr}/settings", new { expectedVersion = info.GetProperty("settings").GetProperty("version").GetInt32(), enabled = true, mode = "auto" }), HttpStatusCode.OK);
        var code = (await Auth.JsonAsync(await _owner.PostAsync($"{qr}/codes"), HttpStatusCode.OK)).GetProperty("tables")[0].GetProperty("url").GetString()!.Split('/')[^1];
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COUNT(*) FROM qr_state WHERE mode = 'auto'") == 1, "auto mode on the gateway", 30);

        // Tea tracked with nothing left: off the customer menu.
        await till.Client.StockSettingsAsync(new StockSettingsRequest(Wait.NewId(), tea, true, 2, "pièce"));
        await Wait.UntilAsync(() => Cloud("SELECT COUNT(*) FROM branch_stock_items WHERE product_id = @p0 AND tracked", tea) == 1, "tea tracked in the cloud");
        using var customer = _cloud.Http(cookies: new CookieContainer());
        customer.DefaultRequestHeaders.Add("X-QR-Request", "1");
        customer.DefaultRequestHeaders.Add("Origin", CloudProcess.PublicOrigin);
        Assert.Equal(HttpStatusCode.OK, (await customer.PostAsync("v1/qr/scan", JsonContent(new { code }))).StatusCode);
        await UntilAsync(async () => (await Auth.JsonAsync(await customer.GetAsync("v1/qr/session"), HttpStatusCode.OK)).GetProperty("session").GetProperty("available").GetBoolean(), "ordering open");
        var menu = await Auth.JsonAsync(await customer.GetAsync("v1/qr/menu"), HttpStatusCode.OK);
        Assert.Equal([espresso], menu.GetProperty("products").EnumerateArray().Select(p => p.GetProperty("id").GetString()!).ToArray());

        // The branch price differs from the cloud's (not yet synchronized): the order is refused with the reason, never repriced.
        branch.ExecuteGatewaySql($"INSERT INTO catalog_write_guard VALUES (1); UPDATE products SET price_minor = 2800 WHERE id = '{espresso}'; DELETE FROM catalog_write_guard;");
        var order = new { operationId = Wait.NewId(), customerName = (string?)null, lines = new[] { new { productId = espresso, quantity = 1, note = (string?)null } } };
        var sent = await Auth.JsonAsync(await customer.PostAsync("v1/qr/orders", JsonContent(order)), HttpStatusCode.OK);
        var id = sent.GetProperty("id").GetString();
        await UntilAsync(async () => (await Auth.JsonAsync(await customer.GetAsync("v1/qr/session"), HttpStatusCode.OK)).GetProperty("orders").EnumerateArray()
            .Any(o => o.GetProperty("id").GetString() == id && o.GetProperty("status").GetString() == "rejected" && o.GetProperty("reason").GetString()!.StartsWith("Prix modifié", StringComparison.Ordinal)),
            "refused for a changed price");
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM shared_orders"));
    }

    private static StringContent JsonContent(object body) => new(JsonSerializer.Serialize(body, SyncProtocol.Json), System.Text.Encoding.UTF8, "application/json");
}
