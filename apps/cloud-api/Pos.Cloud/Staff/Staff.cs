using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Staff;

// ------------------------------------------------------------------------------------------------ contracts

/// <summary>
/// A branch staff member (doc 20). <c>pinSet</c>: a PIN has been issued (the PIN itself is only ever returned once, by the
/// call that issues it). <c>branchIds</c>: the branches whose gateway lets this member sign in.
/// </summary>
public sealed record StaffInfo(string Id, string BusinessId, string DisplayName, string Role, List<string> Permissions, List<string> BranchIds,
    bool PinSet, DateTimeOffset? PinSetAt, int Version, DateTimeOffset CreatedAt, DateTimeOffset? UpdatedAt, string Status, DateTimeOffset? DeactivatedAt);

/// <summary>The member and their new PIN: shown once to the manager, who hands it over. Never logged, never stored in clear.</summary>
public sealed record StaffWithPin(StaffInfo Member, string Pin);

/// <summary><c>permissions</c> omitted = the role's standard set.</summary>
public sealed record CreateStaffRequest(string DisplayName, string Role, List<string> BranchIds, List<string>? Permissions = null);

/// <summary>Omitted (null) fields are unchanged.</summary>
public sealed record UpdateStaffRequest(int ExpectedVersion, string? DisplayName = null, string? Role = null, List<string>? Permissions = null, List<string>? BranchIds = null);

public sealed record StaffRoleInfo(string Id, List<string> StandardPermissions);

/// <summary>Operational roles, their standard permissions and every permission (for the dashboard's editor).</summary>
public sealed record StaffRolesInfo(List<StaffRoleInfo> Roles, List<string> Permissions, int PinLength);

public static class StaffErrors
{
    public const string InvalidStaff = "invalid_staff";
    public const string StaffDeactivated = "staff_deactivated";
}

/// <summary>Audit events (stable). Details: ids, versions and changed field names only — never names or PINs.</summary>
public static class StaffEvents
{
    public const string Created = "staff_created";
    public const string Updated = "staff_updated";
    public const string PinIssued = "staff_pin_issued";
    public const string Deactivated = "staff_deactivated";
    public const string Reactivated = "staff_reactivated";
}

// ------------------------------------------------------------------------------------------------ service

/// <summary>
/// Branch staff of a business (doc 20): separate from cloud accounts (they never sign in to the cloud). Same rules as the
/// catalog (doc 18): tenant transaction (RLS); reads need a scope covering the business; writes need a business-wide scope,
/// take the organization lock and are conditional on the expected version. A PIN is generated here, unique among the
/// business's active staff (checked here, enforced by a unique index on the verifier), returned once and stored only as a
/// keyed verifier. Deactivation revokes access: the member disappears from the gateways' next snapshot.
/// </summary>
public sealed class StaffService(CloudDb db, SecretKeyRing keys, TimeProvider time)
{
    public const int MaxStaff = StaffSnapshots.MaxMembers;
    internal const string PinKeyPurpose = "staff-pin-key";

    public static StaffRolesInfo Roles() => new(
        [.. StaffRoles.All.Select(r => new StaffRoleInfo(r, [.. StaffPermissions.Defaults(r)]))], [.. StaffPermissions.All], StaffPins.Length);

    public Task<List<StaffInfo>> ListAsync(MemberAccess member, Guid businessId, bool includeDeactivated, CancellationToken ct) =>
        ReadAsync(member, businessId, async () =>
        {
            var rows = await db.StaffMembers.AsNoTracking()
                .Where(s => s.BusinessId == businessId && (includeDeactivated || s.DeactivatedAt == null))
                .OrderBy(s => s.DisplayName).ThenBy(s => s.Id).ToListAsync(ct);
            var assignments = await AssignmentsAsync(businessId, null, ct);
            return rows.Select(s => ToInfo(s, assignments)).ToList();
        }, ct);

    public Task<StaffInfo> GetAsync(MemberAccess member, Guid businessId, Guid staffId, CancellationToken ct) =>
        ReadAsync(member, businessId, async () => await InfoAsync(businessId, staffId, ct) ?? throw OrganizationAccessFilter.NotFound(), ct);

