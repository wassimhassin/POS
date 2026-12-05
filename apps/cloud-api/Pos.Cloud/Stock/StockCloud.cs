using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Stock;

// ------------------------------------------------------------------------------------------------ contracts

public sealed record StockBranchInfo(string Id, string Name, bool BlockOversell, DateTimeOffset? ReportedAt, DateTimeOffset? PulledAt, bool Online, int PendingCommands);

/// <summary>A product's stock at one branch. <c>pending</c>: the net change of dashboard commands not yet applied by the gateway.</summary>
public sealed record StockLevel(string BranchId, bool Tracked, int Quantity, int Threshold, string Unit, int Reserved, string Status, int Pending, DateTimeOffset? UpdatedAt);

public sealed record StockProductInfo(string Id, string Name, string CategoryId, string CategoryName, bool Available, IReadOnlyList<StockLevel> Levels);

public sealed record StockOverview(IReadOnlyList<StockBranchInfo> Branches, IReadOnlyList<StockProductInfo> Products, DateTimeOffset At);

public sealed record StockMovementView(string Id, string BranchId, string BranchName, string ProductId, string ProductName, string Kind, int Delta, int Previous, int Next,
    string Reason, string? Note, string? ByName, string? ApprovedByName, string? Reference, DateTimeOffset At);

/// <summary>
/// A dashboard change for one branch: <c>move</c> (moveKind in / out / adj, quantity, reason, note), <c>count</c> (a counted
/// quantity), <c>settings</c> (tracked, threshold, unit) or <c>policy</c> (blockOversell). Applied by the branch gateway.
/// </summary>
public sealed record StockCommandRequest(string Kind, string? ProductId = null, string? MoveKind = null, int? Quantity = null, string? Reason = null, string? Note = null,
    bool? Tracked = null, int? Threshold = null, string? Unit = null, bool? BlockOversell = null);

public sealed record StockCommandInfo(string Id, string BranchId, string Kind, string Status, string? Error, string? ProductId, DateTimeOffset CreatedAt, DateTimeOffset? ResolvedAt);

public sealed record NotificationInfo(string Id, string Kind, string Title, string Body, string? BusinessId, string? BranchId, string? ProductId, DateTimeOffset CreatedAt, bool Read);

public sealed record NotificationList(IReadOnlyList<NotificationInfo> Items, int Unread);

public sealed record NotificationPreferences(bool StockEmail);

public sealed record MarkNotificationsRead(IReadOnlyList<string>? Ids);

public static class StockEvents
{
    public const string CommandQueued = "stock_command_queued";
    public const string PreferencesChanged = "notification_preferences_changed";
}

/// <summary>
/// Phase 2.4G (doc 28): the cloud side of stock. The branch gateway is the authority: the cloud mirrors its last reported
/// state and its ledger (from <c>stock_changed</c> events, in sequence order), raises alerts when a product's status worsens
/// (in-app notifications; email for out-of-stock to members who opted in), and queues the dashboard's changes as commands
/// the gateway pulls and applies in order (their outcome comes back as events).
/// </summary>
public sealed partial class StockCloud(CloudDb db, IAuthMailer mailer, AuthSettings auth, TimeProvider time, Billing.EntitlementService entitlements, ILogger<StockCloud> logger)
{
    private const int MaxMovements = 500;

    /// <summary>A branch whose gateway has not pulled its commands for this long is shown disconnected (it polls every 30 s).</summary>
    public static readonly TimeSpan OnlineWindow = TimeSpan.FromMinutes(2);
    private static readonly int[] Rank = [0, 1, 2];

    // -------------------------------------------------------------------------------------------- owner

