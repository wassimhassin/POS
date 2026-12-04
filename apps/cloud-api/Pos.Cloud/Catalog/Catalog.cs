using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pos.Cloud.Identity;

namespace Pos.Cloud.Catalog;

// ------------------------------------------------------------------------------------------------ contracts

/// <summary>A catalog category of a business. <c>activeProducts</c>: its non-archived products.</summary>
public sealed record CategoryInfo(string Id, string BusinessId, string Name, int SortOrder, int Version, DateTimeOffset CreatedAt,
    DateTimeOffset? UpdatedAt, string Status, DateTimeOffset? ArchivedAt, int ActiveProducts);

/// <summary>
/// A catalog product. <c>priceMinor</c> is in minor units of <c>currency</c> (the business currency: millimes for TND).
/// <c>destination</c>: where it is prepared (<c>cuisine</c>, <c>bar</c>, <c>comptoir</c>).
/// </summary>
public sealed record ProductInfo(string Id, string BusinessId, string CategoryId, string Name, string? Description, string? Sku,
    long PriceMinor, string Currency, string Destination, int SortOrder, int Version, DateTimeOffset CreatedAt, DateTimeOffset? UpdatedAt,
    string Status, DateTimeOffset? ArchivedAt, bool Available, bool QrEnabled);

/// <summary>A page of products, ordered by category position, product position, name and id.</summary>
public sealed record ProductPage(List<ProductInfo> Items, int Total, int? NextOffset);

public sealed record CreateCategoryRequest(string Name, int? SortOrder = null);

/// <summary>Omitted (null) fields are unchanged.</summary>
public sealed record UpdateCategoryRequest(int ExpectedVersion, string? Name = null, int? SortOrder = null);

/// <param name="Available">"En vente" (default true); false shows it "Épuisé" on tills and keeps it off the QR menu.</param>
/// <param name="QrEnabled">Offered on the customer QR menu (Phase 2.4F, default false).</param>
public sealed record CreateProductRequest(string CategoryId, string Name, long PriceMinor, string Destination, string? Description = null, string? Sku = null, int? SortOrder = null,
    bool? Available = null, bool? QrEnabled = null);

/// <summary>Omitted (null) fields are unchanged; an empty <c>description</c> or <c>sku</c> clears it.</summary>
public sealed record UpdateProductRequest(int ExpectedVersion, string? CategoryId = null, string? Name = null, long? PriceMinor = null, string? Destination = null,
    string? Description = null, string? Sku = null, int? SortOrder = null, bool? Available = null, bool? QrEnabled = null);

/// <summary>Sets the business currency (only while the business has no catalog product).</summary>
public sealed record SetCurrencyRequest(string Currency, int ExpectedVersion);

public sealed record BusinessCurrencyInfo(string BusinessId, string? Currency, int? Decimals, int Version);

public static class CatalogErrors
{
    public const string InvalidProduct = "invalid_product";
    public const string InvalidCurrency = "invalid_currency";
    public const string CurrencyNotConfigured = "currency_not_configured";
    public const string CurrencyInUse = "currency_in_use";
    public const string CategoryArchived = "category_archived";
    public const string CategoryNotEmpty = "category_not_empty";
    public const string ProductArchived = "product_archived";
    public const string SkuTaken = "sku_taken";
}

/// <summary>Audit events (stable). Details: ids, versions and changed field names only, never names or prices.</summary>
public static class CatalogEvents
{
    public const string BusinessCurrencySet = "business_currency_set";
    public const string CategoryCreated = "catalog_category_created";
    public const string CategoryUpdated = "catalog_category_updated";
    public const string CategoryArchived = "catalog_category_archived";
    public const string CategoryRestored = "catalog_category_restored";
    public const string ProductCreated = "catalog_product_created";
    public const string ProductUpdated = "catalog_product_updated";
    public const string ProductArchived = "catalog_product_archived";
    public const string ProductRestored = "catalog_product_restored";
}

/// <summary>Preparation destinations (stable wire values, also a database CHECK).</summary>
public static class Destinations
{
    public const string Cuisine = "cuisine";
    public const string Bar = "bar";
    public const string Comptoir = "comptoir";

    public static readonly IReadOnlyList<string> All = [Cuisine, Bar, Comptoir];
}

/// <summary>Supported business currencies (ISO 4217) and their minor-unit decimals.</summary>
public static class Currencies
{
    public static readonly IReadOnlyDictionary<string, int> Decimals = new Dictionary<string, int>(StringComparer.Ordinal)
    {
        ["TND"] = 3, ["LYD"] = 3, ["EUR"] = 2, ["USD"] = 2, ["MAD"] = 2, ["DZD"] = 2,
    };

    public static string Valid(string? code) =>
        code is { Length: 3 } c && Decimals.ContainsKey(c)
            ? c
            : throw new CloudException(400, CatalogErrors.InvalidCurrency, $"Devise non prise en charge (valeurs : {string.Join(", ", Decimals.Keys)}).");
}

// ------------------------------------------------------------------------------------------------ service