    public async Task<StaffWithPin> CreateAsync(MemberAccess member, Guid businessId, CreateStaffRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = ValidName(request.DisplayName);
        var role = ValidRole(request.Role);
        var permissions = ValidPermissions(request.Permissions ?? [.. StaffPermissions.Defaults(role)]);
        var branchIds = ValidBranchIds(request.BranchIds);
        await using var tx = await BeginWriteAsync(member, businessId, http, "create staff", ct);
        var siblings = await db.StaffMembers.Where(s => s.BusinessId == businessId).Select(s => new { s.DisplayName, s.DeactivatedAt }).ToListAsync(ct);
        if (siblings.Count >= MaxStaff)
        {
            throw new CloudException(409, StructureErrors.LimitReached, $"Nombre maximal de membres du personnel atteint ({MaxStaff}).");
        }

        if (siblings.Exists(s => s.DeactivatedAt == null && string.Equals(s.DisplayName, name, StringComparison.OrdinalIgnoreCase)))
        {
            throw NameTaken();
        }

        await CheckBranchesAsync(businessId, branchIds, ct);
        var (pin, verifier) = await IssuePinAsync(member, businessId, null, ct);
        var now = time.GetUtcNow();
        var staff = new StaffMember
        {
            OrganizationId = member.OrganizationId, BusinessId = businessId, Id = Guid.CreateVersion7(), DisplayName = name, Role = role,
            Permissions = [.. permissions], PinVerifier = verifier, PinSetAt = now, CreatedAt = now,
        };
        db.StaffMembers.Add(staff);
        db.StaffBranchAssignments.AddRange(branchIds.Select(b => new StaffBranchAssignment
        {
            OrganizationId = member.OrganizationId, BusinessId = businessId, StaffId = staff.Id, BranchId = b,
        }));
        Audit(member, http, StaffEvents.Created, $"business={businessId:D};staff={staff.Id:D};role={role};branches={branchIds.Count}");
        await Guarded(() => db.SaveChangesAsync(ct));
        var result = new StaffWithPin((await InfoAsync(businessId, staff.Id, ct))!, pin);
        await tx.CommitAsync(ct);
        return result;
    }

    public async Task<StaffInfo> UpdateAsync(MemberAccess member, Guid businessId, Guid staffId, UpdateStaffRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = request.DisplayName is null ? null : ValidName(request.DisplayName);
        var role = request.Role is null ? null : ValidRole(request.Role);
        var permissions = request.Permissions is null ? null : ValidPermissions(request.Permissions);
        var branchIds = request.BranchIds is null ? null : ValidBranchIds(request.BranchIds);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"update staff={staffId:D}", ct);
        var current = await RowOrNotFoundAsync(businessId, staffId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.DeactivatedAt is not null)
        {
            throw Deactivated();
        }

        if (name is not null && await NameTakenAsync(businessId, staffId, name, ct))
        {
            throw NameTaken();
        }

        var assigned = (await AssignmentsAsync(businessId, staffId, ct)).GetValueOrDefault(staffId) ?? [];
        var branchesChanged = branchIds is not null && !branchIds.Select(b => b.ToString("D")).ToHashSet(StringComparer.Ordinal).SetEquals(assigned);
        if (branchesChanged)
        {
            await CheckBranchesAsync(businessId, branchIds!, ct);
        }

        var newName = name ?? current.DisplayName;
        var newRole = role ?? current.Role;
        var newPermissions = permissions?.ToArray() ?? current.Permissions;
        var now = time.GetUtcNow();
        var updated = await Guarded(() => db.StaffMembers
            .Where(s => s.OrganizationId == member.OrganizationId && s.Id == staffId && s.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(s => s.DisplayName, newName).SetProperty(s => s.Role, newRole).SetProperty(s => s.Permissions, newPermissions)
                .SetProperty(s => s.Version, s => s.Version + 1).SetProperty(s => s.UpdatedAt, now), ct));
        if (updated != 1)
        {
            throw VersionConflict();
        }

