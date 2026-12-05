using Microsoft.EntityFrameworkCore;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Billing;

public sealed record TerminalRevoked(string BranchId, string TerminalId, DateTimeOffset RevokedAt, bool PendingOnGateway);

/// <summary>A till or waiter phone revoked from the dashboard: effective in the cloud now, on the branch at its next license.</summary>
public sealed class TerminalRevocations(CloudDb db, TimeProvider time)
{
    public async Task<TerminalRevoked> RevokeAsync(MemberAccess member, Guid branchId, string terminalId, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        if (string.IsNullOrWhiteSpace(terminalId) || terminalId.Length > 64)
        {
            throw new CloudException(400, "invalid_request", "Appareil invalide.");
        }

        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var branch = await db.Branches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == branchId, ct) ?? throw OrganizationAccessFilter.NotFound();
            if (!member.Scope.CoversBranch(branch.BusinessId, branch.Id))
            {
                throw OrganizationAccessFilter.NotFound();
            }

            var id = Guid.TryParse(terminalId, out var g) ? g : throw OrganizationAccessFilter.NotFound();
            terminalId = id.ToString("D");
            var terminal = await db.BranchTerminals.SingleOrDefaultAsync(t => t.BranchId == branchId && t.Id == id, ct) ?? throw OrganizationAccessFilter.NotFound();
            var now = time.GetUtcNow();
            if (!await db.TerminalRevocations.AnyAsync(r => r.BranchId == branchId && r.TerminalId == terminalId, ct))
            {
                var by = await db.Users.AsNoTracking().Where(u => u.Id == member.UserId).Select(u => u.Email).SingleOrDefaultAsync(ct) ?? member.UserId.ToString("D");
                db.TerminalRevocations.Add(new TerminalRevocation
                {
                    OrganizationId = member.OrganizationId, BusinessId = branch.BusinessId, BranchId = branchId, TerminalId = terminalId, RevokedAt = now, RevokedBy = by,
                });
                terminal.Status = "revoked";
                terminal.RevokedAt ??= now;
                AuthAudit.Add(db, time, "terminal_revoked", http, member.UserId, member.SessionId, member.OrganizationId, details: $"branch={branchId:D};terminal={terminalId};kind={terminal.Kind}");
                await db.SaveChangesAsync(ct);
            }

            return new TerminalRevoked(branchId.ToString("D"), terminalId, now, true);
        }, ct);
    }
}

public static class BillingApi
{
    public static void Map(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        organization.MapGet("/subscription", (HttpContext h, SubscriptionService s, CancellationToken ct) => s.ViewAsync(Member(h), ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("GetSubscription").WithTags("Billing")
            .WithSummary("The subscription: state, plan, period, limits and usage, features, add-ons, plans offered; invoices for owners.").Produces<SubscriptionView>();
        organization.MapPost("/subscription/requests", (SubscriptionChangeRequest r, HttpContext h, SubscriptionService s, CancellationToken ct) => s.RequestAsync(Member(h), r, h, ct))
            .RequirePermission(Permissions.BillingManage).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("RequestSubscriptionChange").WithTags("Billing")
            .WithSummary("Asks for a plan, billing interval, quantity or add-on change; applied by the platform once paid (manual billing).").Produces<RequestView>().ProducesErrors(400);
        organization.MapDelete("/subscription/requests/{requestId:guid}", async (Guid requestId, HttpContext h, SubscriptionService s, CancellationToken ct) =>
            {
                await s.CancelRequestAsync(Member(h), requestId, h, ct);
                return Results.NoContent();
            })
            .RequirePermission(Permissions.BillingManage).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("CancelSubscriptionRequest").WithTags("Billing")
            .WithSummary("Withdraws an open change request.").Produces(204).ProducesErrors(404);
        organization.MapPost("/branches/{branchId:guid}/terminals/{terminalId}/revoke", (Guid branchId, string terminalId, HttpContext h, TerminalRevocations s, CancellationToken ct) =>
                s.RevokeAsync(Member(h), branchId, terminalId, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("RevokeTerminal").WithTags("Billing")
            .WithSummary("Revokes a till or waiter phone; the branch applies it with its next license (signed).").Produces<TerminalRevoked>().ProducesErrors(404);
    }

    public static void MapGateway(RouteGroupBuilder v1)
    {
        ArgumentNullException.ThrowIfNull(v1);
        v1.MapGet("/sync/license", (HttpContext http, LicenseIssuer s, CancellationToken ct) => s.PullAsync(Gateway(http), ct))
            .RequireAuthorization(CloudApi.GatewayPolicy).InTenantOf(http => Gateway(http).OrganizationId)
            .WithName("PullLicense").WithTags("Sync").WithSummary("The authenticated gateway's signed license (entitlements, limits, validity, revoked devices) and the trusted keys.")
            .Produces<LicensePull>().Produces<CloudError>(StatusCodes.Status403Forbidden);
    }

    private static GatewayPrincipal Gateway(HttpContext http) =>
        http.Items[typeof(GatewayPrincipal)] as GatewayPrincipal ?? throw new CloudException(401, "unauthorized", "Passerelle non authentifiée.");

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