/// <summary>
/// Business catalog (doc 18): categories and products, cloud-only until the cloud → branch synchronization (2.2B).
/// Runs in a tenant transaction (RLS). Reads need a scope covering the business (branch-scoped members read their
/// business's catalog); writes need a business- or organization-wide scope. Every write takes the organization lock and
/// is conditional on the expected version; uniqueness is checked here (Unicode, case-insensitive) and enforced by the
/// database (unique indexes); a database refusal still answers 409.
/// </summary>
public sealed class CatalogService(CloudDb db, TimeProvider time)
{
    public const int MaxCategories = 200;
    public const int MaxProducts = SyncLimits.MaxProductsPerBusiness;
    public const int MaxDescriptionLength = 500;
    public const int MaxSkuLength = 64;
    public const long MaxPriceMinor = Pos.Sync.CatalogSnapshots.MaxPriceMinor; // = the order-line limit of the sync protocol (doc 19)
    public const int DefaultPageSize = 200;
    public const int MaxPageSize = 500;

    // ---------------------------------------------------------------- business currency

    public Task<BusinessCurrencyInfo> CurrencyAsync(MemberAccess member, Guid businessId, CancellationToken ct) =>
        ReadAsync(member, businessId, async () =>
        {
            var b = await db.Businesses.AsNoTracking().SingleAsync(x => x.Id == businessId, ct);
            return ToCurrency(b);
        }, ct);

    /// <summary>Configures the business currency. Refused (409 currency_in_use) once any product exists, archived included.</summary>
    public async Task<BusinessCurrencyInfo> SetCurrencyAsync(MemberAccess member, Guid businessId, SetCurrencyRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var currency = Currencies.Valid(request.Currency);
        await using var tx = await BeginWriteAsync(member, businessId, http, "set currency", ct);
        var current = await db.Businesses.AsNoTracking().SingleAsync(b => b.Id == businessId, ct);
        if (current.Version != request.ExpectedVersion)
        {
            throw VersionConflict();
        }

        if (current.Currency != currency && await db.CatalogProducts.AnyAsync(p => p.BusinessId == businessId, ct))
        {
            throw new CloudException(409, CatalogErrors.CurrencyInUse, "Des produits utilisent déjà la devise actuelle : elle ne peut plus être changée.");
        }

        var now = time.GetUtcNow();
        var updated = await Guarded(() => db.Businesses
            .Where(b => b.OrganizationId == member.OrganizationId && b.Id == businessId && b.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(b => b.Currency, currency).SetProperty(b => b.Version, b => b.Version + 1).SetProperty(b => b.UpdatedAt, now), ct));
        if (updated != 1)
        {
            throw VersionConflict();
        }

        var business = await db.Businesses.AsNoTracking().SingleAsync(b => b.Id == businessId, ct);
        Audit(member, http, CatalogEvents.BusinessCurrencySet, $"business={businessId:D};currency={currency};version={business.Version}");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return ToCurrency(business);
    }

    // ---------------------------------------------------------------- categories

    public Task<List<CategoryInfo>> CategoriesAsync(MemberAccess member, Guid businessId, bool includeArchived, CancellationToken ct) =>
        ReadAsync(member, businessId, () => CategoryRows(businessId).Where(r => includeArchived || r.Category.ArchivedAt == null)
            .OrderBy(r => r.Category.SortOrder).ThenBy(r => r.Category.Name).ThenBy(r => r.Category.Id)
            .Select(r => ToInfo(r.Category, r.ActiveProducts)).ToListAsync(ct), ct);

    public Task<CategoryInfo> CategoryAsync(MemberAccess member, Guid businessId, Guid categoryId, CancellationToken ct) =>
        ReadAsync(member, businessId, async () => await CategoryInfoAsync(businessId, categoryId, ct) ?? throw OrganizationAccessFilter.NotFound(), ct);

    public async Task<CategoryInfo> CreateCategoryAsync(MemberAccess member, Guid businessId, CreateCategoryRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = StructureService.ValidName(request.Name);
        var sort = ValidSort(request.SortOrder);
        await using var tx = await BeginWriteAsync(member, businessId, http, "create category", ct);
        var siblings = await db.CatalogCategories.Where(c => c.BusinessId == businessId).Select(c => c.Name).ToListAsync(ct);
        if (siblings.Count >= MaxCategories)
        {
            throw new CloudException(409, StructureErrors.LimitReached, $"Nombre maximal de catégories atteint ({MaxCategories}).");
        }

        if (Taken(siblings, name))
        {
            throw NameTaken("Une catégorie porte déjà ce nom (les catégories archivées gardent leur nom : restaurez-la).");
        }

        var category = new CatalogCategory
        {
            OrganizationId = member.OrganizationId, BusinessId = businessId, Id = Guid.CreateVersion7(), Name = name,
            SortOrder = sort ?? siblings.Count, CreatedAt = time.GetUtcNow(),
        };
        db.CatalogCategories.Add(category);
        Audit(member, http, CatalogEvents.CategoryCreated, $"business={businessId:D};category={category.Id:D}");
        await Guarded(() => db.SaveChangesAsync(ct));
        await tx.CommitAsync(ct);
        return ToInfo(category, 0);
    }

