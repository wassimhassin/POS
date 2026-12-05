using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Billing;

public sealed record LimitView(string Key, string Label, int Used, int Max);

public sealed record FeatureView(string Key, string Label, bool Included);

public sealed record AddonView(string Code, string Name, string Description, string Kind, long PriceMinor, int Quantity);

public sealed record InvoiceLineView(string Label, int Quantity, long UnitMinor, long TotalMinor);

public sealed record InvoiceView(string Id, int Number, string Kind, string Status, string Currency, long TotalMinor, DateTimeOffset IssuedAt, DateTimeOffset DueAt,
    DateTimeOffset? PaidAt, DateTimeOffset? PeriodStart, DateTimeOffset? PeriodEnd, string? PaymentMethod, string? PaymentReference, IReadOnlyList<InvoiceLineView> Lines,
    string Instructions);

public sealed record PlanOffer(string Code, string Name, string Description, long MonthlyMinor, long AnnualMinor, int IncludedBusinesses, int IncludedBranches,
    int TerminalsPerBranch, int WaiterPhonesPerBranch, int MaxBusinesses, int MaxBranches, long ExtraBusinessMonthlyMinor, long ExtraBranchMonthlyMinor,
    long ExtraTerminalMonthlyMinor, IReadOnlyList<string> Features, bool Current);

public sealed record RequestView(string Id, string PlanCode, string Interval, int ExtraBusinesses, int ExtraBranches, int ExtraTerminalsPerBranch,
    IReadOnlyList<AddonQuantity> Addons, string? Note, string Status, DateTimeOffset CreatedAt, long EstimateMinor);

public sealed record AddonQuantity(string Code, int Quantity);

public sealed record BillingWarning(string Tone, string Title, string Body);

/// <summary>The dashboard's Abonnement module (doc 30 §6).</summary>
public sealed record SubscriptionView(
    string Status,
    string StatusLabel,
    string PlanCode,
    string PlanName,
    string Interval,
    string Currency,
    long PeriodPriceMinor,
    DateTimeOffset PeriodStart,
    DateTimeOffset PeriodEnd,
    DateTimeOffset ValidUntil,
    int DaysLeft,
    int PaymentGraceDays,
    int OfflineGraceHours,
    string? SuspendedReason,
    BillingWarning? Warning,
    IReadOnlyList<LimitView> Limits,
    IReadOnlyList<FeatureView> Features,
    int ExtraBusinesses,
    int ExtraBranches,
    int ExtraTerminalsPerBranch,
    IReadOnlyList<AddonView> Addons,
    IReadOnlyList<InvoiceView> Invoices,
    IReadOnlyList<PlanOffer> Plans,
    IReadOnlyList<AddonView> AddonOffers,
    RequestView? OpenRequest,
    bool CanManage,
    string PaymentInstructions);

public sealed record SubscriptionChangeRequest(string PlanCode, string Interval, int ExtraBusinesses, int ExtraBranches, int ExtraTerminalsPerBranch,
    IReadOnlyList<AddonQuantity>? Addons = null, string? Note = null);