    public async Task<StockOverview> OverviewAsync(MemberAccess member, Guid businessId, Guid? branchId, CancellationToken ct) =>
        await ReadAsync(member, businessId, async () =>
        {
            var branches = await VisibleBranchesAsync(member, businessId, branchId, ct);
            var ids = branches.Select(b => b.Id).ToList();
            var states = await db.BranchStockStates.AsNoTracking().Where(s => ids.Contains(s.BranchId)).ToDictionaryAsync(s => s.BranchId, ct);
            var items = await db.BranchStockItems.AsNoTracking().Where(i => ids.Contains(i.BranchId)).ToListAsync(ct);
            var pending = await db.StockCommands.AsNoTracking().Where(c => ids.Contains(c.BranchId) && c.Status == "pending").ToListAsync(ct);
            var categories = await db.CatalogCategories.AsNoTracking().Where(c => c.BusinessId == businessId).ToDictionaryAsync(c => c.Id, c => c.Name, ct);
            var products = await db.CatalogProducts.AsNoTracking().Where(p => p.BusinessId == businessId && p.ArchivedAt == null)
                .OrderBy(p => p.SortOrder).ThenBy(p => p.Name).ToListAsync(ct);
            return new StockOverview(
                [.. branches.Select(b => new StockBranchInfo(b.Id.ToString("D"), b.Name, states.GetValueOrDefault(b.Id)?.BlockOversell ?? true,
                    states.GetValueOrDefault(b.Id)?.ReportedAt, states.GetValueOrDefault(b.Id)?.PulledAt,
                    states.GetValueOrDefault(b.Id)?.PulledAt is { } pulled && pulled >= time.GetUtcNow() - OnlineWindow, pending.Count(c => c.BranchId == b.Id)))],
                [.. products.Select(p =>
                {
                    var key = p.Id.ToString("D");
                    return new StockProductInfo(key, p.Name, p.CategoryId.ToString("D"), categories.GetValueOrDefault(p.CategoryId) ?? "", p.IsAvailable,
                        [.. branches.Select(b =>
                        {
                            var i = items.FirstOrDefault(x => x.BranchId == b.Id && x.ProductId == key);
                            var pend = pending.Where(c => c.BranchId == b.Id).Sum(c => PendingDelta(c, i?.Quantity ?? 0, key));
                            return i is null
                                ? new StockLevel(b.Id.ToString("D"), false, 0, 5, "pièce", 0, "none", pend, null)
                                : new StockLevel(b.Id.ToString("D"), i.Tracked, i.Quantity, i.Threshold, i.Unit, i.Reserved, i.Tracked ? StockRules.Status(i.Quantity, i.Threshold) : "none",
                                    pend, i.UpdatedAt);
                        })]);
                })],
                time.GetUtcNow());
        }, ct);

    public async Task<List<StockMovementView>> MovementsAsync(MemberAccess member, Guid businessId, Guid? branchId, string? productId, string? kind, int? days, int? limit,
        CancellationToken ct) =>
        await ReadAsync(member, businessId, async () =>
        {
            var branches = await VisibleBranchesAsync(member, businessId, branchId, ct);
            var ids = branches.Select(b => b.Id).ToList();
            var q = db.StockMovements.AsNoTracking().Where(m => ids.Contains(m.BranchId));
            if (!string.IsNullOrEmpty(productId))
            {
                q = q.Where(m => m.ProductId == productId);
            }

            if (kind is not null && StockKinds.All.Contains(kind))
            {
                q = q.Where(m => m.Kind == kind);
            }

            if (days is > 0 and <= 366)
            {
                var from = time.GetUtcNow().AddDays(-days.Value);
                q = q.Where(m => m.At >= from);
            }

            var rows = await q.OrderByDescending(m => m.At).ThenByDescending(m => m.Sequence).Take(Math.Clamp(limit ?? 200, 1, MaxMovements)).ToListAsync(ct);
            var names = await ProductNamesAsync(businessId, ct);
            return rows.Select(m => new StockMovementView(m.Id.ToString("D"), m.BranchId.ToString("D"), branches.First(b => b.Id == m.BranchId).Name, m.ProductId,
                names.GetValueOrDefault(m.ProductId) ?? m.ProductId, m.Kind, m.Delta, m.Previous, m.Next, m.Reason, m.Note, m.ByName, m.ApprovedByName, m.Reference, m.At)).ToList();
        }, ct);