    public async Task<CategoryInfo> UpdateCategoryAsync(MemberAccess member, Guid businessId, Guid categoryId, UpdateCategoryRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = request.Name is null ? null : StructureService.ValidName(request.Name);
        var sort = ValidSort(request.SortOrder);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"update category={categoryId:D}", ct);
        var current = await CategoryOrNotFoundAsync(businessId, categoryId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.ArchivedAt is not null)
        {
            throw CategoryArchivedError();
        }

        if (name is not null && Taken(await db.CatalogCategories.Where(c => c.BusinessId == businessId && c.Id != categoryId).Select(c => c.Name).ToListAsync(ct), name))
        {
            throw NameTaken("Une catégorie porte déjà ce nom (les catégories archivées gardent leur nom : restaurez-la).");
        }

        var newName = name ?? current.Name;
        var newSort = sort ?? current.SortOrder;
        var now = time.GetUtcNow();
        var updated = await Guarded(() => db.CatalogCategories
            .Where(c => c.OrganizationId == member.OrganizationId && c.Id == categoryId && c.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(c => c.Name, newName).SetProperty(c => c.SortOrder, newSort)
                .SetProperty(c => c.Version, c => c.Version + 1).SetProperty(c => c.UpdatedAt, now), ct));
        if (updated != 1)
        {
            throw VersionConflict();
        }

