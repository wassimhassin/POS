using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Sales;

// ------------------------------------------------------------------------------------------------ contracts

public sealed record TerminalStatus(string Id, string Name, string Kind, string Status, DateTimeOffset EnrolledAt, DateTimeOffset? LastSeenAt);

/// <summary>
/// A branch as the dashboard shows it. <see cref="Online"/>: its gateway reached the cloud within the last 2 minutes
/// (sync, stock or QR polls); <see cref="LastContactAt"/> is what the figures are "à jour à".
/// </summary>
public sealed record BranchStatus(string Id, string Name, string TimeZone, string Today, bool Archived, bool GatewayActive, DateTimeOffset? GatewayRegisteredAt,
    DateTimeOffset? LastContactAt, DateTimeOffset? LastEventAt, bool Online, DateTimeOffset? HeldSince, int PendingStockCommands, int OpenCashSessions, int Tables,
    bool QrEnabled, IReadOnlyList<TerminalStatus> Terminals, int Version);

public sealed record AlertRow(string Key, string Value);

/// <summary>An operational alert computed from real state: offline branch, cash discrepancy, low or out-of-stock product.</summary>
public sealed record DashboardAlert(string Id, string Type, string Severity, string BranchId, string Icon, string Title, string Meta, DateTimeOffset At, string Description,
    IReadOnlyList<AlertRow> Rows, string? ProductId);

public sealed record BusinessStatus(string BusinessId, string Today, string TimeZone, IReadOnlyList<BranchStatus> Branches, IReadOnlyList<DashboardAlert> Alerts, DateTimeOffset At);

public sealed record AuditEntry(string Id, DateTimeOffset At, string Event, string? Actor, string? Target, string? Details, string? Ip);

public sealed record UsageItem(string Key, string Label, int Value);

/// <summary>
/// Phase 2.4H: what the organization uses today (no billing yet: plans, invoices and payment arrive in Phase 2.5).
/// </summary>
public sealed record SubscriptionInfo(string Status, string? Plan, string Message, IReadOnlyList<UsageItem> Usage, IReadOnlyList<UsageItem> Features);

public sealed record BranchSettingsRequest(int ExpectedVersion, string TimeZone);

public static class DashboardEvents
{
    public const string BranchSettingsChanged = "branch_settings_changed";
}

/// <summary>Phase 2.4H (doc 29): branch connectivity and freshness, operational alerts, audit history, usage, branch settings.</summary>
public sealed class DashboardService(CloudDb db, TimeProvider time)
{
    public static readonly TimeSpan OnlineWindow = TimeSpan.FromMinutes(2);