    /// <summary>Queues a change for the branch's gateway (validated here with the gateway's own rules; applied there).</summary>
    public async Task<StockCommandInfo> CommandAsync(MemberAccess member, Guid businessId, Guid branchId, StockCommandRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        ArgumentNullException.ThrowIfNull(request);
        Validate(request);
        if (!member.Scope.CoversBranch(businessId, branchId))
        {
            throw OrganizationAccessFilter.NotFound();
        }

        var email = await db.Users.AsNoTracking().Where(u => u.Id == member.UserId).Select(u => u.Email).SingleOrDefaultAsync(ct) ?? "Propriétaire";
        var by = email.Split('@')[0];
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var branch = await db.Branches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == branchId && b.BusinessId == businessId && b.ArchivedAt == null, ct)
                ?? throw OrganizationAccessFilter.NotFound();
            await entitlements.RequireFeatureAsync(member.OrganizationId, Pos.Sync.Features.Stock, ct); // Phase 2.5
            if (request.ProductId is { } pid && (!Guid.TryParseExact(pid, "D", out var productGuid)
                || !await db.CatalogProducts.AsNoTracking().AnyAsync(p => p.BusinessId == businessId && p.Id == productGuid && p.ArchivedAt == null, ct)))
            {
                throw new CloudException(404, "product_not_found", "Produit introuvable dans la carte de cet établissement.");
            }

