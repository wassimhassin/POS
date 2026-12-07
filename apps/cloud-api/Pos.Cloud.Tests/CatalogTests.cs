using System.Net;
using System.Text.Json;
using Npgsql;
using Pos.Gateway.Tests;

namespace Pos.Cloud.Tests;

/// <summary>Phase 2.2A: business catalog (categories, products), business currency, destinations (doc 18).</summary>
public sealed class CatalogTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private readonly List<Account> _accounts = [];

    public Task InitializeAsync() => _cloud.StartAsync();

    public async Task DisposeAsync()
    {
        _accounts.ForEach(a => a.Client.Dispose());
        await _cloud.DisposeAsync();
    }

    private sealed record Account(UserClient Client, string Email);

    private sealed record Tenant(Guid Org, Guid Business1, Guid Branch1, Guid Business2, Account Owner)
    {
        public string Path => $"v1/organizations/{Org}";

        public string Catalog(Guid business) => $"{Path}/businesses/{business}/catalog";
    }

    private async Task<Account> AccountAsync(string prefix)
    {
        var client = new UserClient(_cloud);
        var email = Auth.NewEmail(prefix);
        await Auth.RegisterVerifiedAsync(_cloud, client, email);
        await Auth.LoginAsync(client, email);
        await Auth.EnableTotpAsync(client);
        var account = new Account(client, email);
        _accounts.Add(account);
        return account;
    }

    private async Task<Tenant> TenantAsync(string name, string? currency = "TND")
    {
        var org = _cloud.CreateOrganization(name);
        var b1 = _cloud.CreateBusiness(org, "Café");
        var b2 = _cloud.CreateBusiness(org, "Restaurant");
        var owner = await AccountAsync("owner");
        _cloud.Admin("owner-invite", "--org", org.ToString(), "--email", owner.Email);
        var token = Auth.LatestToken(_cloud, owner.Email, "/app/auth/accept-invite")!;
        await Auth.JsonAsync(await owner.Client.PostAsync("v1/auth/onboarding/accept", new { token }), HttpStatusCode.OK);
        var t = new Tenant(org, b1, _cloud.CreateBranch(b1, "Centre"), b2, owner);
        if (currency is not null)
        {
            await OkAsync(owner.Client.PutAsync($"{t.Path}/businesses/{b1}/currency", new { currency, expectedVersion = 1 }));
        }

        return t;
    }

    private async Task<Account> JoinAsync(Tenant t, string role, Guid? businessId = null, Guid? branchId = null)
    {
        var member = await AccountAsync(role);
        await Auth.JsonAsync(await t.Owner.Client.PostAsync($"{t.Path}/invitations", new { email = member.Email, role, businessId, branchId }), HttpStatusCode.Accepted);
        var token = Auth.LatestToken(_cloud, member.Email, "/app/auth/join")!;
        await Auth.JsonAsync(await member.Client.PostAsync("v1/invitations/accept", new { token }), HttpStatusCode.OK);
        return member;
    }

    private static async Task<JsonElement> OkAsync(Task<HttpResponseMessage> response) => await Auth.JsonAsync(await response, HttpStatusCode.OK);

    private static async Task<JsonElement> CreatedAsync(Task<HttpResponseMessage> response) => await Auth.JsonAsync(await response, HttpStatusCode.Created);

    private static Task<HttpResponseMessage> CategoryAsync(Account a, Tenant t, Guid business, string name, int? sortOrder = null) =>
        a.Client.PostAsync($"{t.Catalog(business)}/categories", new { name, sortOrder });

    private static Task<HttpResponseMessage> ProductAsync(Account a, Tenant t, Guid business, string categoryId, string name, long priceMinor = 2500,
        string destination = "bar", string? sku = null) =>
        a.Client.PostAsync($"{t.Catalog(business)}/products", new { categoryId, name, priceMinor, destination, sku });

    private static string Id(JsonElement e) => e.GetProperty("id").GetString()!;

    private static int Version(JsonElement e) => e.GetProperty("version").GetInt32();

    private long Count(string sql, params object[] parameters) => _cloud.Count(sql, parameters);

    private void Owner(string sql) => PostgresCluster.Instance.Execute(_cloud.Database, sql);

    [Fact]
    public async Task Catalog_access_follows_roles_scopes_and_tenants()
    {
        var t = await TenantAsync("Alpha");
        var other = await TenantAsync("Beta");
        var viewer = await JoinAsync(t, "viewer");
        var businessManager = await JoinAsync(t, "manager", businessId: t.Business1);
        var branchManager = await JoinAsync(t, "manager", businessId: t.Business1, branchId: t.Branch1);
        var otherBusinessManager = await JoinAsync(t, "manager", businessId: t.Business2);

        // A business-scoped manager manages its business's catalog.
        var cat = await CreatedAsync(CategoryAsync(businessManager, t, t.Business1, "Boissons chaudes"));
        var product = await CreatedAsync(ProductAsync(businessManager, t, t.Business1, Id(cat), "Café express"));
        Assert.Equal("TND", product.GetProperty("currency").GetString());
        Assert.Equal("bar", product.GetProperty("destination").GetString());

        // Viewers and branch-scoped managers read their business's catalog, but cannot change it (403, audited).
        Assert.Single((await OkAsync(viewer.Client.GetAsync($"{t.Catalog(t.Business1)}/categories"))).EnumerateArray());
        Assert.Equal(1, (await OkAsync(branchManager.Client.GetAsync($"{t.Catalog(t.Business1)}/products"))).GetProperty("total").GetInt32());
        var denied = Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'permission_denied' AND organization_id = @p0", t.Org);
        await Auth.ErrorAsync(await CategoryAsync(viewer, t, t.Business1, "Desserts"), HttpStatusCode.Forbidden, "forbidden");
        await Auth.ErrorAsync(await CategoryAsync(branchManager, t, t.Business1, "Desserts"), HttpStatusCode.Forbidden, "forbidden");
        await Auth.ErrorAsync(await branchManager.Client.PatchAsync($"{t.Catalog(t.Business1)}/products/{Id(product)}", new { priceMinor = 1, expectedVersion = 1 }),
            HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal(denied + 3, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'permission_denied' AND organization_id = @p0", t.Org));

        // Outside the scope or the tenant: indistinguishable from nonexistent (404).
        var missing = await otherBusinessManager.Client.GetAsync($"{t.Catalog(t.Business1)}/products/{Guid.NewGuid()}");
        var foreign = await otherBusinessManager.Client.GetAsync($"{t.Catalog(t.Business1)}/products/{Id(product)}");
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(await missing.Content.ReadAsStringAsync(), await foreign.Content.ReadAsStringAsync());
        await Auth.ErrorAsync(await CategoryAsync(otherBusinessManager, t, t.Business1, "X"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await other.Owner.Client.GetAsync($"{t.Catalog(t.Business1)}/categories"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await other.Owner.Client.GetAsync($"{other.Catalog(t.Business1)}/categories"), HttpStatusCode.NotFound, "not_found");
        await Auth.ErrorAsync(await other.Owner.Client.GetAsync($"{other.Catalog(other.Business1)}/products/{Id(product)}"), HttpStatusCode.NotFound, "not_found");

        // Row-level security: the runtime role sees no catalog row without a tenant context.
        await using var app = new NpgsqlConnection(PostgresCluster.Instance.AppConnection(_cloud.Database));
        await app.OpenAsync();
        foreach (var table in new[] { "catalog_categories", "catalog_products" })
        {
            await using var command = new NpgsqlCommand($"SELECT COUNT(*) FROM {table}", app);
            Assert.Equal(0L, (long)(await command.ExecuteScalarAsync())!);
        }

        Assert.Equal(1, Count("SELECT COUNT(*) FROM catalog_products"));

        // Audit: ids, versions and field names only.
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'catalog_product_created' AND organization_id = @p0 AND details LIKE @p1",
            t.Org, $"%product={Id(product)}%"));
        Assert.Equal(0, Count("SELECT COUNT(*) FROM auth_audit_events WHERE details LIKE '%Café express%'"));
    }

    [Fact]
    public async Task The_business_currency_is_configured_explicitly_and_cannot_drift_from_its_products()
    {
        var t = await TenantAsync("Groupe", currency: null);
        var path = $"{t.Path}/businesses/{t.Business1}/currency";
        var cat = await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Boissons"));

        // No implicit currency: products need a configured business currency.
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, Id(cat), "Café"), HttpStatusCode.Conflict, "currency_not_configured");
        Assert.Equal(JsonValueKind.Null, (await OkAsync(t.Owner.Client.GetAsync(path))).GetProperty("currency").ValueKind);
        await Auth.ErrorAsync(await t.Owner.Client.PutAsync(path, new { currency = "XXX", expectedVersion = 1 }), HttpStatusCode.BadRequest, "invalid_currency");
        var set = await OkAsync(t.Owner.Client.PutAsync(path, new { currency = "TND", expectedVersion = 1 }));
        Assert.Equal(3, set.GetProperty("decimals").GetInt32());
        Assert.Equal("TND", (await OkAsync(t.Owner.Client.GetAsync($"{t.Path}/businesses/{t.Business1}"))).GetProperty("currency").GetString());

        // While no product exists it can still be corrected; once one exists it cannot change.
        await OkAsync(t.Owner.Client.PutAsync(path, new { currency = "EUR", expectedVersion = 2 }));
        await OkAsync(t.Owner.Client.PutAsync(path, new { currency = "TND", expectedVersion = 3 }));
        await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, Id(cat), "Café"));
        await Auth.ErrorAsync(await t.Owner.Client.PutAsync(path, new { currency = "EUR", expectedVersion = 4 }), HttpStatusCode.Conflict, "currency_in_use");
        await Auth.ErrorAsync(await t.Owner.Client.PutAsync(path, new { currency = "TND", expectedVersion = 1 }), HttpStatusCode.Conflict, "version_conflict");
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'business_currency_set' AND details LIKE '%currency=EUR%'"));

        // The database enforces it too, even for the schema owner, and refuses an unknown currency shape.
        var drift = Assert.Throws<PostgresException>(() => Owner($"UPDATE businesses SET currency = 'EUR' WHERE id = '{t.Business1}'"));
        Assert.Equal(PostgresErrorCodes.RestrictViolation, drift.SqlState); // ON UPDATE RESTRICT
        var mismatch = Assert.Throws<PostgresException>(() => Owner($"""
            INSERT INTO catalog_products (organization_id, business_id, id, category_id, name, price_minor, currency, destination, sort_order, version, created_at)
            VALUES ('{t.Org}', '{t.Business1}', gen_random_uuid(), '{Id(cat)}', 'Autre', 1, 'EUR', 'bar', 0, 1, now())
            """));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, mismatch.SqlState);
        Assert.Equal(PostgresErrorCodes.CheckViolation, Assert.Throws<PostgresException>(() => Owner($"UPDATE businesses SET currency = 'eur' WHERE id = '{t.Business2}'")).SqlState);

        // A business can be created with its currency (API and CLI); the CLI refuses an unsupported one.
        var created = await CreatedAsync(t.Owner.Client.PostAsync($"{t.Path}/businesses", new { name = "Pâtisserie", currency = "TND" }));
        Assert.Equal("TND", created.GetProperty("currency").GetString());
        Assert.Equal(2, _cloud.AdminRaw("business-create", "--org", t.Org.ToString(), "--name", "Kiosque", "--currency", "XYZ").ExitCode);
        var (exit, output) = _cloud.AdminRaw("business-create", "--org", t.Org.ToString(), "--name", "Kiosque", "--currency", "EUR");
        Assert.True(exit == 0, output);
        Assert.Equal(1, Count("SELECT COUNT(*) FROM businesses WHERE organization_id = @p0 AND name = 'Kiosque' AND currency = 'EUR'", t.Org));
    }

    [Fact]
    public async Task Products_are_validated_versioned_unique_and_never_rewrite_recorded_sales()
    {
        var t = await TenantAsync("Groupe");
        var catalog = t.Catalog(t.Business1);
        var hot = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Boissons chaudes")));
        var food = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Plats", sortOrder: 5)));

        // A sale recorded by a branch gateway before any catalog change.
        var reportKey = _cloud.ReportKey(t.Org);
        using (var gateway = await RawGatewayClient.RegisterAsync(_cloud, t.Branch1))
        {
            await gateway.SendOkAsync(TestEvents.Order(1, 1));
        }

        // Destinations: cuisine, bar, comptoir only (API and database).
        var espresso = await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, hot, "Café express", 2500, "bar", sku: "CAF-1"));
        await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, food, "Couscous à l’agneau", 28000, "cuisine"));
        await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, food, "Makroudh", 2000, "comptoir"));
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, food, "Salade", 9000, "salle"), HttpStatusCode.BadRequest, "invalid_product");
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, food, "Salade", -1), HttpStatusCode.BadRequest, "invalid_product");
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, Guid.NewGuid().ToString(), "Salade"), HttpStatusCode.BadRequest, "invalid_product");
        Assert.Equal(PostgresErrorCodes.CheckViolation, Assert.Throws<PostgresException>(() =>
            Owner($"UPDATE catalog_products SET destination = 'salle' WHERE id = '{Id(espresso)}'")).SqlState);

        // Uniqueness: product names per category, SKUs per business, case-insensitive (service and database).
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, hot, "CAFÉ EXPRESS"), HttpStatusCode.Conflict, "name_taken");
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, food, "Thé", sku: "caf-1"), HttpStatusCode.Conflict, "sku_taken");
        await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, food, "Café express", 2600, "comptoir"));
        await Auth.ErrorAsync(await CategoryAsync(t.Owner, t, t.Business1, "plats"), HttpStatusCode.Conflict, "name_taken");
        Assert.Equal(PostgresErrorCodes.UniqueViolation, Assert.Throws<PostgresException>(() => Owner($"""
            INSERT INTO catalog_categories (organization_id, business_id, id, name, sort_order, version, created_at)
            VALUES ('{t.Org}', '{t.Business1}', gen_random_uuid(), 'PLATS', 0, 1, now())
            """)).SqlState);
        Assert.Equal(PostgresErrorCodes.UniqueViolation, Assert.Throws<PostgresException>(() =>
            Owner($"UPDATE catalog_products SET sku = 'Caf-1' WHERE category_id = '{food}' AND name = 'Makroudh'")).SqlState);

        // Versioned edits; a new price applies to future sales only.
        var path = $"{catalog}/products/{Id(espresso)}";
        var edited = await OkAsync(t.Owner.Client.PatchAsync(path, new { priceMinor = 3000, description = "Double ristretto", expectedVersion = 1 }));
        Assert.Equal(3000, edited.GetProperty("priceMinor").GetInt64());
        Assert.Equal(2, Version(edited));
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync(path, new { priceMinor = 1, expectedVersion = 1 }), HttpStatusCode.Conflict, "version_conflict");
        Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = 'catalog_product_updated' AND details LIKE '%fields=price,description'"));
        var orders = await _cloud.OrdersAsync(reportKey, t.Branch1);
        Assert.Single(orders);
        Assert.Equal(1, Count("SELECT COUNT(*) FROM order_lines WHERE branch_id = @p0 AND unit_price_minor = 2500 AND line_total_minor = 2500", t.Branch1));

        // Move to another category (name must be free there), clear the description and SKU.
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync(path, new { categoryId = food, expectedVersion = 2 }), HttpStatusCode.Conflict, "name_taken");
        var moved = await OkAsync(t.Owner.Client.PatchAsync(path, new { categoryId = food, name = "Espresso", description = "", sku = "", expectedVersion = 2 }));
        Assert.Equal(food, moved.GetProperty("categoryId").GetString());
        Assert.Equal(JsonValueKind.Null, moved.GetProperty("sku").ValueKind);
        Assert.Equal(JsonValueKind.Null, moved.GetProperty("description").ValueKind);

        // Listing: ordered by category position then product position; paged.
        var page = await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products?limit=2"));
        Assert.Equal(4, page.GetProperty("total").GetInt32());
        Assert.Equal(2, page.GetProperty("nextOffset").GetInt32());
        var rest = await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products?limit=2&offset=2"));
        Assert.Equal(JsonValueKind.Null, rest.GetProperty("nextOffset").ValueKind);
        Assert.Equal(4, Count("SELECT COUNT(*) FROM catalog_products WHERE business_id = @p0", t.Business1));
        Assert.Equal(4, (await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products?categoryId={food}&limit=10"))).GetProperty("total").GetInt32()); // couscous, makroudh, café express, moved espresso
        await Auth.ErrorAsync(await t.Owner.Client.GetAsync($"{catalog}/products?limit=501"), HttpStatusCode.BadRequest, "invalid_product");
    }

    [Fact]
    public async Task Archive_rules_keep_categories_and_products_consistent()
    {
        var t = await TenantAsync("Groupe");
        var catalog = t.Catalog(t.Business1);
        var desserts = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Desserts")));
        var other = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Boissons")));
        var cream = Id(await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, desserts, "Crème caramel", 6000, "comptoir")));

        // A category with active products cannot be archived.
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{catalog}/categories/{desserts}/archive", new { expectedVersion = 1 }), HttpStatusCode.Conflict, "category_not_empty");
        var archivedProduct = await OkAsync(t.Owner.Client.PostAsync($"{catalog}/products/{cream}/archive", new { expectedVersion = 1 }));
        Assert.Equal("archived", archivedProduct.GetProperty("status").GetString());
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{catalog}/products/{cream}/archive", new { expectedVersion = 2 }), HttpStatusCode.Conflict, "invalid_state");
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{catalog}/products/{cream}", new { priceMinor = 1, expectedVersion = 2 }), HttpStatusCode.Conflict, "product_archived");
        var archivedCategory = await OkAsync(t.Owner.Client.PostAsync($"{catalog}/categories/{desserts}/archive", new { expectedVersion = 1 }));
        Assert.Equal(0, archivedCategory.GetProperty("activeProducts").GetInt32());

        // Archived: hidden by default, read on demand, names reserved, nothing added or moved into it.
        Assert.Single((await OkAsync(t.Owner.Client.GetAsync($"{catalog}/categories"))).EnumerateArray());
        Assert.Equal(2, (await OkAsync(t.Owner.Client.GetAsync($"{catalog}/categories?includeArchived=true"))).GetArrayLength());
        Assert.Equal(0, (await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products"))).GetProperty("total").GetInt32());
        Assert.Equal(1, (await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products?includeArchived=true"))).GetProperty("total").GetInt32());
        await Auth.ErrorAsync(await CategoryAsync(t.Owner, t, t.Business1, "DESSERTS"), HttpStatusCode.Conflict, "name_taken");
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, desserts, "Makroudh"), HttpStatusCode.Conflict, "category_archived");
        var tea = Id(await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, other, "Thé")));
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{catalog}/products/{tea}", new { categoryId = desserts, expectedVersion = 1 }), HttpStatusCode.Conflict, "category_archived");
        await Auth.ErrorAsync(await t.Owner.Client.PatchAsync($"{catalog}/categories/{desserts}", new { name = "Sucré", expectedVersion = 2 }), HttpStatusCode.Conflict, "category_archived");

        // Restore order: category first, then its product.
        await Auth.ErrorAsync(await t.Owner.Client.PostAsync($"{catalog}/products/{cream}/restore", new { expectedVersion = 2 }), HttpStatusCode.Conflict, "category_archived");
        await OkAsync(t.Owner.Client.PostAsync($"{catalog}/categories/{desserts}/restore", new { expectedVersion = 2 }));
        Assert.Equal("active", (await OkAsync(t.Owner.Client.PostAsync($"{catalog}/products/{cream}/restore", new { expectedVersion = 2 }))).GetProperty("status").GetString());

        // An archived business: catalog readable, not writable.
        await OkAsync(t.Owner.Client.PostAsync($"{t.Path}/businesses/{t.Business1}/archive", new { expectedVersion = 2 }));
        await Auth.ErrorAsync(await ProductAsync(t.Owner, t, t.Business1, other, "Jus"), HttpStatusCode.Conflict, "business_archived");
        await Auth.ErrorAsync(await t.Owner.Client.PutAsync($"{t.Path}/businesses/{t.Business1}/currency", new { currency = "TND", expectedVersion = 3 }), HttpStatusCode.Conflict, "business_archived");
        Assert.Equal(2, (await OkAsync(t.Owner.Client.GetAsync($"{catalog}/products"))).GetProperty("total").GetInt32());

        foreach (var auditEvent in new[] { "catalog_category_archived", "catalog_category_restored", "catalog_product_archived", "catalog_product_restored" })
        {
            Assert.Equal(1, Count("SELECT COUNT(*) FROM auth_audit_events WHERE event = @p0 AND organization_id = @p1", auditEvent, t.Org));
        }
    }

    [Fact]
    public async Task Concurrent_catalog_writes_are_serialized_and_invariants_hold()
    {
        var t = await TenantAsync("Groupe");
        var admin = await JoinAsync(t, "admin");
        Account[] actors = [t.Owner, admin];
        var catalog = t.Catalog(t.Business1);

        // Same name created six times at once: one category.
        var creates = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => CategoryAsync(actors[i % 2], t, t.Business1, i % 2 == 0 ? "Jus" : "JUS")));
        Assert.Equal(1, creates.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.All(creates.Where(r => r.StatusCode != HttpStatusCode.Created), r => Assert.Equal(HttpStatusCode.Conflict, r.StatusCode));
        var juice = Id(await Auth.JsonAsync(creates.First(r => r.StatusCode == HttpStatusCode.Created), HttpStatusCode.Created));

        // Six price edits from the same version: one applies.
        var orange = Id(await CreatedAsync(ProductAsync(t.Owner, t, t.Business1, juice, "Orange pressée", 6500)));
        var edits = await Task.WhenAll(Enumerable.Range(0, 6).Select(i =>
            actors[i % 2].Client.PatchAsync($"{catalog}/products/{orange}", new { priceMinor = 7000 + i, expectedVersion = 1 })));
        Assert.Equal(1, edits.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM catalog_products WHERE id = @p0 AND version = 2", Guid.Parse(orange)));

        // Archiving a category while products are created in it: never an active product in an archived category.
        var seasonal = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business1, "Saison")));
        var racing = Enumerable.Range(0, 4).Select(i => ProductAsync(admin, t, t.Business1, seasonal, $"Smoothie {i}")).ToList();
        var archiveCategory = t.Owner.Client.PostAsync($"{catalog}/categories/{seasonal}/archive", new { expectedVersion = 1 });
        var all = await Task.WhenAll([.. racing, archiveCategory]);
        Assert.All(all, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK or HttpStatusCode.Conflict, r.StatusCode.ToString()));
        Assert.Equal(0, Count("""
            SELECT COUNT(*) FROM catalog_products p JOIN catalog_categories c ON c.id = p.category_id
            WHERE c.archived_at IS NOT NULL AND p.archived_at IS NULL
            """));

        // Currency change racing product creation (a fresh business): products always carry the business currency.
        var path = $"{t.Path}/businesses/{t.Business2}/currency";
        await OkAsync(t.Owner.Client.PutAsync(path, new { currency = "TND", expectedVersion = 1 }));
        var drinks = Id(await CreatedAsync(CategoryAsync(t.Owner, t, t.Business2, "Boissons")));
        var race = await Task.WhenAll(
            t.Owner.Client.PutAsync(path, new { currency = "EUR", expectedVersion = 2 }),
            ProductAsync(admin, t, t.Business2, drinks, "Citronnade"));
        Assert.All(race, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK or HttpStatusCode.Conflict, r.StatusCode.ToString()));
        Assert.Equal(1, Count("SELECT COUNT(*) FROM catalog_products WHERE business_id = @p0", t.Business2));
        Assert.Equal(0, Count("""
            SELECT COUNT(*) FROM catalog_products p JOIN businesses b ON b.id = p.business_id WHERE p.currency IS DISTINCT FROM b.currency
            """));
    }
}
