using System.Net;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Npgsql;
using Pos.Core;
using Pos.Core.Catalog;
using Pos.Core.Gateway;
using Pos.Core.Orders;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Phase 2.2B (doc 19): the business catalog managed in the cloud reaches real gateway processes and their tills —
/// explicit adoption of the first snapshot, updates, archive/restore, outages, interrupted application, refused snapshots,
/// tenant isolation — while recorded sales keep their prices.
/// </summary>
public sealed class CatalogSyncTests : IAsyncLifetime
{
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
        await Auth.JsonAsync(await _owner.PutAsync($"{OrgPath}/businesses/{_business}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
    }

    public async Task DisposeAsync()
    {
        _owner.Dispose();
        await _cloud.DisposeAsync();
    }

    private string OrgPath => $"v1/organizations/{_org}";

    private string Catalog(Guid business) => $"{OrgPath}/businesses/{business}/catalog";

    private sealed record Menu(string Drinks, string Food, string Espresso, string Couscous, string Makroudh);

    private async Task<string> CategoryAsync(string name, int sortOrder, Guid? business = null) =>
        (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog(business ?? _business)}/categories", new { name, sortOrder }), HttpStatusCode.Created)).GetProperty("id").GetString()!;

    private async Task<string> ProductAsync(string categoryId, string name, long priceMinor, string destination, string? sku = null, Guid? business = null) =>
        (await Auth.JsonAsync(await _owner.PostAsync($"{Catalog(business ?? _business)}/products", new { categoryId, name, priceMinor, destination, sku }), HttpStatusCode.Created))
            .GetProperty("id").GetString()!;

    private async Task<int> ProductVersionAsync(string productId) =>
        (await Auth.JsonAsync(await _owner.GetAsync($"{Catalog(_business)}/products/{productId}"), HttpStatusCode.OK)).GetProperty("version").GetInt32();

    private async Task PriceAsync(string productId, long priceMinor) =>
        await Auth.JsonAsync(await _owner.PatchAsync($"{Catalog(_business)}/products/{productId}", new { priceMinor, expectedVersion = await ProductVersionAsync(productId) }), HttpStatusCode.OK);

    private async Task LifecycleAsync(string kind, string id, string action)
    {
        var path = $"{Catalog(_business)}/{kind}/{id}";
        var version = (await Auth.JsonAsync(await _owner.GetAsync(path), HttpStatusCode.OK)).GetProperty("version").GetInt32();
        await Auth.JsonAsync(await _owner.PostAsync($"{path}/{action}", new { expectedVersion = version }), HttpStatusCode.OK);
    }

    private async Task<Menu> MenuAsync()
    {
        var drinks = await CategoryAsync("Boissons chaudes", 0);
        var food = await CategoryAsync("Plats", 1);
        return new Menu(drinks, food,
            await ProductAsync(drinks, "Café express", 2500, "bar", "CAF-1"),
            await ProductAsync(food, "Couscous à l’agneau", 28000, "cuisine"),
            await ProductAsync(food, "Makroudh", 2000, "comptoir"));
    }

    private long CloudRevision(Guid? business = null) => _cloud.Count("SELECT catalog_revision FROM businesses WHERE id = @p0", business ?? _business);

    private static long GatewayRevision(BranchUnderTest branch) =>
        branch.Gateway.Count("SELECT COALESCE((SELECT revision FROM catalog_state WHERE id = 1 AND mode = 'cloud'), -1)");

    private static string? CatalogError(BranchUnderTest branch)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(branch.Gateway.DataDir, "gateway.db"), Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT last_error FROM catalog_state WHERE id = 1";
        return command.ExecuteScalar() as string;
    }

    private static long TillCount(SimTerminal till, string sql)
    {
        using var connection = till.Database.OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return Convert.ToInt64(command.ExecuteScalar(), System.Globalization.CultureInfo.InvariantCulture);
    }

    private static IReadOnlyList<Product> TillMenu(SimTerminal till) => new ProductRepository(till.Database).ListActive();