        if (branchesChanged)
        {
            await db.StaffBranchAssignments.Where(a => a.StaffId == staffId && !branchIds!.Contains(a.BranchId)).ExecuteDeleteAsync(ct);
            db.StaffBranchAssignments.AddRange(branchIds!.Where(b => !assigned.Contains(b.ToString("D"))).Select(b => new StaffBranchAssignment
            {
                OrganizationId = member.OrganizationId, BusinessId = businessId, StaffId = staffId, BranchId = b,
            }));
        }

        var fields = Changed(("displayName", newName != current.DisplayName), ("role", newRole != current.Role),
            ("permissions", !newPermissions.SequenceEqual(current.Permissions)), ("branchIds", branchesChanged));
        Audit(member, http, StaffEvents.Updated, $"business={businessId:D};staff={staffId:D};version={current.Version + 1};fields={fields}");
        await Guarded(() => db.SaveChangesAsync(ct));
        var result = (await InfoAsync(businessId, staffId, ct))!; // read inside the tenant transaction (RLS)
        await tx.CommitAsync(ct);
        return result;
    }

    /// <summary>Issues a new PIN (the previous one stops working at the next gateway snapshot).</summary>
    public async Task<StaffWithPin> ResetPinAsync(MemberAccess member, Guid businessId, Guid staffId, LifecycleRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"reset pin staff={staffId:D}", ct);
        var current = await RowOrNotFoundAsync(businessId, staffId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.DeactivatedAt is not null)
        {
            throw Deactivated();
        }

        var result = await SetPinAsync(member, businessId, current, null, http, StaffEvents.PinIssued, ct);
        await tx.CommitAsync(ct);
        return result;
    }

    /// <summary>
    /// Deactivation revokes the member's access everywhere (removed from the next gateway snapshot; the gateway then closes their
    /// operator sessions). The row stays for attribution. Reactivation issues a new PIN.
    /// </summary>
    public async Task<StaffInfo> DeactivateAsync(MemberAccess member, Guid businessId, Guid staffId, LifecycleRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"deactivate staff={staffId:D}", ct);
        var current = await RowOrNotFoundAsync(businessId, staffId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.DeactivatedAt is not null)
        {
            throw new CloudException(409, Lifecycle.InvalidState, "Déjà désactivé.");
        }

        var now = time.GetUtcNow();
        var updated = await db.StaffMembers
            .Where(s => s.OrganizationId == member.OrganizationId && s.Id == staffId && s.Version == request.ExpectedVersion)
            .ExecuteUpdateAsync(u => u.SetProperty(s => s.DeactivatedAt, now).SetProperty(s => s.Version, s => s.Version + 1).SetProperty(s => s.UpdatedAt, now), ct);
        if (updated != 1)
        {
            throw VersionConflict();
        }

        Audit(member, http, StaffEvents.Deactivated, $"business={businessId:D};staff={staffId:D};version={current.Version + 1}");
        await db.SaveChangesAsync(ct);
        var result = (await InfoAsync(businessId, staffId, ct))!;
        await tx.CommitAsync(ct);
        return result;
    }

    public async Task<StaffWithPin> ReactivateAsync(MemberAccess member, Guid businessId, Guid staffId, LifecycleRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await using var tx = await BeginWriteAsync(member, businessId, http, $"reactivate staff={staffId:D}", ct);
        var current = await RowOrNotFoundAsync(businessId, staffId, ct);
        CheckVersion(current.Version, request.ExpectedVersion);
        if (current.DeactivatedAt is null)
        {
            throw new CloudException(409, Lifecycle.InvalidState, "N'est pas désactivé.");
        }

        if (await NameTakenAsync(businessId, staffId, current.DisplayName, ct))
        {
            throw NameTaken();
        }

        var result = await SetPinAsync(member, businessId, current, time.GetUtcNow(), http, StaffEvents.Reactivated, ct);
        await tx.CommitAsync(ct);
        return result;
    }

    // ---------------------------------------------------------------- PINs

    /// <summary>New PIN + verifier; <paramref name="reactivate"/> set clears the deactivation in the same update.</summary>
    private async Task<StaffWithPin> SetPinAsync(MemberAccess member, Guid businessId, StaffMember current, DateTimeOffset? reactivate, HttpContext http, string auditEvent, CancellationToken ct)
    {
        var (pin, verifier) = await IssuePinAsync(member, businessId, current.Id, ct);
        var now = time.GetUtcNow();
        var rows = db.StaffMembers.Where(s => s.OrganizationId == member.OrganizationId && s.Id == current.Id && s.Version == current.Version);
        var updated = await Guarded(() => reactivate is null
            ? rows.ExecuteUpdateAsync(u => u.SetProperty(s => s.PinVerifier, verifier).SetProperty(s => s.PinSetAt, now)
                .SetProperty(s => s.Version, s => s.Version + 1).SetProperty(s => s.UpdatedAt, now), ct)
            : rows.ExecuteUpdateAsync(u => u.SetProperty(s => s.PinVerifier, verifier).SetProperty(s => s.PinSetAt, now)
                .SetProperty(s => s.DeactivatedAt, (DateTimeOffset?)null)
                .SetProperty(s => s.Version, s => s.Version + 1).SetProperty(s => s.UpdatedAt, now), ct));
        if (updated != 1)
        {
            throw VersionConflict();
        }

        Audit(member, http, auditEvent, $"business={businessId:D};staff={current.Id:D};version={current.Version + 1}");
        await db.SaveChangesAsync(ct);
        return new StaffWithPin((await InfoAsync(businessId, current.Id, ct))!, pin);
    }

    /// <summary>A random PIN whose verifier no other active member of the business holds (the unique index is the backstop).</summary>
    private async Task<(string Pin, string Verifier)> IssuePinAsync(MemberAccess member, Guid businessId, Guid? self, CancellationToken ct)
    {
        var key = await PinKeyAsync(member, businessId, ct);
        var taken = (await db.StaffMembers.Where(s => s.BusinessId == businessId && s.DeactivatedAt == null && s.Id != self && s.PinVerifier != null)
            .Select(s => s.PinVerifier!).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        if (taken.Count >= 5000)
        {
            throw new CloudException(409, StructureErrors.LimitReached, "Plus aucun code PIN disponible pour cette entreprise.");
        }

        var business = businessId.ToString("D");
        var pin = StaffPins.Generate(p => taken.Contains(StaffPins.Verifier(key, business, p)));
        return (pin, StaffPins.Verifier(key, business, pin));
    }

    /// <summary>The business's PIN key, created (sealed with the data keys) on first use. Runs under the organization lock.</summary>
    private async Task<byte[]> PinKeyAsync(MemberAccess member, Guid businessId, CancellationToken ct)
    {
        var row = await db.Businesses.AsNoTracking().Where(b => b.Id == businessId).Select(b => new { b.StaffPinKey, b.StaffPinKeyId }).SingleAsync(ct);
        if (row.StaffPinKey is not null)
        {
            return keys.Unprotect(row.StaffPinKey, PinKeyPurpose, businessId);
        }

        var key = RandomNumberGenerator.GetBytes(StaffPins.KeyBytes);
        var sealedKey = keys.Protect(key, PinKeyPurpose, businessId);
        var keyId = SecretKeyRing.KeyIdOf(sealedKey);
        await db.Businesses.Where(b => b.OrganizationId == member.OrganizationId && b.Id == businessId)
            .ExecuteUpdateAsync(u => u.SetProperty(b => b.StaffPinKey, sealedKey).SetProperty(b => b.StaffPinKeyId, keyId), ct);
        return key;
    }

    // ---------------------------------------------------------------- transactions (same rules as the catalog, doc 18)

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
                await db.Database.RollbackTransactionAsync(ct);
                db.ChangeTracker.Clear();
                await db.InTenantAsync(member.OrganizationId, () =>
                {
                    AuthAudit.Add(db, time, AccessEvents.PermissionDenied, http, member.UserId, member.SessionId, member.OrganizationId,
                        details: $"{action};business={businessId:D};scope={member.Scope}");
                    return db.SaveChangesAsync(ct);
                }, ct);
                throw OrganizationAccessFilter.Forbidden();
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

    private void Audit(MemberAccess member, HttpContext http, string auditEvent, string details) =>
        AuthAudit.Add(db, time, auditEvent, http, member.UserId, member.SessionId, member.OrganizationId, details: details);

    private static async Task<T> Guarded<T>(Func<Task<T>> write)
    {
        try
        {
            return await write();
        }
        catch (Exception ex) when ((ex as PostgresException ?? ex.InnerException as PostgresException) is { SqlState: PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation or PostgresErrorCodes.CheckViolation })
        {
            throw new CloudException(409, AccessErrors.VersionConflict, "Modification refusée par une contrainte : rechargez et réessayez.");
        }
    }

    // ---------------------------------------------------------------- queries and validation

    /// <summary>Display names unique among the business's ACTIVE staff (case-insensitive), so tills never show two identical names.</summary>
    private async Task<bool> NameTakenAsync(Guid businessId, Guid self, string name, CancellationToken ct) =>
        (await db.StaffMembers.Where(s => s.BusinessId == businessId && s.Id != self && s.DeactivatedAt == null).Select(s => s.DisplayName).ToListAsync(ct))
            .Exists(n => string.Equals(n, name, StringComparison.OrdinalIgnoreCase));

    private async Task CheckBranchesAsync(Guid businessId, List<Guid> branchIds, CancellationToken ct)
    {
        var known = await db.Branches.AsNoTracking().Where(b => b.BusinessId == businessId && branchIds.Contains(b.Id)).CountAsync(ct);
        if (known != branchIds.Count)
        {
            throw Invalid("Succursale inconnue pour cette entreprise.");
        }
    }

    private async Task<Dictionary<Guid, List<string>>> AssignmentsAsync(Guid businessId, Guid? staffId, CancellationToken ct) =>
        (await db.StaffBranchAssignments.AsNoTracking().Where(a => a.BusinessId == businessId && (staffId == null || a.StaffId == staffId))
            .OrderBy(a => a.BranchId).Select(a => new { a.StaffId, a.BranchId }).ToListAsync(ct))
        .GroupBy(a => a.StaffId).ToDictionary(g => g.Key, g => g.Select(a => a.BranchId.ToString("D")).ToList());

    private async Task<StaffInfo?> InfoAsync(Guid businessId, Guid staffId, CancellationToken ct)
    {
        var row = await db.StaffMembers.AsNoTracking().SingleOrDefaultAsync(s => s.BusinessId == businessId && s.Id == staffId, ct);
        return row is null ? null : ToInfo(row, await AssignmentsAsync(businessId, staffId, ct));
    }

    private async Task<StaffMember> RowOrNotFoundAsync(Guid businessId, Guid staffId, CancellationToken ct) =>
        await db.StaffMembers.AsNoTracking().SingleOrDefaultAsync(s => s.BusinessId == businessId && s.Id == staffId, ct)
            ?? throw OrganizationAccessFilter.NotFound();

    private static StaffInfo ToInfo(StaffMember s, Dictionary<Guid, List<string>> assignments) =>
        new(s.Id.ToString("D"), s.BusinessId.ToString("D"), s.DisplayName, s.Role, [.. s.Permissions], assignments.GetValueOrDefault(s.Id) ?? [],
            s.PinVerifier is not null, s.PinSetAt, s.Version, s.CreatedAt, s.UpdatedAt, s.DeactivatedAt is null ? "active" : "deactivated", s.DeactivatedAt);

    private static string ValidName(string? value)
    {
        var name = value?.Trim() ?? "";
        return name.Length is >= 1 and <= StaffSnapshots.MaxNameLength && !name.Any(char.IsControl)
            ? name
            : throw Invalid($"Nom invalide (1 à {StaffSnapshots.MaxNameLength} caractères).");
    }

    private static string ValidRole(string? value) =>
        StaffRoles.IsKnown(value) ? value! : throw Invalid($"Rôle invalide (valeurs : {string.Join(", ", StaffRoles.All)}).");

    /// <summary>Known, deduplicated, in catalog order.</summary>
    private static List<string> ValidPermissions(List<string> values) =>
        values.All(StaffPermissions.IsKnown)
            ? [.. StaffPermissions.All.Where(values.Contains)]
            : throw Invalid($"Permission inconnue (valeurs : {string.Join(", ", StaffPermissions.All)}).");

    private static List<Guid> ValidBranchIds(List<string>? values)
    {
        if (values is null || values.Count > 200)
        {
            throw Invalid("branchIds invalide.");
        }

        var ids = new List<Guid>();
        foreach (var v in values)
        {
            if (!Guid.TryParse(v, out var id))
            {
                throw Invalid("branchIds invalide.");
            }

            if (!ids.Contains(id))
            {
                ids.Add(id);
            }
        }

        return ids;
    }

    private static void CheckVersion(int version, int expected)
    {
        if (version != expected)
        {
            throw VersionConflict();
        }
    }

    private static string Changed(params (string Field, bool Changed)[] fields) =>
        string.Join(',', fields.Where(f => f.Changed).Select(f => f.Field)) is { Length: > 0 } list ? list : "none";

    private static CloudException Invalid(string message) => new(400, StaffErrors.InvalidStaff, message);

    private static CloudException NameTaken() => new(409, StructureErrors.NameTaken, "Un membre actif du personnel porte déjà ce nom.");

    private static CloudException Deactivated() => new(409, StaffErrors.StaffDeactivated, "Ce membre du personnel est désactivé : réactivez-le d'abord.");

    private static CloudException VersionConflict() => new(409, AccessErrors.VersionConflict, "Cette ressource a été modifiée entre-temps : rechargez-la.");
}

