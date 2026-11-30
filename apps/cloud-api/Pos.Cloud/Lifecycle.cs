using Microsoft.EntityFrameworkCore;

namespace Pos.Cloud;

/// <summary>
/// Business and branch lifecycle (doc 17, ADR-035). A business or branch is active or archived (<c>archived_at</c>);
/// a branch is effectively archived when it or its business is. Archived resources keep all their history (orders,
/// sync events, reports, audit) and accept no new provisioning (gateway codes, registrations, branches, report keys,
/// invitations) and no new operations (events that occurred after the archive are held by the gateway).
/// Nothing is ever deleted and nothing changes tenant.
/// </summary>
public static class Lifecycle
{
    public const string Active = "active";
    public const string Archived = "archived";

    /// <summary>Error codes (stable).</summary>
    public const string BranchArchived = "branch_archived";
    public const string BusinessArchived = "business_archived";
    public const string InvalidState = "invalid_state";

    public static string Status(DateTimeOffset? archivedAt) => archivedAt is null ? Active : Archived;

    /// <summary>Whether a branch is archived or belongs to an archived business (within the current tenant context).</summary>
    public static Task<bool> BranchArchivedAsync(this CloudDb db, Guid branchId, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        return (
            from b in db.Branches.AsNoTracking()
            join biz in db.Businesses.AsNoTracking() on new { b.OrganizationId, b.BusinessId } equals new { biz.OrganizationId, BusinessId = biz.Id }
            where b.Id == branchId
            select b.ArchivedAt != null || biz.ArchivedAt != null).SingleOrDefaultAsync(ct);
    }

    public static Task<bool> BusinessArchivedAsync(this CloudDb db, Guid businessId, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.Businesses.AsNoTracking().Where(b => b.Id == businessId).Select(b => b.ArchivedAt != null).SingleOrDefaultAsync(ct);
    }

    public static CloudException BranchArchivedError() =>
        new(409, BranchArchived, "Cette succursale (ou son entreprise) est archivée : restaurez-la d'abord.");

    public static CloudException BusinessArchivedError() =>
        new(409, BusinessArchived, "Cette entreprise est archivée : restaurez-la d'abord.");
}

/// <summary>
/// Database-level sibling-name uniqueness (doc 17 §4): unique indexes on <c>(organization, lower(name))</c> for
/// businesses and <c>(organization, business, lower(name))</c> for branches. Created only when no legacy duplicate
/// exists: existing rows are never renamed or deleted. The service keeps its stricter, culture-independent check.
/// </summary>
public static class NameUniqueness
{
    public const string BusinessIndex = "ux_businesses_name";
    public const string BranchIndex = "ux_branches_name";

    /// <summary>Idempotent; run by the migration (schema owner) and by <c>enforce-unique-names</c>.</summary>
    public const string EnforceSql = """
        DO $$
        BEGIN
          IF to_regclass('public.ux_businesses_name') IS NULL THEN
            IF EXISTS (SELECT 1 FROM public.businesses GROUP BY organization_id, lower(name) HAVING count(*) > 1) THEN
              RAISE WARNING 'businesses: legacy duplicate names; unique index not created (Pos.Cloud name-conflicts)';
            ELSE
              CREATE UNIQUE INDEX ux_businesses_name ON public.businesses (organization_id, lower(name));
            END IF;
          END IF;
          IF to_regclass('public.ux_branches_name') IS NULL THEN
            IF EXISTS (SELECT 1 FROM public.branches GROUP BY organization_id, business_id, lower(name) HAVING count(*) > 1) THEN
              RAISE WARNING 'branches: legacy duplicate names; unique index not created (Pos.Cloud name-conflicts)';
            ELSE
              CREATE UNIQUE INDEX ux_branches_name ON public.branches (organization_id, business_id, lower(name));
            END IF;
          END IF;
        END $$;
        """;

    /// <summary>Legacy conflicts, ids only (platform role: reads every tenant).</summary>
    public const string ConflictsSql = """
        SELECT 'business' AS "Kind", organization_id AS "OrganizationId", NULL::uuid AS "BusinessId",
               string_agg(id::text, ',' ORDER BY created_at, id) AS "Ids"
        FROM businesses GROUP BY organization_id, lower(name) HAVING count(*) > 1
        UNION ALL
        SELECT 'branch', organization_id, business_id, string_agg(id::text, ',' ORDER BY created_at, id)
        FROM branches GROUP BY organization_id, business_id, lower(name) HAVING count(*) > 1
        ORDER BY 1, 2, 3
        """;

    public sealed record Conflict(string Kind, Guid OrganizationId, Guid? BusinessId, string Ids);
}