public sealed class SubscriptionService(CloudDb db, TimeProvider time, EntitlementService entitlements, BillingReminders reminders, IBillingProvider provider, BillingSettings settings)
{
    public async Task<SubscriptionView> ViewAsync(MemberAccess member, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var (sub, plan) = await entitlements.EnsureAsync(member.OrganizationId, ct);
            await reminders.ForOrganizationAsync(member.OrganizationId, ct);
            var now = time.GetUtcNow();
            var e = EntitlementRules.Evaluate(sub, plan, now);
            var org = member.OrganizationId;
            var canManage = member.Has(Permissions.BillingManage);

            var businesses = await db.Businesses.CountAsync(b => b.OrganizationId == org && b.ArchivedAt == null, ct);
            var branches = await db.Branches.CountAsync(b => b.OrganizationId == org && b.ArchivedAt == null, ct);
            var tills = await db.BranchTerminals.Where(t => t.OrganizationId == org && t.Status == "active" && t.Kind == "till")
                .GroupBy(t => t.BranchId).Select(g => g.Count()).ToListAsync(ct);
            var phones = await db.BranchTerminals.Where(t => t.OrganizationId == org && t.Status == "active" && t.Kind == "waiter")
                .GroupBy(t => t.BranchId).Select(g => g.Count()).ToListAsync(ct);
            var limits = new List<LimitView>
            {
                new("businesses", "Entreprises", businesses, e.MaxBusinesses),
                new("branches", "Établissements", branches, e.MaxBranches),
                new("tills", "Caisses par établissement", tills.DefaultIfEmpty(0).Max(), e.TerminalsPerBranch),
                new("phones", "Téléphones serveurs par établissement", phones.DefaultIfEmpty(0).Max(), e.WaiterPhonesPerBranch),
            };

            var addonRows = await db.PlanAddons.AsNoTracking().OrderBy(a => a.SortOrder).ToListAsync(ct);
            var mine = await db.SubscriptionAddons.AsNoTracking().Where(a => a.SubscriptionId == sub.Id && a.Quantity > 0).ToListAsync(ct);
            var addons = mine.Select(m => addonRows.Single(a => a.Id == m.AddonId)).Select(a => View(a, mine.Single(m => m.AddonId == a.Id).Quantity)).ToList();
            var price = Pricing.Period(plan, sub.Interval, sub.ExtraBusinesses, sub.ExtraBranches, sub.ExtraTerminalsPerBranch,
                mine.Select(m => (addonRows.Single(a => a.Id == m.AddonId), m.Quantity))).Sum(l => l.TotalMinor);

            var invoices = new List<InvoiceView>();
            if (canManage)
            {
                var rows = await db.BillingInvoices.AsNoTracking().Where(i => i.SubscriptionId == sub.Id).OrderByDescending(i => i.Number).Take(24).ToListAsync(ct);
                var ids = rows.Select(r => r.Id).ToList();
                var lines = await db.BillingInvoiceLines.AsNoTracking().Where(l => ids.Contains(l.InvoiceId)).OrderBy(l => l.LineNo).ToListAsync(ct);
                var payments = await db.BillingPayments.AsNoTracking().Where(p => ids.Contains(p.InvoiceId)).ToListAsync(ct);
                invoices = [.. rows.Select(r => Invoice(r, lines.Where(l => l.InvoiceId == r.Id), payments.SingleOrDefault(p => p.InvoiceId == r.Id)))];
            }

            var plans = await db.Plans.AsNoTracking().Where(p => p.Public && p.Status == "active" || p.Id == plan.Id).OrderBy(p => p.SortOrder).ToListAsync(ct);
            var open = await db.SubscriptionRequests.AsNoTracking().Where(r => r.OrganizationId == org && r.Status == "open").OrderByDescending(r => r.CreatedAt).FirstOrDefaultAsync(ct);
            return new SubscriptionView(e.State, EntitlementRules.StateLabel(e.State), plan.Code, plan.Name, sub.Interval, plan.Currency, price, sub.PeriodStart, sub.PeriodEnd,
                e.ValidUntil, Math.Max(0, e.DaysLeft(now)), e.PaymentGraceDays, e.OfflineGraceHours, e.SuspendedReason, Warning(e, now, plan), limits,
                [.. Features.All.Select(f => new FeatureView(f, Features.Label(f), e.Has(f)))], sub.ExtraBusinesses, sub.ExtraBranches, sub.ExtraTerminalsPerBranch,
                addons, invoices, [.. plans.Select(p => Offer(p, p.Id == plan.Id))], [.. addonRows.Where(a => a.Status == "active").Select(a => View(a, 0))],
                open is null ? null : await RequestAsync(open, addonRows, ct), canManage, settings.PaymentInstructions);
        }, ct);
    }

    /// <summary>A plan or quantity change asked by the owner; the platform invoices it and applies it at payment.</summary>
    public async Task<RequestView> RequestAsync(MemberAccess member, SubscriptionChangeRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        ArgumentNullException.ThrowIfNull(request);
        if (request.Interval is not ("month" or "year") || request.ExtraBusinesses is < 0 or > 50 || request.ExtraBranches is < 0 or > 200
            || request.ExtraTerminalsPerBranch is < 0 or > 50 || request.Note is { Length: > 500 } || (request.Addons?.Count ?? 0) > 20
            || (request.Addons ?? []).Any(a => a.Quantity is < 0 or > 99))
        {
            throw new CloudException(400, "invalid_request", "Demande invalide.");
        }

        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var (sub, _) = await entitlements.EnsureAsync(member.OrganizationId, ct);
            var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Code == request.PlanCode && p.Status == "active" && (p.Public || p.Id == sub.PlanId), ct)
                ?? throw new CloudException(400, "invalid_request", "Formule inconnue.");
            if (plan.IncludedBusinesses + request.ExtraBusinesses > plan.MaxBusinesses || plan.IncludedBranches + request.ExtraBranches > plan.MaxBranches)
            {
                throw new CloudException(400, "plan_limit", $"La formule {plan.Name} permet au plus {plan.MaxBusinesses} entreprise(s) et {plan.MaxBranches} établissement(s).");
            }

            var addonRows = await db.PlanAddons.AsNoTracking().Where(a => a.Status == "active").ToListAsync(ct);
            var addons = (request.Addons ?? []).Where(a => a.Quantity > 0).ToList();
            if (addons.Any(a => addonRows.All(r => r.Code != a.Code)))
            {
                throw new CloudException(400, "invalid_request", "Option inconnue.");
            }

            var now = time.GetUtcNow();
            foreach (var old in await db.SubscriptionRequests.Where(r => r.OrganizationId == member.OrganizationId && r.Status == "open").ToListAsync(ct))
            {
                old.Status = "cancelled";
                old.HandledAt = now;
                old.HandledBy = "superseded";
            }

            var row = new SubscriptionRequest
            {
                OrganizationId = member.OrganizationId, Id = Guid.CreateVersion7(), RequestedBy = member.UserId, PlanCode = plan.Code, Interval = request.Interval,
                ExtraBusinesses = request.ExtraBusinesses, ExtraBranches = request.ExtraBranches, ExtraTerminalsPerBranch = request.ExtraTerminalsPerBranch,
                Addons = JsonSerializer.Serialize(addons), Note = request.Note?.Trim(), CreatedAt = now,
            };
            db.SubscriptionRequests.Add(row);
            db.SubscriptionEvents.Add(new SubscriptionEvent
            {
                OrganizationId = member.OrganizationId, Id = Guid.CreateVersion7(), SubscriptionId = sub.Id, At = now, Kind = "change_requested", Actor = member.UserId.ToString("D"),
                Details = $"plan={plan.Code};interval={request.Interval};businesses+={request.ExtraBusinesses};branches+={request.ExtraBranches};tills+={request.ExtraTerminalsPerBranch};addons={addons.Count}",
            });
            AuthAudit.Add(db, time, "subscription_change_requested", http, member.UserId, member.SessionId, member.OrganizationId, details: $"plan={plan.Code};interval={request.Interval}");
            await db.SaveChangesAsync(ct);
            return await RequestAsync(row, await db.PlanAddons.AsNoTracking().ToListAsync(ct), ct);
        }, ct);
    }

    public async Task CancelRequestAsync(MemberAccess member, Guid id, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var row = await db.SubscriptionRequests.SingleOrDefaultAsync(r => r.Id == id && r.Status == "open", ct) ?? throw OrganizationAccessFilter.NotFound();
            row.Status = "cancelled";
            row.HandledAt = time.GetUtcNow();
            row.HandledBy = member.UserId.ToString("D");
            AuthAudit.Add(db, time, "subscription_request_cancelled", http, member.UserId, member.SessionId, member.OrganizationId, details: $"request={id:D}");
            await db.SaveChangesAsync(ct);
            return 0;
        }, ct);
    }

    private async Task<RequestView> RequestAsync(SubscriptionRequest r, List<PlanAddon> addonRows, CancellationToken ct)
    {
        var plan = await db.Plans.AsNoTracking().SingleAsync(p => p.Code == r.PlanCode, ct);
        var addons = JsonSerializer.Deserialize<List<AddonQuantity>>(r.Addons, LicenseProtocol.Json) ?? [];
        var chosen = addons.Select(a => (addonRows.Single(x => x.Code == a.Code), a.Quantity)).ToList();
        var estimate = Pricing.Period(plan, r.Interval, r.ExtraBusinesses, r.ExtraBranches, r.ExtraTerminalsPerBranch, chosen).Sum(l => l.TotalMinor)
            + chosen.Where(c => c.Item1.Kind == "one_time").Sum(c => c.Item1.PriceMinor * c.Quantity);
        return new RequestView(r.Id.ToString("D"), r.PlanCode, r.Interval, r.ExtraBusinesses, r.ExtraBranches, r.ExtraTerminalsPerBranch, addons, r.Note, r.Status, r.CreatedAt, estimate);
    }

    private InvoiceView Invoice(BillingInvoice r, IEnumerable<BillingInvoiceLine> lines, BillingPayment? payment) =>
        new(r.Id.ToString("D"), r.Number, r.Kind, r.Status, r.Currency, r.TotalMinor, r.IssuedAt, r.DueAt, r.PaidAt, r.PeriodStart, r.PeriodEnd, payment?.Method, payment?.Reference,
            [.. lines.Select(l => new InvoiceLineView(l.Label, l.Quantity, l.UnitMinor, l.TotalMinor))], r.Status == "issued" ? provider.PaymentInstructions(r) : "");

    private static AddonView View(PlanAddon a, int quantity) => new(a.Code, a.Name, a.Description, a.Kind, a.PriceMinor, quantity);

    private static PlanOffer Offer(Plan p, bool current) => new(p.Code, p.Name, p.Description, p.MonthlyMinor, p.AnnualMinor, p.IncludedBusinesses, p.IncludedBranches,
        p.TerminalsPerBranch, p.WaiterPhonesPerBranch, p.MaxBusinesses, p.MaxBranches, p.ExtraBusinessMonthlyMinor, p.ExtraBranchMonthlyMinor, p.ExtraTerminalMonthlyMinor,
        EntitlementRules.ParseFeatures(p.Features), current);

    /// <summary>The dashboard banner (the POS design's subscription states: renew soon, grace, expired, suspended).</summary>
    public static BillingWarning? Warning(Entitlement e, DateTimeOffset now, Plan plan)
    {
        ArgumentNullException.ThrowIfNull(e);
        var left = (e.PeriodEnd - now).TotalDays;
        return e.State switch
        {
            SubscriptionStates.Suspended => new("err", "Abonnement suspendu", "Les nouvelles commandes sont suspendues sur les caisses" + (e.SuspendedReason is { } r ? $" ({r})" : "")
                + ". Historique, rapports et clôture de caisse restent accessibles. Contactez votre conseiller."),
            SubscriptionStates.Expired or SubscriptionStates.Cancelled => new("err", "Abonnement expiré", $"Expiré le {EntitlementRules.Day(e.ValidUntil)} · prise de commande suspendue sur les caisses, "
                + "historique et rapports accessibles. Renouvelez pour reprendre les ventes."),
            SubscriptionStates.Grace => new("warn", "Paiement attendu", $"Votre abonnement {plan.Name} a pris fin le {EntitlementRules.Day(e.PeriodEnd)}. Les caisses fonctionnent jusqu’au "
                + $"{EntitlementRules.Day(e.ValidUntil)} ; réglez la facture de renouvellement pour éviter l’interruption."),
            _ when left <= e.WarnDays => new("info", e.State == SubscriptionStates.Trial ? $"Essai : encore {Math.Max(1, (int)Math.Ceiling(left))} jour{(left > 1 ? "s" : "")}" : "Renouvellement proche",
                $"{(e.State == SubscriptionStates.Trial ? "Votre période d’essai" : $"Votre abonnement {plan.Name}")} se termine le {EntitlementRules.Day(e.PeriodEnd)}. "
                + "Choisissez votre formule ci-dessous ; votre conseiller confirme le paiement et l’activation."),
            _ => null,
        };
    }
}