    public async Task<BusinessStatus> StatusAsync(MemberAccess member, Guid businessId, DateOnly? since, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        if (member.Scope.BusinessId is { } scoped && scoped != businessId)
        {
            throw OrganizationAccessFilter.NotFound();
        }

        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var now = time.GetUtcNow();
            var business = await db.Businesses.AsNoTracking().SingleOrDefaultAsync(b => b.Id == businessId, ct) ?? throw OrganizationAccessFilter.NotFound();
            var branches = (await db.Branches.AsNoTracking().Where(b => b.BusinessId == businessId).OrderBy(b => b.Name).ToListAsync(ct))
                .Where(b => member.Scope.CoversBranch(businessId, b.Id)).ToList();
            var ids = branches.Select(b => b.Id).ToList();
            var gateways = await db.GatewayCredentials.AsNoTracking().Where(g => ids.Contains(g.BranchId) && g.RevokedAt == null).ToListAsync(ct);
            var sync = await db.BranchSyncStates.AsNoTracking().Where(s => ids.Contains(s.BranchId)).ToDictionaryAsync(s => s.BranchId, ct);
            var stock = await db.BranchStockStates.AsNoTracking().Where(s => ids.Contains(s.BranchId)).ToDictionaryAsync(s => s.BranchId, ct);
            var qr = await db.BranchQrSettings.AsNoTracking().Where(s => ids.Contains(s.BranchId)).ToDictionaryAsync(s => s.BranchId, ct);
            var pending = await db.StockCommands.AsNoTracking().Where(c => ids.Contains(c.BranchId) && c.Status == "pending").GroupBy(c => c.BranchId)
                .Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N, ct);
            var open = await db.CashSessions.AsNoTracking().Where(s => ids.Contains(s.BranchId) && s.Status == "open").GroupBy(s => s.BranchId)
                .Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N, ct);
            var floors = await db.BranchFloors.AsNoTracking().Where(f => ids.Contains(f.BranchId)).ToDictionaryAsync(f => f.BranchId, f => f.TableCount, ct);
            var terminals = await db.BranchTerminals.AsNoTracking().Where(t => ids.Contains(t.BranchId)).OrderBy(t => t.EnrolledAt).ToListAsync(ct);
            var statuses = branches.Select(b =>
            {
                var gw = gateways.FirstOrDefault(g => g.BranchId == b.Id);
                var contacts = new[] { gw?.LastSeenAt, sync.GetValueOrDefault(b.Id)?.LastSyncAt, stock.GetValueOrDefault(b.Id)?.PulledAt, qr.GetValueOrDefault(b.Id)?.GatewaySeenAt }
                    .Where(t => t is not null).Select(t => t!.Value).ToList();
                DateTimeOffset? last = contacts.Count > 0 ? contacts.Max() : null;
                var tz = SalesAnalytics.Zone(b.TimeZone);
                return new BranchStatus(b.Id.ToString("D"), b.Name, b.TimeZone, DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, tz).DateTime).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    b.ArchivedAt is not null, gw is not null, gw?.RegisteredAt, last, sync.GetValueOrDefault(b.Id)?.LastEventAt,
                    gw is not null && last is { } l && now - l <= OnlineWindow, sync.GetValueOrDefault(b.Id)?.HeldSince, pending.GetValueOrDefault(b.Id), open.GetValueOrDefault(b.Id),
                    floors.GetValueOrDefault(b.Id), qr.GetValueOrDefault(b.Id)?.Enabled ?? false,
                    [.. terminals.Where(t => t.BranchId == b.Id).Select(t => new TerminalStatus(t.Id.ToString("D"), t.Name, t.Kind, t.Status, t.EnrolledAt, t.LastSeenAt))], b.Version);
            }).ToList();

            // Alerts: offline branches with a gateway, cash discrepancies since `since` (default: 7 days), stock low or out.
            var alerts = new List<DashboardAlert>();
            foreach (var s in statuses.Where(s => s.GatewayActive && !s.Online && !s.Archived))
            {
                var pend = s.PendingStockCommands;
                alerts.Add(new DashboardAlert($"off-{s.Id}", "offline", "crit", s.Id, "wifi_off", "Caisse principale déconnectée",
                    s.LastContactAt is { } lc ? $"Depuis {Local(lc, s.TimeZone):HH:mm}{(pend > 0 ? $" · {pend} changement{(pend > 1 ? "s" : "")} en attente" : "")}" : "Aucun contact récent",
                    s.LastContactAt ?? now,
                    "La caisse principale de cet établissement ne joint plus le cloud. Les caisses continuent d’encaisser normalement ; leurs ventes apparaîtront ici dès son retour en ligne.",
                    [new("Dernier contact", s.LastContactAt is { } x ? Local(x, s.TimeZone).ToString("dd/MM HH:mm", CultureInfo.InvariantCulture) : "—"),
                        new("Changements en attente", pend.ToString(CultureInfo.InvariantCulture))], null));
            }

            var from = since ?? DateOnly.FromDateTime(now.UtcDateTime).AddDays(-7);
            var lo = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
            var gaps = await db.CashSessions.AsNoTracking()
                .Where(c => ids.Contains(c.BranchId) && c.Status == "closed" && c.ClosedAt >= lo && c.CountedMinor != null && c.ExpectedMinor != null && c.CountedMinor != c.ExpectedMinor)
                .OrderByDescending(c => c.ClosedAt).Take(20).ToListAsync(ct);
            foreach (var c in gaps)
            {
                var b = statuses.First(s => s.Id == c.BranchId.ToString("D"));
                var diff = c.CountedMinor!.Value - c.ExpectedMinor!.Value;
                var term = terminals.FirstOrDefault(t => t.Id == c.TerminalId)?.Name ?? "Caisse";
                alerts.Add(new DashboardAlert($"cash-{c.Id:D}", "cash", Math.Abs(diff) >= 10_000 ? "crit" : diff < 0 ? "warn" : "info", b.Id, "point_of_sale",
                    $"Écart de caisse {(diff > 0 ? "+" : "−")}{Money(Math.Abs(diff))} DT", $"Clôture {term} · session n° {c.Number}", c.ClosedAt!.Value,
                    diff < 0 ? "Le montant compté lors de la clôture est inférieur au montant attendu." : "Le montant compté lors de la clôture est supérieur au montant attendu.",
                    [new("Montant attendu", Money(c.ExpectedMinor.Value) + " DT"), new("Montant compté", Money(c.CountedMinor.Value) + " DT"),
                        new("Écart", (diff > 0 ? "+" : "−") + Money(Math.Abs(diff)) + " DT"), new("Clôturé par", c.ClosedByName ?? "—"), new("Motif", c.DiffReason ?? "—")], null));
            }

            var products = await db.CatalogProducts.AsNoTracking().Where(p => p.BusinessId == businessId).ToDictionaryAsync(p => p.Id.ToString("D"), p => p.Name, ct);
            var low = await db.BranchStockItems.AsNoTracking().Where(i => ids.Contains(i.BranchId) && i.Tracked && i.Quantity <= i.Threshold).ToListAsync(ct);
            foreach (var i in low.Where(i => products.ContainsKey(i.ProductId)))
            {
                var name = products[i.ProductId];
                var unit = i.Quantity > 1 && !i.Unit.EndsWith('s') ? i.Unit + "s" : i.Unit;
                alerts.Add(new DashboardAlert($"stk-{i.BranchId:D}-{i.ProductId}", "stock", i.Quantity <= 0 ? "crit" : "warn", i.BranchId.ToString("D"), "inventory_2",
                    i.Quantity <= 0 ? $"{name} — rupture" : $"{name} — stock faible", $"{i.Quantity} {unit} · alerte à {i.Threshold}", i.UpdatedAt,
                    i.Quantity <= 0 ? "Ce produit n’a plus de stock dans cet établissement." : "Ce produit est passé sous son seuil d’alerte.",
                    [new("Stock actuel", $"{i.Quantity} {unit}"), new("Alerte à partir de", i.Threshold.ToString(CultureInfo.InvariantCulture))], i.ProductId));
            }

            var zone = branches.FirstOrDefault()?.TimeZone ?? "Africa/Tunis";
            return new BusinessStatus(businessId.ToString("D"), DateOnly.FromDateTime(Local(now, zone)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), zone, statuses,
                [.. alerts.OrderBy(a => a.Severity == "crit" ? 0 : a.Severity == "warn" ? 1 : 2).ThenByDescending(a => a.At)], now);
        }, ct);
    }

    public async Task<BranchStatus> UpdateBranchAsync(MemberAccess member, Guid branchId, BranchSettingsRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        ArgumentNullException.ThrowIfNull(request);
        if (!SalesAnalytics.ValidZone(request.TimeZone))
        {
            throw new CloudException(400, "invalid_time_zone", "Fuseau horaire inconnu.");
        }

        var businessId = await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var branch = await db.Branches.SingleOrDefaultAsync(b => b.Id == branchId, ct) ?? throw OrganizationAccessFilter.NotFound();
            if (!member.Scope.CoversBranch(branch.BusinessId, branch.Id))
            {
                throw OrganizationAccessFilter.NotFound();
            }

            if (branch.Version != request.ExpectedVersion)
            {
                throw new CloudException(409, "version_conflict", "L’établissement a été modifié entre-temps : rechargez et réessayez.");
            }

            (branch.TimeZone, branch.Version, branch.UpdatedAt) = (request.TimeZone, branch.Version + 1, time.GetUtcNow());
            AuthAudit.Add(db, time, DashboardEvents.BranchSettingsChanged, http, member.UserId, member.SessionId, member.OrganizationId, details: $"branch={branchId:D};tz={request.TimeZone}");
            await db.SaveChangesAsync(ct);
            return branch.BusinessId;
        }, ct);
        return (await StatusAsync(member, businessId, null, ct)).Branches.Single(b => b.Id == branchId.ToString("D"));
    }

    public async Task<List<AuditEntry>> AuditAsync(MemberAccess member, int? limit, DateTimeOffset? before, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var rows = await db.AuthAuditEvents.AsNoTracking().Where(e => e.OrganizationId == member.OrganizationId && (before == null || e.OccurredAt < before))
                .OrderByDescending(e => e.OccurredAt).Take(Math.Clamp(limit ?? 100, 1, 500)).ToListAsync(ct);
            var users = rows.SelectMany(r => new[] { r.UserId, r.TargetUserId }).Where(u => u is not null).Select(u => u!.Value).Distinct().ToList();
            var emails = await db.Users.AsNoTracking().Where(u => users.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Email, ct);
            return rows.Select(r => new AuditEntry(r.Id.ToString("D"), r.OccurredAt, r.Event, r.UserId is { } a ? emails.GetValueOrDefault(a) : null,
                r.TargetUserId is { } t ? emails.GetValueOrDefault(t) : null, r.Details, r.IpAddress)).ToList();
        }, ct);
    }

    public async Task<SubscriptionInfo> SubscriptionAsync(MemberAccess member, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var org = member.OrganizationId;
            var usage = new List<UsageItem>
            {
                new("businesses", "Entreprises", await db.Businesses.CountAsync(b => b.OrganizationId == org && b.ArchivedAt == null, ct)),
                new("branches", "Établissements", await db.Branches.CountAsync(b => b.OrganizationId == org && b.ArchivedAt == null, ct)),
                new("gateways", "Caisses principales actives", await db.GatewayCredentials.CountAsync(g => g.OrganizationId == org && g.RevokedAt == null, ct)),
                new("tills", "Caisses", await db.BranchTerminals.CountAsync(t => t.OrganizationId == org && t.Status == "active" && t.Kind == "till", ct)),
                new("phones", "Téléphones serveurs", await db.BranchTerminals.CountAsync(t => t.OrganizationId == org && t.Status == "active" && t.Kind == "waiter", ct)),
                new("members", "Comptes du tableau de bord", await db.OrganizationMemberships.CountAsync(m => m.OrganizationId == org && m.RevokedAt == null, ct)),
                new("staff", "Équipe de caisse", await db.StaffMembers.CountAsync(s => s.OrganizationId == org && s.DeactivatedAt == null, ct)),
                new("products", "Produits à la carte", await db.CatalogProducts.CountAsync(p => p.OrganizationId == org && p.ArchivedAt == null, ct)),
            };
            var features = new List<UsageItem>
            {
                new("qr", "Commande QR · établissements ouverts", await db.BranchQrSettings.CountAsync(q => q.OrganizationId == org && q.Enabled, ct)),
                new("stock", "Stocks · produits suivis", await db.BranchStockItems.CountAsync(s => s.OrganizationId == org && s.Tracked, ct)),
                new("floor", "Plans de salle publiés", await db.BranchFloors.CountAsync(f => f.OrganizationId == org, ct)),
            };
            return new SubscriptionInfo("unbilled", null,
                "Toutes les fonctionnalités sont incluses pendant la phase de lancement. Formules, factures et paiement en ligne arrivent avec la facturation (phase 2.5).",
                usage, features);
        }, ct);
    }

    private static DateTime Local(DateTimeOffset t, string zone) => TimeZoneInfo.ConvertTime(t, SalesAnalytics.Zone(zone)).DateTime;

    private static string Money(long minor) => (minor / 1000m).ToString("0.000", CultureInfo.GetCultureInfo("fr-FR"));
}