    /// <summary>The gateway and its connected tills have the cloud's current revision (pushed, no reconnection).</summary>
    private async Task SyncedAsync(BranchUnderTest branch, params SimTerminal[] tills)
    {
        var revision = CloudRevision();
        await Wait.UntilAsync(() => GatewayRevision(branch) == revision, $"gateway on catalog revision {revision}", 30);
        foreach (var till in tills)
        {
            await till.WaitUntilAsync(() => till.Client.Catalog?.Revision == revision, $"till on catalog revision {revision}");
        }
    }

    private async Task<(BranchUnderTest Branch, SimTerminal Till, Menu Menu)> AdoptedAsync()
    {
        var menu = await MenuAsync();
        var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        var till = await branch.TerminalAsync("Caisse A");
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(staged_revision, -1) FROM catalog_state") == CloudRevision(), "cloud catalog staged", 30);
        branch.Gateway.Run("catalog-adopt");
        await SyncedAsync(branch, till);
        return (branch, till, menu);
    }

    private static async Task<SharedOrder> SellAsync(SimTerminal till, string productId, int quantity = 1, bool submit = true)
    {
        var order = (await till.Client.CreateOrderAsync(Wait.NewId(), null)).Order;
        order = (await till.Client.AddItemAsync(Wait.NewId(), order.Id, productId, quantity)).Order;
        return submit ? (await till.Client.SubmitAsync(Wait.NewId(), order.Id, order.Version)).Order : order;
    }

    [Fact]
    public async Task The_first_cloud_catalog_is_staged_then_adopted_explicitly_without_losing_local_data_and_reaches_the_tills()
    {
        var menu = await MenuAsync();
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _org, _business, "Centre", catalogPollSeconds: 1);
        var till = await branch.TerminalAsync("Caisse A");
        var open = (await till.Client.CreateOrderAsync(Wait.NewId(), "Table 1")).Order;
        open = (await till.Client.AddItemAsync(Wait.NewId(), open.Id, "p-espresso", 1)).Order;