// ------------------------------------------------------------------------------------------------ gateway pull

/// <summary>
/// What a gateway pulls (doc 20 §3): the active staff assigned to ITS branch (business and branch from the credential, RLS),
/// read under a share lock of the organization row (staff writers hold it exclusively) so it is one committed state.
/// </summary>
public static class StaffSync
{
    public static async Task<StaffPull> PullAsync(CloudDb db, GatewayPrincipal gateway, long? known, SecretKeyRing keys, TimeProvider time, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(gateway);
        ArgumentNullException.ThrowIfNull(keys);
        ArgumentNullException.ThrowIfNull(time);
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM organizations WHERE id = {gateway.OrganizationId} FOR SHARE", ct);
        var business = await db.Businesses.AsNoTracking()
            .Where(b => b.OrganizationId == gateway.OrganizationId && b.Id == gateway.BusinessId)
            .Select(b => new { b.StaffRevision, b.StaffPinKey })
            .SingleAsync(ct);
        if (known == business.StaffRevision)
        {
            return new StaffPull(business.StaffRevision, null);
        }

        var members = await (
            from s in db.StaffMembers.AsNoTracking()
            join a in db.StaffBranchAssignments.AsNoTracking() on s.Id equals a.StaffId
            where s.OrganizationId == gateway.OrganizationId && s.BusinessId == gateway.BusinessId && a.BranchId == gateway.BranchId && s.DeactivatedAt == null
            orderby s.DisplayName, s.Id
            select s).ToListAsync(ct);
        var key = business.StaffPinKey is null
            ? RandomNumberGenerator.GetBytes(StaffPins.KeyBytes) // no PIN issued yet: nothing to verify
            : keys.Unprotect(business.StaffPinKey, StaffService.PinKeyPurpose, gateway.BusinessId);
        return new StaffPull(business.StaffRevision, StaffSnapshots.Create(gateway.BusinessId.ToString("D"), gateway.BranchId.ToString("D"),
            business.StaffRevision, Convert.ToBase64String(key), time.GetUtcNow(),
            [.. members.Select(s => new StaffSnapshotMember(s.Id.ToString("D"), s.DisplayName, s.Role, [.. s.Permissions], s.PinVerifier))]));
    }
}