/// <summary>Routes of the dashboard modules (organization-scoped; each one checks its permission and the member's scope).</summary>
public static class DashboardApi
{
    public static void Map(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        const string biz = "/businesses/{businessId:guid}";
        organization.MapGet(biz + "/status", (Guid businessId, string? since, HttpContext h, DashboardService s, CancellationToken ct) => s.StatusAsync(Member(h), businessId, Date(since), ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("GetBusinessStatus").WithTags("Dashboard")
            .WithSummary("Branches with connectivity and freshness, terminals, pending changes, and operational alerts.").Produces<BusinessStatus>();
        organization.MapGet(biz + "/sales/overview", (Guid businessId, Guid? branchId, string from, string to, string prevFrom, string prevTo, HttpContext h, SalesAnalytics s,
                CancellationToken ct) => s.OverviewAsync(Member(h), businessId, branchId, Req(from), Req(to), Req(prevFrom), Req(prevTo), ct))
            .AddEndpointFilter(RangeFilter).RequirePermission(Permissions.SalesRead).WithName("GetSalesOverview").WithTags("Sales")
            .WithSummary("Revenue, orders, average ticket, series, services, products, payments and branches of a period and its comparison period (branch-local dates).")
            .Produces<SalesOverview>().ProducesErrors(400);
        organization.MapGet(biz + "/sales/orders", (Guid businessId, Guid? branchId, string from, string to, string? prevFrom, string? prevTo, string? status, string? method,
                string? @operator, string? terminal, string? q, string? sort, int? dir, int? page, int? size, HttpContext h, SalesAnalytics s, CancellationToken ct) =>
                s.OrdersAsync(Member(h), businessId, branchId, Req(from), Req(to), Date(prevFrom), Date(prevTo), List(status), List(method), List(@operator), List(terminal), q, sort,
                    dir is > 0 ? 1 : -1, page ?? 1, size ?? 25, ct))
            .AddEndpointFilter(RangeFilter).RequirePermission(Permissions.SalesRead).WithName("ListSalesOrders").WithTags("Sales")
            .WithSummary("Orders of a period with filters (status, payment method, employee, till), facets, summary and comparison.").Produces<OrderPage>().ProducesErrors(400);
        organization.MapGet(biz + "/sales/orders/{orderId:guid}", (Guid businessId, Guid orderId, HttpContext h, SalesAnalytics s, CancellationToken ct) =>
                s.OrderAsync(Member(h), businessId, orderId, ct))
            .RequirePermission(Permissions.SalesRead).WithName("GetSalesOrder").WithTags("Sales")
            .WithSummary("An order with its lines, payments, refunds, discount, cancellation and history.").Produces<OrderDetail>().ProducesErrors(404);
        organization.MapGet(biz + "/cash-sessions", (Guid businessId, Guid? branchId, string from, string to, HttpContext h, SalesAnalytics s, CancellationToken ct) =>
                s.CashSessionsAsync(Member(h), businessId, branchId, Req(from), Req(to), ct))
            .AddEndpointFilter(RangeFilter).RequirePermission(Permissions.SalesRead).WithName("ListCashSessions").WithTags("Sales")
            .WithSummary("Cash sessions opened in the period (float, movements, expected, counted, difference).").Produces<List<CashSessionView>>().ProducesErrors(400);
        organization.MapGet(biz + "/reports/{kind}", async (Guid businessId, string kind, Guid? branchId, string from, string to, HttpContext h, SalesAnalytics s, CancellationToken ct) =>
            {
                if (!SalesAnalytics.ReportKinds.Contains(kind, StringComparer.Ordinal))
                {
                    return Results.NotFound(new CloudError("not_found", "Rapport inconnu."));
                }

                var (name, content) = await s.CsvAsync(Member(h), businessId, branchId, kind, Req(from), Req(to), ct);
                return Results.File(content, "text/csv; charset=utf-8", name);
            })
            .AddEndpointFilter(RangeFilter).RequirePermission(Permissions.SalesExport).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("DownloadReport").WithTags("Sales")
            .WithSummary("A report as CSV: orders, products, payments, discounts, cancellations, refunds or cash-sessions.").Produces<string>(200, "text/csv").ProducesErrors(400, 404);
        organization.MapPut("/branches/{branchId:guid}/settings", (Guid branchId, BranchSettingsRequest r, HttpContext h, DashboardService s, CancellationToken ct) =>
                s.UpdateBranchAsync(Member(h), branchId, r, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("UpdateBranchSettings").WithTags("Dashboard")
            .WithSummary("Branch settings (time zone of its reporting days).").Produces<BranchStatus>().ProducesErrors(400, 404, 409);
        organization.MapGet("/audit", (int? limit, DateTimeOffset? before, HttpContext h, DashboardService s, CancellationToken ct) => s.AuditAsync(Member(h), limit, before, ct))
            .RequirePermission(Permissions.AuditRead).WithName("ListAuditEvents").WithTags("Dashboard")
            .WithSummary("The organization's security history, newest first.").Produces<List<AuditEntry>>();
        organization.MapGet("/subscription", (HttpContext h, DashboardService s, CancellationToken ct) => s.SubscriptionAsync(Member(h), ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("GetSubscription").WithTags("Dashboard")
            .WithSummary("Subscription status and what the organization uses (billing arrives in Phase 2.5).").Produces<SubscriptionInfo>();
    }

    /// <summary>Validates from/to (and prevFrom/prevTo when given): ISO dates, from ≤ to, at most a year.</summary>
    private static async ValueTask<object?> RangeFilter(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var q = context.HttpContext.Request.Query;
        foreach (var (a, b) in new[] { ("from", "to"), ("prevFrom", "prevTo") })
        {
            var hasA = q.ContainsKey(a);
            if (!hasA && a == "prevFrom")
            {
                continue;
            }

            if (Date(q[a]) is not { } f || Date(q[b]) is not { } t || t < f || t.DayNumber - f.DayNumber + 1 > SalesAnalytics.MaxDays)
            {
                return Results.BadRequest(new CloudError("invalid_range", $"Période invalide ({a}/{b} : AAAA-MM-JJ, au plus {SalesAnalytics.MaxDays} jours)."));
            }
        }

        return await next(context);
    }

    private static DateOnly? Date(string? value) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    private static DateOnly Req(string value) => Date(value) ?? throw new CloudException(400, "invalid_range", "Date invalide.");

    private static string[] List(string? value) => string.IsNullOrWhiteSpace(value) ? [] : value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