        // Migration of an existing gateway: the cloud catalog is only staged; the branch keeps selling its own catalog.
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(staged_revision, -1) FROM catalog_state") == CloudRevision(), "cloud catalog staged", 30);
        Assert.Equal(-1, GatewayRevision(branch));
        Assert.Equal(12, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE source = 'local' AND is_active = 1"));
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE source = 'cloud'"));
        Assert.Contains(TillMenu(till), p => p.Id == "p-espresso");
        Assert.Contains("catalog-adopt", branch.Gateway.Run("status"), StringComparison.Ordinal);

        // Explicit adoption: applied atomically by the running gateway and pushed to the connected till.
        Assert.Contains("révision", branch.Gateway.Run("catalog-adopt"), StringComparison.Ordinal);
        await SyncedAsync(branch, till);
        Assert.Equal(3, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE source = 'cloud' AND is_active = 1"));
        Assert.Equal(12, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE source = 'local'")); // kept, archived
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE source = 'local' AND is_active = 1"));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM catalog_history WHERE kind = 'adopted' AND previous LIKE '%p-espresso%' AND previous LIKE '%Pizza margherita%'"));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE id = @id AND station_id = 'kitchen' AND destination = 'cuisine' AND price_minor = 28000",
            ("@id", menu.Couscous)));
        Assert.Contains("géré par le cloud", branch.Gateway.Run("status"), StringComparison.Ordinal);
        Assert.Equal(2, branch.Gateway.RunRaw("catalog-adopt").ExitCode); // already adopted

        var tillMenu = TillMenu(till);
        Assert.Equal([menu.Espresso, menu.Couscous, menu.Makroudh], tillMenu.Select(p => p.Id));
        Assert.Equal(("CAF-1", 2500L, "TND", "bar"), (tillMenu[0].Sku, tillMenu[0].PriceMinor, tillMenu[0].Currency, tillMenu[0].StationId));
        Assert.Equal("counter", tillMenu[2].StationId);
        Assert.Equal(0, TillCount(till, "SELECT COUNT(*) FROM products WHERE source = 'local' AND is_active = 1"));
        Assert.Equal(12, TillCount(till, "SELECT COUNT(*) FROM products WHERE source = 'local'"));

        // Direct sale on the till (local draft) prices from the cloud catalog.
        var draft = new DraftOrderRepository(till.Database).Save(null, [new(menu.Couscous, 2)]);
        Assert.Equal(("Couscous à l’agneau", 28000L, 56000L), (draft.Lines[0].Name, draft.Lines[0].UnitPriceMinor, draft.Lines[0].LineTotalMinor));

        // The order opened before the adoption keeps its line (name, price) and stays editable; the local product cannot be added anew.
        open = (await till.Client.SetQuantityAsync(Wait.NewId(), open.Id, "p-espresso", 3, open.Version)).Order;
        Assert.Equal((2500L, 3), (open.Lines[0].UnitPriceMinor, open.Lines[0].Quantity));
        var refused = await Assert.ThrowsAsync<PosValidationException>(() => till.Client.AddItemAsync(Wait.NewId(), open.Id, "p-pizza", 1));
        Assert.Equal("unknown_product", refused.Code);
        open = (await till.Client.AddItemAsync(Wait.NewId(), open.Id, menu.Couscous, 1)).Order;
        var couscousLine = Assert.Single(open.Lines, l => l.ProductId == menu.Couscous);
        Assert.Equal(("Couscous à l’agneau", 28000L, "kitchen"), (couscousLine.Name, couscousLine.UnitPriceMinor, couscousLine.StationId));
        open = (await till.Client.SubmitAsync(Wait.NewId(), open.Id, open.Version)).Order;

        // Reporting flow preserved: orders and the branch catalog (cloud products only) reach the cloud.
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, [open]);
        Assert.Equal(3, _cloud.Count("SELECT COUNT(*) FROM branch_products WHERE branch_id = @p0", branch.BranchId));

        // Local edits can no longer change the cloud-managed catalog (enforced by the gateway database).
        foreach (var sql in new[]
        {
            $"UPDATE products SET price_minor = 1 WHERE id = '{menu.Espresso}'",
            "UPDATE products SET is_active = 1 WHERE id = 'p-pizza'",
            "INSERT INTO products (id, sku, name, category, price_minor, currency) VALUES ('p-x', 'X-1', 'X', 'X', 1, 'TND')",
            $"DELETE FROM products WHERE id = '{menu.Makroudh}'",
            "DELETE FROM catalog_categories",
        })
        {
            var blocked = Assert.Throws<SqliteException>(() => branch.ExecuteGatewaySql(sql));
            Assert.Contains("catalog_cloud_managed", blocked.Message, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task Price_changes_archives_and_restores_reach_the_gateway_and_tills_while_recorded_and_open_orders_keep_their_prices()
    {
        var (branch, till, menu) = await AdoptedAsync();
        await using var _ = branch;
        var sold = await SellAsync(till, menu.Espresso, 2);
        var open = await SellAsync(till, menu.Espresso, 1, submit: false);
        await branch.WaitSyncedAsync(_cloud);

        // Price change: future sales only.
        await PriceAsync(menu.Espresso, 3000);
        await SyncedAsync(branch, till);
        Assert.Equal(3000, TillMenu(till).Single(p => p.Id == menu.Espresso).PriceMinor);
        open = (await till.Client.SetQuantityAsync(Wait.NewId(), open.Id, menu.Espresso, 2, open.Version)).Order;
        Assert.Equal((2500L, 5000L), (open.Lines[0].UnitPriceMinor, open.TotalMinor)); // the open order keeps the price of its line
        var after = await SellAsync(till, menu.Espresso, 1);
        Assert.Equal(3000, after.Lines[0].UnitPriceMinor);
        await branch.WaitSyncedAsync(_cloud);
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_lines WHERE order_id = @p0 AND unit_price_minor = 2500 AND line_total_minor = 5000", Guid.Parse(sold.Id)));
        Assert.Equal(1, _cloud.Count("SELECT COUNT(*) FROM order_lines WHERE order_id = @p0 AND unit_price_minor = 3000", Guid.Parse(after.Id)));

        // Archive: off the tills and refused by the gateway; restore: back.
        await LifecycleAsync("products", menu.Makroudh, "archive");
        await SyncedAsync(branch, till);
        Assert.DoesNotContain(TillMenu(till), p => p.Id == menu.Makroudh);
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE id = @id AND is_active = 0", ("@id", menu.Makroudh))); // kept
        Assert.Equal("unknown_product", (await Assert.ThrowsAsync<PosValidationException>(() => SellAsync(till, menu.Makroudh))).Code);
        await LifecycleAsync("products", menu.Makroudh, "restore");
        await SyncedAsync(branch, till);
        Assert.Equal(2000, (await SellAsync(till, menu.Makroudh)).Lines[0].UnitPriceMinor);

        // Archived category (after archiving its products): mirrored, its products off the tills; restored the same way.
        await LifecycleAsync("products", menu.Couscous, "archive");
        await LifecycleAsync("products", menu.Makroudh, "archive");
        await LifecycleAsync("categories", menu.Food, "archive");
        await SyncedAsync(branch, till);
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM catalog_categories WHERE id = @id AND archived = 1", ("@id", menu.Food)));
        Assert.Equal([menu.Espresso], TillMenu(till).Select(p => p.Id));
        await LifecycleAsync("categories", menu.Food, "restore");
        await LifecycleAsync("products", menu.Couscous, "restore");
        await SyncedAsync(branch, till);
        Assert.Equal([menu.Espresso, menu.Couscous], TillMenu(till).Select(p => p.Id));

        // A new product and a renamed one reach a till that was offline, at its reconnection.
        await till.StopAsync();
        var tea = await ProductAsync(menu.Drinks, "Thé à la menthe", 2000, "bar");
        await Auth.JsonAsync(await _owner.PatchAsync($"{Catalog(_business)}/products/{menu.Espresso}", new { name = "Espresso", expectedVersion = await ProductVersionAsync(menu.Espresso) }), HttpStatusCode.OK);
        await Wait.UntilAsync(() => GatewayRevision(branch) == CloudRevision(), "gateway updated while the till is off", 30);
        await using var reopened = SimTerminal.Reopen(till.DataDir);
        Assert.Equal([menu.Espresso, menu.Couscous], TillMenu(reopened).Select(p => p.Id)); // last applied catalog, before reconnecting
        reopened.Start();
        await reopened.WaitConnectedAsync();
        await SyncedAsync(branch, reopened);
        var latest = TillMenu(reopened);
        Assert.Equal([menu.Espresso, tea, menu.Couscous], latest.Select(p => p.Id));
        Assert.Equal("Espresso", latest[0].Name);

        // Every revision applied once, in order, on the gateway.
        Assert.Equal(CloudRevision(), branch.Gateway.Count("SELECT MAX(revision) FROM catalog_history"));
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM (SELECT revision FROM catalog_history GROUP BY revision HAVING COUNT(*) > 1)"));
    }

    [Fact]
    public async Task The_catalog_in_service_survives_outages_restarts_and_an_interrupted_application()
    {
        var (branch, till, menu) = await AdoptedAsync();
        await using var _ = branch;
        var adopted = GatewayRevision(branch);

        // Internet outage and a gateway restart while offline: the last valid catalog stays in service.
        await _cloud.KillAsync();
        Assert.Equal(28000, (await SellAsync(till, menu.Couscous)).Lines[0].UnitPriceMinor);
        await branch.Gateway.KillAsync();
        await branch.Gateway.StartAsync();
        await till.WaitConnectedAsync();
        Assert.Equal(adopted, GatewayRevision(branch));
        Assert.Equal(2500, (await SellAsync(till, menu.Espresso)).Lines[0].UnitPriceMinor);
        await Wait.UntilAsync(() => CatalogError(branch)?.Contains("conservé", StringComparison.Ordinal) == true, "outage recorded for the catalog", 30);

        // Reconnection: pending sales sync and the next revision is applied.
        await _cloud.StartAsync();
        await PriceAsync(menu.Espresso, 3100);
        await SyncedAsync(branch, till);
        await Wait.UntilAsync(() => CatalogError(branch) is null, "catalog check recovered", 30);
        await branch.WaitSyncedAsync(_cloud);

        // Interrupted application (gateway killed inside the snapshot transaction): nothing partial, applied after restart.
        var before = GatewayRevision(branch);
        await branch.Gateway.KillAsync();
        branch.Gateway.WithEnvironment("POS_GATEWAY_FAULT_CATALOG_APPLY", "crash_during_apply");
        await branch.Gateway.StartAsync();
        await PriceAsync(menu.Espresso, 3200);
        await PriceAsync(menu.Couscous, 29000);
        await branch.Gateway.WaitForExitAsync(TimeSpan.FromSeconds(60));
        Assert.Equal(before, GatewayRevision(branch));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE id = @e AND price_minor = 3100", ("@e", menu.Espresso)));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE id = @c AND price_minor = 28000", ("@c", menu.Couscous)));
        Assert.Equal(0, branch.Gateway.Count("SELECT COUNT(*) FROM catalog_write_guard"));
        branch.Gateway.WithoutEnvironment("POS_GATEWAY_FAULT_CATALOG_APPLY");
        await branch.Gateway.StartAsync();
        await till.WaitConnectedAsync();
        await SyncedAsync(branch, till);
        Assert.Equal((3200L, 29000L), (TillMenu(till)[0].PriceMinor, TillMenu(till).Single(p => p.Id == menu.Couscous).PriceMinor));
        Assert.Contains("géré par le cloud", branch.Gateway.Run("status"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Tampered_foreign_and_stale_snapshots_are_refused_and_the_catalog_in_service_is_kept()
    {
        var (branch, till, menu) = await AdoptedAsync();
        await using var _ = branch;
        var inService = GatewayRevision(branch);
        bool Espresso(long price) => branch.Gateway.Count("SELECT COUNT(*) FROM products WHERE id = @e AND price_minor = @p", ("@e", menu.Espresso), ("@p", price)) == 1;

        // Altered after download (its SHA-256 no longer matches): refused.
        await branch.Gateway.KillAsync();
        branch.Gateway.WithEnvironment("POS_GATEWAY_FAULT_CATALOG", "tamper");
        await branch.Gateway.StartAsync();
        await PriceAsync(menu.Espresso, 4000);
        await Wait.UntilAsync(() => CatalogError(branch)?.Contains("SHA-256", StringComparison.Ordinal) == true, "tampered snapshot refused", 30);
        Assert.Equal(inService, GatewayRevision(branch));
        Assert.True(Espresso(2500));

        // A snapshot of another business than the gateway's: refused.
        await branch.Gateway.KillAsync();
        branch.Gateway.WithoutEnvironment("POS_GATEWAY_FAULT_CATALOG");
        var other = _cloud.CreateBusiness(_org, "Restaurant");
        branch.ExecuteGatewaySql($"UPDATE cloud_link SET business_id = '{other}'");
        await branch.Gateway.StartAsync();
        await Wait.UntilAsync(() => CatalogError(branch)?.Contains("autre entreprise", StringComparison.Ordinal) == true, "foreign snapshot refused", 30);
        Assert.Equal(inService, GatewayRevision(branch));
        Assert.True(Espresso(2500));

        // Stale: the gateway already holds a newer revision than the cloud serves (e.g. cloud restored from a backup): ignored.
        await branch.Gateway.KillAsync();
        branch.ExecuteGatewaySql($"UPDATE cloud_link SET business_id = '{_business}'; UPDATE catalog_state SET revision = 1000000");
        await branch.Gateway.StartAsync();
        await Wait.UntilAsync(() => branch.Gateway.Log.Any(l => l.Contains("Stale catalog snapshot ignored", StringComparison.Ordinal)), "stale snapshot ignored", 30);
        Assert.Equal(1_000_000, GatewayRevision(branch));
        Assert.True(Espresso(2500));

        // Back to the real revision: the cloud's current catalog applies; the till follows.
        await branch.Gateway.KillAsync();
        branch.ExecuteGatewaySql($"UPDATE catalog_state SET revision = {inService}");
        await branch.Gateway.StartAsync();
        await till.WaitConnectedAsync();
        await SyncedAsync(branch, till);
        Assert.True(Espresso(4000));
        Assert.Equal(4000, TillMenu(till)[0].PriceMinor);
    }

    [Fact]
    public async Task A_gateway_receives_only_its_own_business_catalog_at_a_database_maintained_revision()
    {
        var menu = await MenuAsync();
        var restaurant = _cloud.CreateBusiness(_org, "Restaurant");
        await Auth.JsonAsync(await _owner.PutAsync($"{OrgPath}/businesses/{restaurant}/currency", new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.OK);
        var mains = await CategoryAsync("Plats", 0, restaurant);
        var tagine = await ProductAsync(mains, "Tajine", 18000, "cuisine", business: restaurant);

        // Another tenant's catalog, written directly (the triggers maintain its revision too).
        var otherOrg = _cloud.CreateOrganization("Autre");
        var otherBusiness = _cloud.CreateBusiness(otherOrg, "Autre café");
        var otherCategory = Guid.NewGuid();
        PostgresCluster.Instance.Execute(_cloud.Database, $"""
            UPDATE businesses SET currency = 'TND' WHERE id = '{otherBusiness}';
            INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at) VALUES ('{otherOrg}', '{otherBusiness}', '{otherCategory}', 'Secret', 0, 1, now());
            INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, price_minor, currency, destination, sort_order, version, created_at)
            VALUES ('{otherOrg}', '{otherBusiness}', gen_random_uuid(), '{otherCategory}', 'Secret', 1, 'TND', 'bar', 0, 1, now());
            """);
        Assert.Equal(3, CloudRevision(otherBusiness)); // currency, category, product

        // The restaurant's gateway: its business only, whatever it asks.
        var branch = _cloud.CreateBranch(restaurant, "Lac");
        using var gateway = await RawGatewayClient.RegisterAsync(_cloud, branch);
        var (status, body) = await gateway.GetRawAsync("/v1/sync/catalog");
        Assert.Equal(HttpStatusCode.OK, status);
        var pull = JsonSerializer.Deserialize<CatalogPull>(body, SyncProtocol.Json)!;
        var snapshot = pull.Snapshot!;
        Assert.Null(CatalogSnapshots.Validate(snapshot));
        Assert.Equal((restaurant.ToString(), CloudRevision(restaurant), "TND"), (snapshot.BusinessId, snapshot.Revision, snapshot.Currency));
        Assert.Equal([tagine], snapshot.Products.Select(p => p.Id));
        Assert.DoesNotContain(menu.Espresso, body, StringComparison.Ordinal);
        Assert.DoesNotContain("Secret", body, StringComparison.Ordinal);

        // Unchanged revision: no snapshot (idempotent polling); changes bump the revision; archived products are sent as such.
        var (_, unchanged) = await gateway.GetRawAsync($"/v1/sync/catalog?known={snapshot.Revision}");
        Assert.Null(JsonSerializer.Deserialize<CatalogPull>(unchanged, SyncProtocol.Json)!.Snapshot);
        var path = $"{Catalog(restaurant)}/products/{tagine}";
        await Auth.JsonAsync(await _owner.PostAsync($"{path}/archive", new { expectedVersion = 1 }), HttpStatusCode.OK);
        var archived = JsonSerializer.Deserialize<CatalogPull>((await gateway.GetRawAsync($"/v1/sync/catalog?known={snapshot.Revision}")).Body, SyncProtocol.Json)!.Snapshot!;
        Assert.Equal(snapshot.Revision + 1, archived.Revision);
        Assert.True(Assert.Single(archived.Products).Archived);
        Assert.NotEqual(snapshot.ContentHash, archived.ContentHash);

        Assert.Equal(HttpStatusCode.BadRequest, (await gateway.GetRawAsync("/v1/sync/catalog?known=-1")).Status);
        using (var anonymous = _cloud.Http())
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("v1/sync/catalog")).StatusCode);
        }

        // The revision only grows, even for the schema owner.
        var decrease = Assert.Throws<PostgresException>(() => PostgresCluster.Instance.Execute(_cloud.Database, $"UPDATE businesses SET catalog_revision = 0 WHERE id = '{restaurant}'"));
        Assert.Equal(PostgresErrorCodes.CheckViolation, decrease.SqlState);
    }
}

