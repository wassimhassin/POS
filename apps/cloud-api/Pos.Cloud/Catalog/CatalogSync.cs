using Microsoft.EntityFrameworkCore;
using Pos.Sync;

namespace Pos.Cloud.Catalog;

/// <summary>
/// Phase 2.2B (doc 19): the snapshot a gateway pulls. The business comes from the authenticated gateway credential (never
/// from the request), inside the tenant transaction (RLS). The organization row is share-locked first: catalog writers hold
/// it exclusively (FOR NO KEY UPDATE), so the revision, categories and products are read from one consistent state.
/// </summary>
public static class CatalogSync
{
    public static async Task<CatalogPull> PullAsync(CloudDb db, GatewayPrincipal gateway, long? known, TimeProvider time, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(gateway);
        ArgumentNullException.ThrowIfNull(time);
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM organizations WHERE id = {gateway.OrganizationId} FOR SHARE", ct);
        var business = await db.Businesses.AsNoTracking()
            .Where(b => b.OrganizationId == gateway.OrganizationId && b.Id == gateway.BusinessId)
            .Select(b => new { b.Currency, b.CatalogRevision })
            .SingleAsync(ct);
        if (known == business.CatalogRevision)
        {
            return new CatalogPull(business.CatalogRevision, null);
        }

        var categories = await db.CatalogCategories.AsNoTracking()
            .Where(c => c.OrganizationId == gateway.OrganizationId && c.BusinessId == gateway.BusinessId)
            .OrderBy(c => c.SortOrder).ThenBy(c => c.Name).ThenBy(c => c.Id)
            .Select(c => new CatalogSnapshotCategory(c.Id.ToString(), c.Name, c.SortOrder, c.ArchivedAt != null))
            .ToListAsync(ct);
        var products = await (
            from p in db.CatalogProducts.AsNoTracking()
            join c in db.CatalogCategories.AsNoTracking() on new { p.OrganizationId, p.BusinessId, p.CategoryId } equals new { c.OrganizationId, c.BusinessId, CategoryId = c.Id }
            where p.OrganizationId == gateway.OrganizationId && p.BusinessId == gateway.BusinessId
            orderby c.SortOrder, c.Name, c.Id, p.SortOrder, p.Name, p.Id
            select new { p.Id, p.CategoryId, p.Name, p.Sku, p.PriceMinor, p.Destination, p.SortOrder, Archived = p.ArchivedAt != null, p.IsAvailable, p.QrEnabled })
            .ToListAsync(ct);
        return new CatalogPull(business.CatalogRevision, CatalogSnapshots.Create(
            gateway.BusinessId.ToString(), business.CatalogRevision, business.Currency?.Trim(), time.GetUtcNow(), categories,
            [.. products.Select(p => new CatalogSnapshotProduct(p.Id.ToString(), p.CategoryId.ToString(), p.Name, p.Sku, p.PriceMinor, p.Destination, p.SortOrder, p.Archived,
                // Phase 2.4F: only the non-default flags travel (null otherwise), so existing snapshots keep their hash.
                p.IsAvailable ? null : true, p.QrEnabled ? true : null))]));
    }
}