            var now = time.GetUtcNow();
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO branch_stock_states (organization_id, business_id, branch_id, block_oversell, command_seq)
                VALUES ({member.OrganizationId}, {businessId}, {branchId}, true, 0) ON CONFLICT (branch_id) DO NOTHING
                """, ct);
            var seq = (await db.Database.SqlQuery<long>($"""
                UPDATE branch_stock_states SET command_seq = command_seq + 1 WHERE branch_id = {branchId} RETURNING command_seq AS "Value"
                """).ToListAsync(ct)).Single();
            var id = Guid.CreateVersion7();
            var command = new StockCommand(id.ToString("D"), seq, request.Kind, request.ProductId, request.MoveKind, request.Quantity, request.Reason,
                string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim(), request.Tracked, request.Threshold, request.Unit, request.BlockOversell, by,
                now.ToString("O", CultureInfo.InvariantCulture));
            var row = new StockCommandRecord
            {
                OrganizationId = member.OrganizationId, BusinessId = businessId, BranchId = branch.Id, Id = id, Seq = seq, Kind = request.Kind,
                Payload = JsonSerializer.Serialize(command, SyncProtocol.Json), CreatedBy = member.UserId, CreatedByName = by, CreatedAt = now,
            };
            db.StockCommands.Add(row);
            AuthAudit.Add(db, time, StockEvents.CommandQueued, http, member.UserId, member.SessionId, member.OrganizationId,
                details: $"branch={branchId:D};kind={request.Kind};product={request.ProductId}");
            await db.SaveChangesAsync(ct);
            return Info(row);
        }, ct);
    }

    public async Task<List<StockCommandInfo>> CommandsAsync(MemberAccess member, Guid businessId, Guid? branchId, CancellationToken ct) =>
        await ReadAsync(member, businessId, async () =>
        {
            var ids = (await VisibleBranchesAsync(member, businessId, branchId, ct)).Select(b => b.Id).ToList();
            var rows = await db.StockCommands.AsNoTracking().Where(c => ids.Contains(c.BranchId)).OrderByDescending(c => c.Seq).Take(100).ToListAsync(ct);
            return rows.Select(Info).ToList();
        }, ct);

    // -------------------------------------------------------------------------------------------- gateway

    /// <summary>The commands of the gateway's branch after its cursor (applied ones included until it moves past them).</summary>
    public async Task<StockCommandPage> PendingAsync(GatewayPrincipal gateway, long after, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(gateway);
        var now = time.GetUtcNow();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO branch_stock_states (organization_id, business_id, branch_id, block_oversell, command_seq, pulled_at)
            VALUES ({gateway.OrganizationId}, {gateway.BusinessId}, {gateway.BranchId}, true, 0, {now})
            ON CONFLICT (branch_id) DO UPDATE SET pulled_at = excluded.pulled_at
            """, ct);
        var rows = await db.StockCommands.AsNoTracking().Where(c => c.BranchId == gateway.BranchId && c.Seq > after).OrderBy(c => c.Seq).Take(100).ToListAsync(ct);
        return new StockCommandPage(rows.Count == 0 ? after : rows[^1].Seq, [.. rows.Select(r => JsonSerializer.Deserialize<StockCommand>(r.Payload, SyncProtocol.Json)!)]);
    }

    internal static string? ValidateEvent(SyncEvent e)
    {
        if (e.Stock is not { } s || e.Order is not null || e.Catalog is not null || e.CashSession is not null || e.Floor is not null || e.PrintStations is not null)
        {
            return "Stock manquant.";
        }

        if (s.Movements is null || s.Items is null || s.Movements.Count > StockRules.MaxMovementsPerEvent || s.Items.Count > 2000)
        {
            return "Mouvements de stock invalides.";
        }

        foreach (var m in s.Movements)
        {
            if (m is null || !SyncProtocol.IsId(m.Id) || m.ProductId is not { Length: > 0 and <= 64 } || !StockKinds.All.Contains(m.Kind) || m.Previous < 0 || m.Next < 0
                || m.Previous + m.Delta != m.Next || m.Reason is not { Length: > 0 and <= 120 } || m.Note is { Length: > 120 } || m.ByName is { Length: > 100 }
                || m.ApprovedByName is { Length: > 100 } || m.Reference is { Length: > 80 } || m.OrderId is { } o && !SyncProtocol.IsId(o)
                || m.CommandId is { } c && !SyncProtocol.IsId(c) || !DateTimeOffset.TryParse(m.At, CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            {
                return "Mouvement de stock invalide.";
            }
        }

        return s.Items.Any(i => i is null || i.ProductId is not { Length: > 0 and <= 64 } || i.Quantity is < 0 or > StockRules.MaxQuantity
                || i.Threshold is < 0 or > StockRules.MaxThreshold || i.Reserved < 0 || !StockRules.Units.Contains(i.Unit))
            || s.CommandId is { } cmd && !SyncProtocol.IsId(cmd) || s.CommandError is { Length: > 300 } || s.InventoryId is { Length: > 40 }
            ? "État de stock invalide."
            : null;
    }

    /// <summary>Applies a gateway's stock event (inside the sync transaction, tenant set): ledger, mirror, command, alerts.</summary>
    internal async Task<string?> ApplyEventAsync(GatewayPrincipal gateway, SyncEvent e, CancellationToken ct)
    {
        var s = e.Stock!;
        var at = DateTimeOffset.Parse(e.OccurredAt, CultureInfo.InvariantCulture);
        foreach (var m in s.Movements)
        {
            var id = Guid.Parse(m.Id);
            if (await db.StockMovements.AnyAsync(x => x.BranchId == gateway.BranchId && x.Id == id, ct))
            {
                continue; // the same movement in a replayed event
            }

            db.StockMovements.Add(new StockMovementRecord
            {
                OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, Id = id, ProductId = m.ProductId, Kind = m.Kind,
                Delta = m.Delta, Previous = m.Previous, Next = m.Next, Reason = m.Reason, Note = m.Note, ByName = m.ByName, ApprovedByName = m.ApprovedByName,
                Reference = m.Reference, OrderId = m.OrderId, CommandId = m.CommandId is null ? null : Guid.Parse(m.CommandId),
                At = DateTimeOffset.Parse(m.At, CultureInfo.InvariantCulture), Sequence = e.Sequence,
            });
        }

        var state = await db.BranchStockStates.SingleOrDefaultAsync(x => x.BranchId == gateway.BranchId, ct);
        if (state is null)
        {
            state = new BranchStockState { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId };
            db.BranchStockStates.Add(state);
        }

        (state.BlockOversell, state.ReportedAt) = (s.BlockOversell, at);
        var alerts = new List<(string ProductId, string Status, int Quantity, int Threshold, string Unit)>();
        foreach (var i in s.Items)
        {
            var row = await db.BranchStockItems.SingleOrDefaultAsync(x => x.BranchId == gateway.BranchId && x.ProductId == i.ProductId, ct);
            var before = row is { Tracked: true } ? StockRules.Status(row.Quantity, row.Threshold) : "ok";
            var dropped = row is { Tracked: true } && i.Quantity < row.Quantity; // alerts follow a quantity going down, not a setting
            if (row is null)
            {
                row = new BranchStockItem { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, ProductId = i.ProductId };
                db.BranchStockItems.Add(row);
            }

            (row.Tracked, row.Quantity, row.Threshold, row.Unit, row.Reserved, row.UpdatedAt, row.LastSequence) =
                (i.Tracked, i.Quantity, i.Threshold, i.Unit, i.Reserved, at, e.Sequence);
            var after = i.Tracked ? StockRules.Status(i.Quantity, i.Threshold) : "ok";
            if (dropped && Level(after) > Level(before))
            {
                alerts.Add((i.ProductId, after, i.Quantity, i.Threshold, i.Unit));
            }
        }

        if (s.CommandId is { } commandId && Guid.TryParseExact(commandId, "D", out var cid))
        {
            await db.StockCommands.Where(c => c.Id == cid && c.BranchId == gateway.BranchId && c.Status == "pending")
                .ExecuteUpdateAsync(u => u.SetProperty(c => c.Status, s.CommandError == null ? "applied" : "refused").SetProperty(c => c.Error, s.CommandError)
                    .SetProperty(c => c.ResolvedAt, at), ct);
        }

        if (alerts.Count > 0)
        {
            await AlertAsync(gateway, alerts, ct);
        }

        return null;
    }

    private async Task AlertAsync(GatewayPrincipal gateway, List<(string ProductId, string Status, int Quantity, int Threshold, string Unit)> alerts, CancellationToken ct)
    {
        var branch = await db.Branches.AsNoTracking().Where(b => b.Id == gateway.BranchId).Select(b => b.Name).SingleAsync(ct);
        var names = await ProductNamesAsync(gateway.BusinessId, ct);
        var now = time.GetUtcNow();
        var critical = new List<NotificationRecord>();
        foreach (var (productId, status, quantity, threshold, unit) in alerts)
        {
            var name = names.GetValueOrDefault(productId) ?? "Produit";
            var n = new NotificationRecord
            {
                OrganizationId = gateway.OrganizationId, Id = Guid.CreateVersion7(), BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, ProductId = productId,
                Kind = status == "out" ? "stock_out" : "stock_low",
                Title = status == "out" ? $"Rupture · {name}" : $"Stock faible · {name}",
                Body = status == "out" ? $"{branch} · plus aucun {unit} en stock." : $"{branch} · {quantity} {Plural(unit, quantity)} restant{(quantity > 1 ? "s" : "")} (alerte à {threshold}).",
                CreatedAt = now,
            };
            db.Notifications.Add(n);
            if (status == "out")
            {
                critical.Add(n);
            }
        }

        if (critical.Count == 0)
        {
            return;
        }

        // Critical alerts by email: members of the organization covering this branch who opted in.
        var members = await db.OrganizationMemberships.AsNoTracking()
            .Where(m => m.OrganizationId == gateway.OrganizationId && m.RevokedAt == null
                && (m.BusinessId == null || m.BusinessId == gateway.BusinessId) && (m.BranchId == null || m.BranchId == gateway.BranchId))
            .Select(m => m.UserId).ToListAsync(ct);
        var opted = await db.NotificationPreferences.AsNoTracking().Where(p => p.OrganizationId == gateway.OrganizationId && p.StockEmail && members.Contains(p.UserId))
            .Select(p => p.UserId).ToListAsync(ct);
        if (opted.Count == 0)
        {
            return;
        }

        var emails = await db.Users.AsNoTracking().Where(u => opted.Contains(u.Id) && u.EmailConfirmed && u.Email != null).Select(u => u.Email!).ToListAsync(ct);
        var body = string.Join("\n", critical.Select(c => $"• {c.Title} — {c.Body}"))
            + $"\n\nOuvrez le tableau de bord pour réapprovisionner : {auth.PublicOrigin}/app/\n\nVous recevez ce message car les alertes de rupture par e-mail sont activées pour votre compte.";
        foreach (var email in emails)
        {
            await mailer.SendAsync(email, critical.Count == 1 ? $"Rupture de stock · {critical[0].Title[10..]}" : $"{critical.Count} ruptures de stock · {branch}", body, ct);
        }

        foreach (var c in critical)
        {
            c.EmailedAt = now;
        }

        LogEmailed(logger, gateway.BranchId, critical.Count, emails.Count);
    }

    // -------------------------------------------------------------------------------------------- notifications

    public async Task<NotificationList> NotificationsAsync(MemberAccess member, CancellationToken ct) =>
        await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var rows = await VisibleNotifications(member).OrderByDescending(n => n.CreatedAt).Take(50).ToListAsync(ct);
            var ids = rows.Select(r => r.Id).ToList();
            var read = await db.NotificationReads.AsNoTracking().Where(r => r.UserId == member.UserId && ids.Contains(r.NotificationId)).Select(r => r.NotificationId).ToListAsync(ct);
            var items = rows.Select(n => new NotificationInfo(n.Id.ToString("D"), n.Kind, n.Title, n.Body, n.BusinessId?.ToString("D"), n.BranchId?.ToString("D"), n.ProductId,
                n.CreatedAt, read.Contains(n.Id))).ToList();
            return new NotificationList(items, items.Count(i => !i.Read));
        }, ct);

    public async Task<NotificationList> MarkReadAsync(MemberAccess member, MarkNotificationsRead request, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var wanted = request.Ids?.Select(x => Guid.TryParseExact(x, "D", out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();
            var ids = await VisibleNotifications(member).Where(n => wanted == null || wanted.Contains(n.Id)).Select(n => n.Id).Take(500).ToListAsync(ct);
            var already = await db.NotificationReads.Where(r => r.UserId == member.UserId && ids.Contains(r.NotificationId)).Select(r => r.NotificationId).ToListAsync(ct);
            var now = time.GetUtcNow();
            db.NotificationReads.AddRange(ids.Except(already).Select(id => new NotificationRead { OrganizationId = member.OrganizationId, NotificationId = id, UserId = member.UserId, ReadAt = now }));
            return await db.SaveChangesAsync(ct);
        }, ct);
        return await NotificationsAsync(member, ct);
    }

    public async Task<NotificationPreferences> PreferencesAsync(MemberAccess member, CancellationToken ct) =>
        await db.InTenantAsync(member.OrganizationId, async () =>
            new NotificationPreferences(await db.NotificationPreferences.AsNoTracking()
                .Where(p => p.OrganizationId == member.OrganizationId && p.UserId == member.UserId).Select(p => p.StockEmail).SingleOrDefaultAsync(ct)), ct);

    public async Task<NotificationPreferences> SavePreferencesAsync(MemberAccess member, NotificationPreferences request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var row = await db.NotificationPreferences.SingleOrDefaultAsync(p => p.OrganizationId == member.OrganizationId && p.UserId == member.UserId, ct);
            if (row is null)
            {
                row = new NotificationPreference { OrganizationId = member.OrganizationId, UserId = member.UserId };
                db.NotificationPreferences.Add(row);
            }

            (row.StockEmail, row.UpdatedAt) = (request.StockEmail, time.GetUtcNow());
            AuthAudit.Add(db, time, StockEvents.PreferencesChanged, http, member.UserId, member.SessionId, member.OrganizationId, details: $"stockEmail={request.StockEmail}");
            await db.SaveChangesAsync(ct);
            return new NotificationPreferences(row.StockEmail);
        }, ct);
    }

    // -------------------------------------------------------------------------------------------- QR ordering (Phase 2.4F)

    /// <summary>On-hand quantity of tracked products at a branch (QR menu and submissions; the gateway re-checks reservations).</summary>
    internal static Task<Dictionary<string, int>> TrackedAsync(CloudDb db, Guid branchId, CancellationToken ct) =>
        db.BranchStockItems.AsNoTracking().Where(i => i.BranchId == branchId && i.Tracked).ToDictionaryAsync(i => i.ProductId, i => i.Quantity, ct);

    // -------------------------------------------------------------------------------------------- helpers

    private IQueryable<NotificationRecord> VisibleNotifications(MemberAccess member) =>
        db.Notifications.AsNoTracking().Where(n => (member.Scope.BusinessId == null || n.BusinessId == member.Scope.BusinessId)
            && (member.Scope.BranchId == null || n.BranchId == member.Scope.BranchId));

    private Task<T> ReadAsync<T>(MemberAccess member, Guid businessId, Func<Task<T>> read, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        if (member.Scope.BusinessId is { } scoped && scoped != businessId)
        {
            throw OrganizationAccessFilter.NotFound();
        }

        return db.InTenantAsync(member.OrganizationId, read, ct);
    }

    private async Task<List<Branch>> VisibleBranchesAsync(MemberAccess member, Guid businessId, Guid? branchId, CancellationToken ct)
    {
        var rows = await db.Branches.AsNoTracking().Where(b => b.BusinessId == businessId && b.ArchivedAt == null && (branchId == null || b.Id == branchId))
            .OrderBy(b => b.Name).ToListAsync(ct);
        var visible = rows.Where(b => member.Scope.CoversBranch(businessId, b.Id)).ToList();
        return branchId is not null && visible.Count == 0 ? throw OrganizationAccessFilter.NotFound() : visible;
    }

    private async Task<Dictionary<string, string>> ProductNamesAsync(Guid businessId, CancellationToken ct) =>
        (await db.CatalogProducts.AsNoTracking().Where(p => p.BusinessId == businessId).Select(p => new { p.Id, p.Name }).ToListAsync(ct))
            .ToDictionary(p => p.Id.ToString("D"), p => p.Name, StringComparer.Ordinal);

    private static int PendingDelta(StockCommandRecord c, int current, string productId)
    {
        var cmd = JsonSerializer.Deserialize<StockCommand>(c.Payload, SyncProtocol.Json)!;
        if (cmd.ProductId != productId || cmd.Quantity is not { } q)
        {
            return 0;
        }

        return cmd.Kind == StockCommandKinds.Count || cmd.MoveKind == StockKinds.Adjust ? q - current : cmd.MoveKind == StockKinds.In ? q : cmd.MoveKind == StockKinds.Out ? -q : 0;
    }

    private static int Level(string status) => status switch { "out" => Rank[2], "low" => Rank[1], _ => Rank[0] };

    private static string Plural(string unit, int n) => n > 1 && !unit.EndsWith('s') ? unit + "s" : unit;

    private static StockCommandInfo Info(StockCommandRecord r) => new(r.Id.ToString("D"), r.BranchId.ToString("D"), r.Kind, r.Status, r.Error,
        JsonSerializer.Deserialize<StockCommand>(r.Payload, SyncProtocol.Json)?.ProductId, r.CreatedAt, r.ResolvedAt);

    private static void Validate(StockCommandRequest r)
    {
        static CloudException Bad(string m) => new(400, "invalid_request", m);
        switch (r.Kind)
        {
            case StockCommandKinds.Move:
                if (r.MoveKind is null || !StockKinds.Manual.Contains(r.MoveKind) || r.Quantity is not { } q || q is < 0 or > StockRules.MaxQuantity
                    || r.MoveKind != StockKinds.Adjust && q == 0)
                {
                    throw Bad("Mouvement invalide (entrée, sortie ou ajustement, quantité).");
                }

                if (r.Reason is null || !StockRules.Reasons[r.MoveKind].Contains(r.Reason) || r.Reason == "Autre" && string.IsNullOrWhiteSpace(r.Note)
                    || r.Note is { Length: > StockRules.MaxNoteLength })
                {
                    throw Bad("Choisissez un motif (« Autre » demande une note de 80 caractères au plus).");
                }

                break;
            case StockCommandKinds.Count when r.Quantity is >= 0 and <= StockRules.MaxQuantity:
                break;
            case StockCommandKinds.Settings when r.Threshold is null or >= 0 and <= StockRules.MaxThreshold && (r.Unit is null || StockRules.Units.Contains(r.Unit)):
                break;
            case StockCommandKinds.Policy when r.BlockOversell is not null:
                return;
            default:
                throw Bad("Commande de stock invalide.");
        }

        if (r.ProductId is null)
        {
            throw Bad("Produit manquant.");
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Critical stock alerts for branch {BranchId}: {Alerts} alert(s) emailed to {Recipients} member(s)")]
    private static partial void LogEmailed(ILogger logger, Guid branchId, int alerts, int recipients);
}

/// <summary>Routes: owner stock and notifications under the organization; the gateway's signed command pull.</summary>
public static class StockApi
{
    public static void MapOwner(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        const string stock = "/businesses/{businessId:guid}/stock";
        organization.MapGet(stock, (Guid businessId, Guid? branchId, HttpContext h, StockCloud s, CancellationToken ct) => s.OverviewAsync(Member(h), businessId, branchId, ct))
            .RequirePermission(Permissions.CatalogRead).WithName("GetStock").WithTags("Stock")
            .WithSummary("Stock of the business's products per branch (as last reported by each gateway), with pending dashboard changes.")
            .Produces<StockOverview>();
        organization.MapGet(stock + "/movements", (Guid businessId, Guid? branchId, string? productId, string? kind, int? days, int? limit, HttpContext h, StockCloud s,
                CancellationToken ct) => s.MovementsAsync(Member(h), businessId, branchId, productId, kind, days, limit, ct))
            .RequirePermission(Permissions.CatalogRead).WithName("ListStockMovements").WithTags("Stock").WithSummary("The stock ledger (immutable), newest first.")
            .Produces<List<StockMovementView>>();
        organization.MapGet(stock + "/commands", (Guid businessId, Guid? branchId, HttpContext h, StockCloud s, CancellationToken ct) =>
                s.CommandsAsync(Member(h), businessId, branchId, ct))
            .RequirePermission(Permissions.CatalogRead).WithName("ListStockCommands").WithTags("Stock").WithSummary("Recent dashboard changes and their outcome.")
            .Produces<List<StockCommandInfo>>();
        organization.MapPost("/businesses/{businessId:guid}/branches/{branchId:guid}/stock/commands",
                (Guid businessId, Guid branchId, StockCommandRequest r, HttpContext h, StockCloud s, CancellationToken ct) => s.CommandAsync(Member(h), businessId, branchId, r, h, ct))
            .RequirePermission(Permissions.CatalogManage).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("QueueStockCommand").WithTags("Stock")
            .WithSummary("Queues a stock change (movement, count, settings, oversell policy) for the branch gateway, which applies it in order.")
            .Produces<StockCommandInfo>().ProducesErrors(400, 404);
        organization.MapGet("/notifications", (HttpContext h, StockCloud s, CancellationToken ct) => s.NotificationsAsync(Member(h), ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("ListNotifications").WithTags("Notifications").WithSummary("The member's in-app notifications (stock alerts).")
            .Produces<NotificationList>();
        organization.MapPost("/notifications/read", (MarkNotificationsRead r, HttpContext h, StockCloud s, CancellationToken ct) => s.MarkReadAsync(Member(h), r, ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("MarkNotificationsRead").WithTags("Notifications").WithSummary("Marks notifications read (all when ids is null).")
            .Produces<NotificationList>();
        organization.MapGet("/notification-preferences", (HttpContext h, StockCloud s, CancellationToken ct) => s.PreferencesAsync(Member(h), ct))
            .RequirePermission(Permissions.OrganizationRead).WithName("GetNotificationPreferences").WithTags("Notifications").Produces<NotificationPreferences>();
        organization.MapPut("/notification-preferences", (NotificationPreferences r, HttpContext h, StockCloud s, CancellationToken ct) => s.SavePreferencesAsync(Member(h), r, h, ct))
            .RequirePermission(Permissions.OrganizationRead).RequireRateLimiting(AuthApi.ManageRateLimit).WithName("SaveNotificationPreferences").WithTags("Notifications")
            .WithSummary("Critical stock alerts by email (opt-in, per member).").Produces<NotificationPreferences>();
    }

    public static void MapGateway(RouteGroupBuilder v1)
    {
        ArgumentNullException.ThrowIfNull(v1);
        v1.MapGet("/sync/stock-commands", (long? after, HttpContext http, StockCloud s, CancellationToken ct) =>
                after is null or < 0 ? Task.FromResult<IResult>(Results.BadRequest(new CloudError("invalid_query", "after >= 0."))) : Page(s, http, after.Value, ct))
            .RequireAuthorization(CloudApi.GatewayPolicy).InTenantOf(http => Gateway(http).OrganizationId)
            .WithName("PullStockCommands").WithTags("Sync").WithSummary("The dashboard's stock commands for the authenticated gateway's branch, after its cursor.")
            .Produces<StockCommandPage>().Produces<CloudError>(StatusCodes.Status403Forbidden);
    }

    private static async Task<IResult> Page(StockCloud s, HttpContext http, long after, CancellationToken ct) => Results.Ok(await s.PendingAsync(Gateway(http), after, ct));

    private static GatewayPrincipal Gateway(HttpContext http) =>
        http.Items[typeof(GatewayPrincipal)] as GatewayPrincipal ?? throw new CloudException(401, "unauthorized", "Passerelle non authentifiée.");

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