        var fields = Changed(("name", name is not null && name != current.Name), ("sortOrder", newSort != current.SortOrder));
        Audit(member, http, CatalogEvents.CategoryUpdated, $"business={businessId:D};category={categoryId:D};version={current.Version + 1};fields={fields}");
        await db.SaveChangesAsync(ct);
        var result = (await CategoryInfoAsync(businessId, categoryId, ct))!; // read inside the tenant transaction (RLS)
        await tx.CommitAsync(ct);
        return result;
    }

    /// <summary>Archiving requires the category to have no active product (409 category_not_empty).</summary>
    public async Task<CategoryInfo> SetCategoryArchivedAsync(MemberAccess member, Guid businessId, Guid categoryId, LifecycleRequest request, bool archive, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"{Verb(archive)} category={categoryId:D}", ct);
        var current = await CategoryOrNotFoundAsync(businessId, categoryId, ct);
        CheckTransition(current.Version, request.ExpectedVersion, current.ArchivedAt, archive);
        if (archive && await db.CatalogProducts.AnyAsync(p => p.CategoryId == categoryId && p.ArchivedAt == null, ct))
        {
            throw new CloudException(409, CatalogErrors.CategoryNotEmpty, "Cette catégorie contient des produits actifs : archivez-les ou déplacez-les d'abord.");
        }

        var now = time.GetUtcNow();
        DateTimeOffset? archivedAt = archive ? now : null;
        var updated = await db.CatalogCategories
            .Where(c => c.OrganizationId == member.OrganizationId && c.Id == categoryId && c.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(c => c.ArchivedAt, archivedAt).SetProperty(c => c.Version, c => c.Version + 1).SetProperty(c => c.UpdatedAt, now), ct);
        if (updated != 1)
        {
            throw VersionConflict();
        }

        Audit(member, http, archive ? CatalogEvents.CategoryArchived : CatalogEvents.CategoryRestored,
            $"business={businessId:D};category={categoryId:D};version={current.Version + 1}");
        await db.SaveChangesAsync(ct);
        var result = (await CategoryInfoAsync(businessId, categoryId, ct))!; // read inside the tenant transaction (RLS)
        await tx.CommitAsync(ct);
        return result;
    }

    // ---------------------------------------------------------------- products

    public Task<ProductPage> ProductsAsync(MemberAccess member, Guid businessId, Guid? categoryId, bool includeArchived, int? limit, int? offset, CancellationToken ct)
    {
        var take = limit is null ? DefaultPageSize : limit is >= 1 and <= MaxPageSize ? limit.Value : throw Invalid($"limit : 1 à {MaxPageSize}.");
        var skip = offset is null ? 0 : offset >= 0 ? offset.Value : throw Invalid("offset ≥ 0.");
        return ReadAsync(member, businessId, async () =>
        {
            var query =
                from p in db.CatalogProducts.AsNoTracking()
                join c in db.CatalogCategories.AsNoTracking() on new { p.OrganizationId, p.BusinessId, p.CategoryId } equals new { c.OrganizationId, c.BusinessId, CategoryId = c.Id }
                where p.BusinessId == businessId && (categoryId == null || p.CategoryId == categoryId) && (includeArchived || p.ArchivedAt == null)
                orderby c.SortOrder, c.Name, p.SortOrder, p.Name, p.Id
                select p;
            var total = await query.CountAsync(ct);
            var items = await query.Skip(skip).Take(take).ToListAsync(ct);
            return new ProductPage([.. items.Select(ToInfo)], total, skip + items.Count < total ? skip + items.Count : null);
        }, ct);
    }

    public Task<ProductInfo> ProductAsync(MemberAccess member, Guid businessId, Guid productId, CancellationToken ct) =>
        ReadAsync(member, businessId, async () => ToInfo(await ProductOrNotFoundAsync(businessId, productId, ct)), ct);

    /// <summary>
    /// The price is in minor units of the business currency, which must be configured first (409 currency_not_configured).
    /// The product stores that currency, and a composite foreign key keeps it equal to the business currency.
    /// </summary>
    public async Task<ProductInfo> CreateProductAsync(MemberAccess member, Guid businessId, CreateProductRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var categoryId = ValidId(request.CategoryId, "categoryId");
        var name = StructureService.ValidName(request.Name);
        var price = ValidPrice(request.PriceMinor);
        var destination = ValidDestination(request.Destination);
        var description = ValidDescription(request.Description);
        var sku = ValidSku(request.Sku);
        var sort = ValidSort(request.SortOrder);
        await using var tx = await BeginWriteAsync(member, businessId, http, "create product", ct);
        var business = await db.Businesses.AsNoTracking().SingleAsync(b => b.Id == businessId, ct);
        if (business.Currency is null)
        {
            throw new CloudException(409, CatalogErrors.CurrencyNotConfigured, "Choisissez d'abord la devise de l'entreprise.");
        }

        var category = await db.CatalogCategories.AsNoTracking().SingleOrDefaultAsync(c => c.BusinessId == businessId && c.Id == categoryId, ct)
            ?? throw Invalid("Catégorie inconnue.");
        if (category.ArchivedAt is not null)
        {
            throw CategoryArchivedError();
        }

        if (await db.CatalogProducts.CountAsync(p => p.BusinessId == businessId, ct) >= MaxProducts)
        {
            throw new CloudException(409, StructureErrors.LimitReached, $"Nombre maximal de produits atteint ({MaxProducts}).");
        }

        await CheckUniqueAsync(businessId, categoryId, null, name, sku, ct);
        var product = new CatalogProduct
        {
            OrganizationId = member.OrganizationId, BusinessId = businessId, Id = Guid.CreateVersion7(), CategoryId = categoryId, Name = name,
            Description = description, Sku = sku, PriceMinor = price, Currency = business.Currency, Destination = destination,
            SortOrder = sort ?? await db.CatalogProducts.CountAsync(p => p.CategoryId == categoryId, ct), CreatedAt = time.GetUtcNow(),
            IsAvailable = request.Available ?? true, QrEnabled = request.QrEnabled ?? false,
        };
        db.CatalogProducts.Add(product);
        Audit(member, http, CatalogEvents.ProductCreated, $"business={businessId:D};category={categoryId:D};product={product.Id:D}");
        await Guarded(() => db.SaveChangesAsync(ct));
        await tx.CommitAsync(ct);
        return ToInfo(product);
    }

    /// <summary>A new price applies to future sales only: recorded orders keep the price they were sold at.</summary>
    public async Task<ProductInfo> UpdateProductAsync(MemberAccess member, Guid businessId, Guid productId, UpdateProductRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        Guid? categoryId = request.CategoryId is null ? null : ValidId(request.CategoryId, "categoryId");
        var name = request.Name is null ? null : StructureService.ValidName(request.Name);
        long? price = request.PriceMinor is { } p ? ValidPrice(p) : null;
        var destination = request.Destination is null ? null : ValidDestination(request.Destination);
        var sort = ValidSort(request.SortOrder);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"update product={productId:D}", ct);
        var current = await ProductOrNotFoundAsync(businessId, productId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.ArchivedAt is not null)
        {
            throw new CloudException(409, CatalogErrors.ProductArchived, "Ce produit est archivé : restaurez-le d'abord.");
        }

        var next = new CatalogProduct
        {
            CategoryId = categoryId ?? current.CategoryId,
            Name = name ?? current.Name,
            PriceMinor = price ?? current.PriceMinor,
            Destination = destination ?? current.Destination,
            Description = request.Description is null ? current.Description : ValidDescription(request.Description),
            Sku = request.Sku is null ? current.Sku : ValidSku(request.Sku),
            SortOrder = sort ?? current.SortOrder,
            IsAvailable = request.Available ?? current.IsAvailable,
            QrEnabled = request.QrEnabled ?? current.QrEnabled,
        };
        if (next.CategoryId != current.CategoryId)
        {
            var target = await db.CatalogCategories.AsNoTracking().SingleOrDefaultAsync(c => c.BusinessId == businessId && c.Id == next.CategoryId, ct)
                ?? throw Invalid("Catégorie inconnue.");
            if (target.ArchivedAt is not null)
            {
                throw CategoryArchivedError();
            }
        }

        await CheckUniqueAsync(businessId, next.CategoryId, productId, next.Name, next.Sku, ct);
        var now = time.GetUtcNow();
        var updated = await Guarded(() => db.CatalogProducts
            .Where(x => x.OrganizationId == member.OrganizationId && x.Id == productId && x.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.CategoryId, next.CategoryId).SetProperty(x => x.Name, next.Name)
                .SetProperty(x => x.PriceMinor, next.PriceMinor).SetProperty(x => x.Destination, next.Destination)
                .SetProperty(x => x.Description, next.Description).SetProperty(x => x.Sku, next.Sku).SetProperty(x => x.SortOrder, next.SortOrder)
                .SetProperty(x => x.IsAvailable, next.IsAvailable).SetProperty(x => x.QrEnabled, next.QrEnabled)
                .SetProperty(x => x.Version, x => x.Version + 1).SetProperty(x => x.UpdatedAt, now), ct));
        if (updated != 1)
        {
            throw VersionConflict();
        }

        var fields = Changed(("category", next.CategoryId != current.CategoryId), ("name", next.Name != current.Name), ("price", next.PriceMinor != current.PriceMinor),
            ("destination", next.Destination != current.Destination), ("description", next.Description != current.Description), ("sku", next.Sku != current.Sku),
            ("sortOrder", next.SortOrder != current.SortOrder), ("available", next.IsAvailable != current.IsAvailable), ("qrEnabled", next.QrEnabled != current.QrEnabled));
        Audit(member, http, CatalogEvents.ProductUpdated, $"business={businessId:D};product={productId:D};version={current.Version + 1};fields={fields}");
        await db.SaveChangesAsync(ct);
        var result = ToInfo(await db.CatalogProducts.AsNoTracking().SingleAsync(x => x.Id == productId, ct)); // inside the tenant transaction (RLS)
        await tx.CommitAsync(ct);
        return result;
    }

    /// <summary>Restoring a product needs an active category (409 category_archived).</summary>
    public async Task<ProductInfo> SetProductArchivedAsync(MemberAccess member, Guid businessId, Guid productId, LifecycleRequest request, bool archive, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"{Verb(archive)} product={productId:D}", ct);
        var current = await ProductOrNotFoundAsync(businessId, productId, ct);
        CheckTransition(current.Version, request.ExpectedVersion, current.ArchivedAt, archive);
        if (!archive && await db.CatalogCategories.AnyAsync(c => c.Id == current.CategoryId && c.ArchivedAt != null, ct))
        {
            throw CategoryArchivedError();
        }

        var now = time.GetUtcNow();
        DateTimeOffset? archivedAt = archive ? now : null;
        var updated = await db.CatalogProducts
            .Where(x => x.OrganizationId == member.OrganizationId && x.Id == productId && x.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.ArchivedAt, archivedAt).SetProperty(x => x.Version, x => x.Version + 1).SetProperty(x => x.UpdatedAt, now), ct);
        if (updated != 1)
        {
            throw VersionConflict();
        }

        Audit(member, http, archive ? CatalogEvents.ProductArchived : CatalogEvents.ProductRestored,
            $"business={businessId:D};product={productId:D};version={current.Version + 1}");
        await db.SaveChangesAsync(ct);
        var result = ToInfo(await db.CatalogProducts.AsNoTracking().SingleAsync(x => x.Id == productId, ct)); // inside the tenant transaction (RLS)
        await tx.CommitAsync(ct);
        return result;
    }

    // ---------------------------------------------------------------- access and transactions

    /// <summary>Reads: the business must be visible (organization scope, or a business/branch scope of that business).</summary>
    private Task<T> ReadAsync<T>(MemberAccess member, Guid businessId, Func<Task<T>> read, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        return db.InTenantAsync(member.OrganizationId, async () =>
        {
            if (!await VisibleAsync(member, businessId, ct))
            {
                throw OrganizationAccessFilter.NotFound();
            }

            return await read();
        }, ct);
    }

    /// <summary>
    /// Writes: visible business (else 404), a scope covering the whole business (else 403, audited), then the
    /// organization lock, then an active business (else 409 business_archived).
    /// </summary>
    private async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction> BeginWriteAsync(MemberAccess member, Guid businessId, HttpContext http, string action, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        var tx = await db.BeginTenantAsync(member.OrganizationId, ct);
        try
        {
            if (!await VisibleAsync(member, businessId, ct))
            {
                throw OrganizationAccessFilter.NotFound();
            }

            if (!member.Scope.Covers(new AccessScope(businessId, null)))
            {
                await DeniedAsync(member, http, $"{action};business={businessId:D};scope={member.Scope}", ct);
            }

            await db.Database.ExecuteSqlAsync($"SELECT 1 FROM organizations WHERE id = {member.OrganizationId} FOR NO KEY UPDATE", ct);
            if (await db.BusinessArchivedAsync(businessId, ct))
            {
                throw Lifecycle.BusinessArchivedError();
            }

            return tx;
        }
        catch
        {
            await tx.DisposeAsync();
            throw;
        }
    }

    private Task<bool> VisibleAsync(MemberAccess member, Guid businessId, CancellationToken ct) =>
        member.Scope.BusinessId is { } scoped && scoped != businessId
            ? Task.FromResult(false)
            : db.Businesses.AsNoTracking().AnyAsync(b => b.OrganizationId == member.OrganizationId && b.Id == businessId, ct);

    private async Task DeniedAsync(MemberAccess member, HttpContext http, string details, CancellationToken ct)
    {
        await db.Database.RollbackTransactionAsync(ct);
        db.ChangeTracker.Clear();
        await db.InTenantAsync(member.OrganizationId, () =>
        {
            AuthAudit.Add(db, time, AccessEvents.PermissionDenied, http, member.UserId, member.SessionId, member.OrganizationId, details: details);
            return db.SaveChangesAsync(ct);
        }, ct);
        throw OrganizationAccessFilter.Forbidden();
    }

    private void Audit(MemberAccess member, HttpContext http, string auditEvent, string details) =>
        AuthAudit.Add(db, time, auditEvent, http, member.UserId, member.SessionId, member.OrganizationId, details: details);

    /// <summary>
    /// The service checks first, under the organization lock; if the database still refuses (unique index, foreign or
    /// check constraint, e.g. a concurrent writer outside this service), the answer is a 409, never a 500.
    /// </summary>
    private static async Task<T> Guarded<T>(Func<Task<T>> write)
    {
        try
        {
            return await write();
        }
        catch (Exception ex) when (Postgres(ex) is { } pg)
        {
            throw pg.SqlState switch
            {
                PostgresErrorCodes.UniqueViolation when pg.ConstraintName?.Contains("sku", StringComparison.Ordinal) == true => SkuTaken(),
                PostgresErrorCodes.UniqueViolation => NameTaken("Ce nom est déjà utilisé."),
                PostgresErrorCodes.ForeignKeyViolation or PostgresErrorCodes.RestrictViolation when pg.ConstraintName?.Contains("currency", StringComparison.Ordinal) == true =>
                    new CloudException(409, CatalogErrors.CurrencyInUse, "La devise ne correspond plus à celle de l'entreprise : rechargez."),
                _ => new CloudException(409, AccessErrors.VersionConflict, "Modification refusée par une contrainte : rechargez et réessayez."),
            };
        }
    }

    private static PostgresException? Postgres(Exception ex) =>
        (ex as PostgresException ?? ex.InnerException as PostgresException) is { } pg && IsConstraint(pg) ? pg : null;

    private static bool IsConstraint(PostgresException pg) =>
        pg.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation or PostgresErrorCodes.RestrictViolation or PostgresErrorCodes.CheckViolation;

    // ---------------------------------------------------------------- queries and validation

    private sealed class CategoryRow
    {
        public CatalogCategory Category { get; init; } = null!;
        public int ActiveProducts { get; init; }
    }

    private IQueryable<CategoryRow> CategoryRows(Guid businessId) =>
        db.CatalogCategories.AsNoTracking().Where(c => c.BusinessId == businessId).Select(c => new CategoryRow
        {
            Category = c,
            ActiveProducts = db.CatalogProducts.Count(p => p.OrganizationId == c.OrganizationId && p.CategoryId == c.Id && p.ArchivedAt == null),
        });

    private async Task<CategoryInfo?> CategoryInfoAsync(Guid businessId, Guid categoryId, CancellationToken ct) =>
        await CategoryRows(businessId).Where(r => r.Category.Id == categoryId).Select(r => ToInfo(r.Category, r.ActiveProducts)).SingleOrDefaultAsync(ct);

    private async Task<CatalogCategory> CategoryOrNotFoundAsync(Guid businessId, Guid categoryId, CancellationToken ct) =>
        await db.CatalogCategories.AsNoTracking().SingleOrDefaultAsync(c => c.BusinessId == businessId && c.Id == categoryId, ct)
            ?? throw OrganizationAccessFilter.NotFound();

    private async Task<CatalogProduct> ProductOrNotFoundAsync(Guid businessId, Guid productId, CancellationToken ct) =>
        await db.CatalogProducts.AsNoTracking().SingleOrDefaultAsync(p => p.BusinessId == businessId && p.Id == productId, ct)
            ?? throw OrganizationAccessFilter.NotFound();

    /// <summary>Product names unique within their category, SKUs within the business (case-insensitive, archived included).</summary>
    private async Task CheckUniqueAsync(Guid businessId, Guid categoryId, Guid? self, string name, string? sku, CancellationToken ct)
    {
        if (Taken(await db.CatalogProducts.Where(p => p.BusinessId == businessId && p.CategoryId == categoryId && p.Id != self).Select(p => p.Name).ToListAsync(ct), name))
        {
            throw NameTaken("Un produit de cette catégorie porte déjà ce nom (les produits archivés gardent leur nom).");
        }

        if (sku is not null && Taken(await db.CatalogProducts.Where(p => p.BusinessId == businessId && p.Id != self && p.Sku != null).Select(p => p.Sku!).ToListAsync(ct), sku))
        {
            throw SkuTaken();
        }
    }

    private static bool Taken(List<string> existing, string value) =>
        existing.Exists(n => string.Equals(n, value, StringComparison.OrdinalIgnoreCase));

    private static string Changed(params (string Field, bool Changed)[] fields) =>
        string.Join(',', fields.Where(f => f.Changed).Select(f => f.Field)) is { Length: > 0 } list ? list : "none";

    private static Guid ValidId(string? value, string field) =>
        Guid.TryParse(value, out var id) ? id : throw Invalid($"{field} invalide.");

    private static long ValidPrice(long price) =>
        price is >= 0 and <= MaxPriceMinor ? price : throw Invalid("Prix invalide (unités mineures de la devise, ≥ 0).");

    private static string ValidDestination(string? value) =>
        value is not null && Destinations.All.Contains(value, StringComparer.Ordinal)
            ? value
            : throw Invalid($"Destination invalide (valeurs : {string.Join(", ", Destinations.All)}).");

    private static string? ValidDescription(string? value)
    {
        var text = value?.Trim();
        if (string.IsNullOrEmpty(text))
        {
            return null;
        }

        return text.Length <= MaxDescriptionLength && !text.Any(c => char.IsControl(c) && c is not '\n')
            ? text
            : throw Invalid($"Description invalide (au plus {MaxDescriptionLength} caractères).");
    }

    private static string? ValidSku(string? value)
    {
        var sku = value?.Trim();
        if (string.IsNullOrEmpty(sku))
        {
            return null;
        }

        return sku.Length <= MaxSkuLength && sku.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.')
            ? sku
            : throw Invalid($"Référence (SKU) invalide (1 à {MaxSkuLength} caractères : lettres, chiffres, - _ .).");
    }

    private static int? ValidSort(int? value) =>
        value is null or (>= 0 and <= 100_000) ? value : throw Invalid("Position invalide (0 à 100000).");

    private static void CheckVersion(int version, int expected)
    {
        if (version != expected)
        {
            throw VersionConflict();
        }
    }

    private static void CheckTransition(int version, int expected, DateTimeOffset? archivedAt, bool archive)
    {
        CheckVersion(version, expected);
        if (archive == archivedAt is not null)
        {
            throw new CloudException(409, Lifecycle.InvalidState, archive ? "Déjà archivé." : "N'est pas archivé.");
        }
    }

    private static string Verb(bool archive) => archive ? "archive" : "restore";

    private static CloudException Invalid(string message) => new(400, CatalogErrors.InvalidProduct, message);

    private static CloudException NameTaken(string message) => new(409, StructureErrors.NameTaken, message);

    private static CloudException SkuTaken() => new(409, CatalogErrors.SkuTaken, "Cette référence (SKU) est déjà utilisée dans l'entreprise.");

    private static CloudException CategoryArchivedError() => new(409, CatalogErrors.CategoryArchived, "Cette catégorie est archivée : restaurez-la d'abord.");

    private static CloudException VersionConflict() => new(409, AccessErrors.VersionConflict, "Cette ressource a été modifiée entre-temps : rechargez-la.");

    private static BusinessCurrencyInfo ToCurrency(Business b) =>
        new(b.Id.ToString("D"), b.Currency, b.Currency is { } c && Currencies.Decimals.TryGetValue(c, out var d) ? d : null, b.Version);

    private static CategoryInfo ToInfo(CatalogCategory c, int activeProducts) =>
        new(c.Id.ToString("D"), c.BusinessId.ToString("D"), c.Name, c.SortOrder, c.Version, c.CreatedAt, c.UpdatedAt, Lifecycle.Status(c.ArchivedAt), c.ArchivedAt, activeProducts);

    private static ProductInfo ToInfo(CatalogProduct p) =>
        new(p.Id.ToString("D"), p.BusinessId.ToString("D"), p.CategoryId.ToString("D"), p.Name, p.Description, p.Sku, p.PriceMinor, p.Currency,
            p.Destination, p.SortOrder, p.Version, p.CreatedAt, p.UpdatedAt, Lifecycle.Status(p.ArchivedAt), p.ArchivedAt, p.IsAvailable, p.QrEnabled);
}