// ------------------------------------------------------------------------------------------------ routes

public static class StaffApi
{
    public static void Map(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        const string staff = "/businesses/{businessId:guid}/staff";

        organization.MapGet(staff + "/roles", () => StaffService.Roles())
            .RequirePermission(Permissions.StaffRead)
            .WithName("GetStaffRoles").WithSummary("Operational roles, their standard permissions, every permission and the PIN length.")
            .Produces<StaffRolesInfo>();

        organization.MapGet(staff, (Guid businessId, bool? includeDeactivated, HttpContext h, StaffService s, CancellationToken ct) =>
                s.ListAsync(Member(h), businessId, includeDeactivated ?? false, ct))
            .RequirePermission(Permissions.StaffRead)
            .WithName("ListStaff").WithSummary("Branch staff of a business (active only unless includeDeactivated=true). PINs are never returned.")
            .Produces<List<StaffInfo>>();

        organization.MapPost(staff, async (Guid businessId, CreateStaffRequest r, HttpContext h, StaffService s, CancellationToken ct) =>
                Results.Json(await s.CreateAsync(Member(h), businessId, r, h, ct), statusCode: StatusCodes.Status201Created))
            .RequirePermission(Permissions.StaffManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("CreateStaff").WithSummary("Create a staff member (role, branches, permissions: the role's standard set unless given); returns their PIN once.")
            .Produces<StaffWithPin>(StatusCodes.Status201Created).ProducesErrors(400, 409);

        organization.MapGet(staff + "/{staffId:guid}", (Guid businessId, Guid staffId, HttpContext h, StaffService s, CancellationToken ct) =>
                s.GetAsync(Member(h), businessId, staffId, ct))
            .RequirePermission(Permissions.StaffRead)
            .WithName("GetStaff").WithSummary("A staff member.")
            .Produces<StaffInfo>();

        organization.MapPatch(staff + "/{staffId:guid}", (Guid businessId, Guid staffId, UpdateStaffRequest r, HttpContext h, StaffService s, CancellationToken ct) =>
                s.UpdateAsync(Member(h), businessId, staffId, r, h, ct))
            .RequirePermission(Permissions.StaffManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("UpdateStaff").WithSummary("Edit name, role, permissions or branches (expectedVersion required).")
            .Produces<StaffInfo>().ProducesErrors(400, 409);

        organization.MapPost(staff + "/{staffId:guid}/reset-pin", (Guid businessId, Guid staffId, LifecycleRequest r, HttpContext h, StaffService s, CancellationToken ct) =>
                s.ResetPinAsync(Member(h), businessId, staffId, r, h, ct))
            .RequirePermission(Permissions.StaffManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("ResetStaffPin").WithSummary("Issue a new PIN (returned once); the previous PIN stops working at the next gateway synchronization.")
            .Produces<StaffWithPin>().ProducesErrors(409);

        organization.MapPost(staff + "/{staffId:guid}/deactivate", (Guid businessId, Guid staffId, LifecycleRequest r, HttpContext h, StaffService s, CancellationToken ct) =>
                s.DeactivateAsync(Member(h), businessId, staffId, r, h, ct))
            .RequirePermission(Permissions.StaffManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("DeactivateStaff").WithSummary("Revoke a staff member's access to every branch (history kept).")
            .Produces<StaffInfo>().ProducesErrors(409);

        organization.MapPost(staff + "/{staffId:guid}/reactivate", (Guid businessId, Guid staffId, LifecycleRequest r, HttpContext h, StaffService s, CancellationToken ct) =>
                s.ReactivateAsync(Member(h), businessId, staffId, r, h, ct))
            .RequirePermission(Permissions.StaffManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("ReactivateStaff").WithSummary("Reactivate a staff member with a new PIN (returned once).")
            .Produces<StaffWithPin>().ProducesErrors(409);
    }

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