/// <summary>Snapshot integrity checks shared by the cloud and the gateways (no process).</summary>
public sealed class CatalogSnapshotTests
{
    private static CatalogSnapshot Valid() => CatalogSnapshots.Create(Guid.NewGuid().ToString(), 7, "TND", DateTimeOffset.UnixEpoch,
        [new(Guid.NewGuid().ToString(), "Boissons", 0, false)], []);

    private static CatalogSnapshot WithProducts(CatalogSnapshot s, params CatalogSnapshotProduct[] products) =>
        CatalogSnapshots.Create(s.BusinessId, s.Revision, s.Currency, DateTimeOffset.UnixEpoch, s.Categories, products);

    private static CatalogSnapshotProduct Product(CatalogSnapshot s, string? id = null, string destination = "bar", long price = 2500) =>
        new(id ?? Guid.NewGuid().ToString(), s.Categories[0].Id, "Café", "CAF-1", price, destination, 0, false);

    [Fact]
    public void Valid_snapshots_pass_and_any_alteration_or_inconsistency_is_refused()
    {
        var baseline = Valid();
        Assert.NotNull(CatalogSnapshots.Validate(WithProducts(baseline, Product(baseline) with { CategoryId = Guid.NewGuid().ToString() }))); // unknown category
        var good = WithProducts(baseline, Product(baseline));
        Assert.Null(CatalogSnapshots.Validate(good));
        Assert.Equal(good.ContentHash, CatalogSnapshots.Hash(good with { GeneratedAt = "2030-01-01T00:00:00.0000000+00:00" })); // time is not content

        Assert.Contains("SHA-256", CatalogSnapshots.Validate(good with { Products = [good.Products[0] with { PriceMinor = 1 }] }), StringComparison.Ordinal);
        Assert.Contains("SHA-256", CatalogSnapshots.Validate(good with { Revision = 8 }), StringComparison.Ordinal);
        Assert.Contains("SHA-256", CatalogSnapshots.Validate(good with { Products = [] }), StringComparison.Ordinal);
        var duplicate = Guid.NewGuid().ToString();
        Assert.NotNull(CatalogSnapshots.Validate(WithProducts(baseline, Product(baseline, duplicate), Product(baseline, duplicate))));
        Assert.NotNull(CatalogSnapshots.Validate(WithProducts(baseline, Product(baseline, destination: "salle"))));
        Assert.NotNull(CatalogSnapshots.Validate(WithProducts(baseline, Product(baseline, price: CatalogSnapshots.MaxPriceMinor + 1))));
        Assert.NotNull(CatalogSnapshots.Validate(WithProducts(baseline, Product(baseline, id: "p-espresso"))));
        Assert.NotNull(CatalogSnapshots.Validate(CatalogSnapshots.Create(baseline.BusinessId, 7, null, DateTimeOffset.UnixEpoch, baseline.Categories, [Product(baseline)])));
        Assert.NotNull(CatalogSnapshots.Validate(CatalogSnapshots.Create("not-a-guid", 7, "TND", DateTimeOffset.UnixEpoch, [], [])));
        Assert.NotNull(CatalogSnapshots.Validate(good with { SchemaVersion = 2 }));
    }
}