/// <summary>Limits shared with the gateway protocol.</summary>
internal static class SyncLimits
{
    /// <summary>Same bound as a gateway catalog snapshot (<c>SyncProtocol.MaxCatalogProducts</c>), so a business catalog fits one branch.</summary>
    public const int MaxProductsPerBusiness = Pos.Sync.SyncProtocol.MaxCatalogProducts;
}

// ------------------------------------------------------------------------------------------------ routes

public static class CatalogApi
{
    public static void Map(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        const string business = "/businesses/{businessId:guid}";
        const string catalog = business + "/catalog";

        organization.MapGet(business + "/currency", (Guid businessId, HttpContext h, CatalogService s, CancellationToken ct) => s.CurrencyAsync(Member(h), businessId, ct))
            .RequirePermission(Permissions.CatalogRead)
            .WithName("GetBusinessCurrency").WithSummary("The business currency (catalog prices are in its minor units) and its decimals.")
            .Produces<BusinessCurrencyInfo>();

        organization.MapPut(business + "/currency", (Guid businessId, SetCurrencyRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.SetCurrencyAsync(Member(h), businessId, r, h, ct))
            .RequirePermission(Permissions.BusinessesManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("SetBusinessCurrency").WithSummary("Configure the business currency (expectedVersion = business version); refused once products exist.")
            .Produces<BusinessCurrencyInfo>().ProducesErrors(400, 409);

        organization.MapGet(catalog + "/categories", (Guid businessId, bool? includeArchived, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.CategoriesAsync(Member(h), businessId, includeArchived ?? false, ct))
            .RequirePermission(Permissions.CatalogRead)
            .WithName("ListCatalogCategories").WithSummary("Categories of a business catalog (active only unless includeArchived=true).")
            .Produces<List<CategoryInfo>>();

        organization.MapPost(catalog + "/categories", async (Guid businessId, CreateCategoryRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                Results.Json(await s.CreateCategoryAsync(Member(h), businessId, r, h, ct), statusCode: StatusCodes.Status201Created))
            .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("CreateCatalogCategory").WithSummary("Create a category (name unique in the business, case-insensitive).")
            .Produces<CategoryInfo>(StatusCodes.Status201Created).ProducesErrors(400, 409);

        organization.MapGet(catalog + "/categories/{categoryId:guid}", (Guid businessId, Guid categoryId, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.CategoryAsync(Member(h), businessId, categoryId, ct))
            .RequirePermission(Permissions.CatalogRead)
            .WithName("GetCatalogCategory").WithSummary("A category of a business catalog.")
            .Produces<CategoryInfo>();

        organization.MapPatch(catalog + "/categories/{categoryId:guid}", (Guid businessId, Guid categoryId, UpdateCategoryRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.UpdateCategoryAsync(Member(h), businessId, categoryId, r, h, ct))
            .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("UpdateCatalogCategory").WithSummary("Rename or reorder a category (expectedVersion required).")
            .Produces<CategoryInfo>().ProducesErrors(400, 409);

        organization.MapGet(catalog + "/products", (Guid businessId, Guid? categoryId, bool? includeArchived, int? limit, int? offset, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.ProductsAsync(Member(h), businessId, categoryId, includeArchived ?? false, limit, offset, ct))
            .RequirePermission(Permissions.CatalogRead)
            .WithName("ListCatalogProducts").WithSummary("Products of a business catalog, paged (limit ≤ 500), optionally of one category.")
            .Produces<ProductPage>().ProducesErrors(400);

        organization.MapPost(catalog + "/products", async (Guid businessId, CreateProductRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                Results.Json(await s.CreateProductAsync(Member(h), businessId, r, h, ct), statusCode: StatusCodes.Status201Created))
            .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("CreateCatalogProduct").WithSummary("Create a product (price in minor units of the business currency; destination cuisine, bar or comptoir).")
            .Produces<ProductInfo>(StatusCodes.Status201Created).ProducesErrors(400, 409);

        organization.MapGet(catalog + "/products/{productId:guid}", (Guid businessId, Guid productId, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.ProductAsync(Member(h), businessId, productId, ct))
            .RequirePermission(Permissions.CatalogRead)
            .WithName("GetCatalogProduct").WithSummary("A product of a business catalog.")
            .Produces<ProductInfo>();

        organization.MapPatch(catalog + "/products/{productId:guid}", (Guid businessId, Guid productId, UpdateProductRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                s.UpdateProductAsync(Member(h), businessId, productId, r, h, ct))
            .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("UpdateCatalogProduct").WithSummary("Edit a product (expectedVersion required); a new price applies to future sales only.")
            .Produces<ProductInfo>().ProducesErrors(400, 409);

        foreach (var archive in new[] { true, false })
        {
            var verb = archive ? "archive" : "restore";
            var title = archive ? "Archive" : "Restore";
            organization.MapPost(catalog + $"/categories/{{categoryId:guid}}/{verb}", (Guid businessId, Guid categoryId, LifecycleRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                    s.SetCategoryArchivedAsync(Member(h), businessId, categoryId, r, archive, h, ct))
                .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
                .WithName($"{title}CatalogCategory")
                .WithSummary(archive ? "Archive a category without active products (expectedVersion required)." : "Restore an archived category (expectedVersion required).")
                .Produces<CategoryInfo>().ProducesErrors(409);

            organization.MapPost(catalog + $"/products/{{productId:guid}}/{verb}", (Guid businessId, Guid productId, LifecycleRequest r, HttpContext h, CatalogService s, CancellationToken ct) =>
                    s.SetProductArchivedAsync(Member(h), businessId, productId, r, archive, h, ct))
                .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit)
                .WithName($"{title}CatalogProduct")
                .WithSummary(archive ? "Archive a product (expectedVersion required); sales history is kept." : "Restore an archived product of an active category (expectedVersion required).")
                .Produces<ProductInfo>().ProducesErrors(409);
        }
    }

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
