using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Billing;

/// <summary>
/// Platform administration of customers, plans, subscriptions, invoices, manual payments and devices (doc 30 §7). Used by
/// the platform CLI with the dedicated platform role (doc 16): never exposed over HTTP. Every change writes a subscription
/// event and an audit row naming the operator.
/// </summary>
public sealed class BillingAdmin(CloudDb db, TimeProvider time, IBillingProvider provider, BillingReminders reminders, EntitlementService entitlements)
{
    public sealed record PlanInput(string Code, string? Name, string? Description, long? MonthlyMinor, long? AnnualMinor, int? IncludedBusinesses, int? IncludedBranches,
        int? TerminalsPerBranch, int? WaiterPhonesPerBranch, int? MaxBusinesses, int? MaxBranches, long? ExtraBusinessMonthlyMinor, long? ExtraBranchMonthlyMinor,
        long? ExtraTerminalMonthlyMinor, IReadOnlyList<string>? Features, int? TrialDays, int? PaymentGraceDays, int? OfflineGraceHours, int? WarnDays, bool? Public, bool Retire);

    public sealed record SubscriptionInput(string? PlanCode, string? Interval, int? ExtraBusinesses, int? ExtraBranches, int? ExtraTerminalsPerBranch, int? TerminalsPerBranch,
        int? WaiterPhonesPerBranch, int? PaymentGraceDays, int? OfflineGraceHours, IReadOnlyList<string>? Features, bool ResetFeatures, DateTimeOffset? PeriodEnd);

    public sealed record CustomerRow(Guid OrganizationId, string Name, string Plan, string State, DateTimeOffset PeriodEnd, DateTimeOffset ValidUntil, int Branches, int OpenRequests, int IssuedInvoices);

    private DateTimeOffset Now => time.GetUtcNow();

    // ------------------------------------------------------------------------------------------------ plans

    public Task<List<Plan>> PlansAsync(CancellationToken ct) => db.Plans.AsNoTracking().OrderBy(p => p.SortOrder).ThenBy(p => p.Code).ToListAsync(ct);

    public Task<List<PlanAddon>> AddonsAsync(CancellationToken ct) => db.PlanAddons.AsNoTracking().OrderBy(p => p.SortOrder).ThenBy(p => p.Code).ToListAsync(ct);

    public async Task<Plan> SetPlanAsync(PlanInput i, string operatorName, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(i);
        if (!System.Text.RegularExpressions.Regex.IsMatch(i.Code, "^[a-z][a-z0-9_-]{1,31}$"))
        {
            throw new CloudException(400, "invalid_request", "Code de formule : 2 à 32 caractères a-z, 0-9, _ ou -.");
        }

        if (i.Features is { } f && f.Any(x => !Features.IsKnown(x)))
        {
            throw new CloudException(400, "invalid_request", $"Fonctionnalités connues : {string.Join(", ", Features.All)}.");
        }

        var p = await db.Plans.SingleOrDefaultAsync(x => x.Code == i.Code, ct);
        var created = p is null;
        p ??= new Plan { Id = Guid.CreateVersion7(), Code = i.Code, Name = i.Code, Version = 0, CreatedAt = Now, IncludedBusinesses = 1, IncludedBranches = 1, TerminalsPerBranch = 1,
            MaxBusinesses = 1, MaxBranches = 1, OfflineGraceHours = 168, WarnDays = 14, PaymentGraceDays = 7, SortOrder = 100 };
        p.Name = i.Name ?? p.Name;
        p.Description = i.Description ?? p.Description;
        p.MonthlyMinor = i.MonthlyMinor ?? p.MonthlyMinor;
        p.AnnualMinor = i.AnnualMinor ?? p.AnnualMinor;
        p.IncludedBusinesses = i.IncludedBusinesses ?? p.IncludedBusinesses;
        p.IncludedBranches = i.IncludedBranches ?? p.IncludedBranches;
        p.TerminalsPerBranch = i.TerminalsPerBranch ?? p.TerminalsPerBranch;
        p.WaiterPhonesPerBranch = i.WaiterPhonesPerBranch ?? p.WaiterPhonesPerBranch;
        p.MaxBusinesses = i.MaxBusinesses ?? Math.Max(p.MaxBusinesses, p.IncludedBusinesses);
        p.MaxBranches = i.MaxBranches ?? Math.Max(p.MaxBranches, p.IncludedBranches);
        p.ExtraBusinessMonthlyMinor = i.ExtraBusinessMonthlyMinor ?? p.ExtraBusinessMonthlyMinor;
        p.ExtraBranchMonthlyMinor = i.ExtraBranchMonthlyMinor ?? p.ExtraBranchMonthlyMinor;
        p.ExtraTerminalMonthlyMinor = i.ExtraTerminalMonthlyMinor ?? p.ExtraTerminalMonthlyMinor;
        p.Features = i.Features is { } feats ? JsonSerializer.Serialize(feats.Distinct(StringComparer.Ordinal)) : p.Features;
        p.TrialDays = i.TrialDays ?? p.TrialDays;
        p.PaymentGraceDays = i.PaymentGraceDays ?? p.PaymentGraceDays;
        p.OfflineGraceHours = i.OfflineGraceHours ?? p.OfflineGraceHours;
        p.WarnDays = i.WarnDays ?? p.WarnDays;
        p.Public = i.Public ?? p.Public;
        p.Status = i.Retire ? "retired" : "active";
        p.Version++;
        p.UpdatedAt = created ? null : Now;
        if (created)
        {
            db.Plans.Add(p);
        }

        AuthAudit.Add(db, time, "plan_saved", null, null, details: $"operator={operatorName};plan={p.Code};version={p.Version};status={p.Status}");
        await db.SaveChangesAsync(ct);
        return p;
    }

    public async Task<PlanAddon> SetAddonAsync(string code, string? name, string? description, string? kind, long? priceMinor, bool retire, string operatorName, CancellationToken ct)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[a-z][a-z0-9_-]{1,31}$") || kind is not (null or "one_time" or "monthly"))
        {
            throw new CloudException(400, "invalid_request", "Option : code a-z0-9_- et type one_time ou monthly.");
        }

        var a = await db.PlanAddons.SingleOrDefaultAsync(x => x.Code == code, ct);
        if (a is null)
        {
            a = new PlanAddon { Id = Guid.CreateVersion7(), Code = code, Name = code, CreatedAt = Now, SortOrder = 100 };
            db.PlanAddons.Add(a);
        }

        a.Name = name ?? a.Name;
        a.Description = description ?? a.Description;
        a.Kind = kind ?? a.Kind;
        a.PriceMinor = priceMinor ?? a.PriceMinor;
        a.Status = retire ? "retired" : "active";
        a.Version++;
        AuthAudit.Add(db, time, "addon_saved", null, null, details: $"operator={operatorName};addon={a.Code};version={a.Version}");
        await db.SaveChangesAsync(ct);
        return a;
    }

    // ------------------------------------------------------------------------------------------------ customers

    public async Task<List<CustomerRow>> CustomersAsync(string operatorName, CancellationToken ct)
    {
        var orgs = await db.Organizations.AsNoTracking().OrderBy(o => o.Name).ToListAsync(ct);
        var rows = new List<CustomerRow>();
        foreach (var o in orgs)
        {
            var row = await db.InTenantAsync(o.Id, async () =>
            {
                var (sub, plan) = await entitlements.EnsureAsync(o.Id, ct);
                var e = EntitlementRules.Evaluate(sub, plan, Now);
                return new CustomerRow(o.Id, o.Name, plan.Code, e.State, sub.PeriodEnd, e.ValidUntil,
                    await db.Branches.CountAsync(b => b.OrganizationId == o.Id && b.ArchivedAt == null, ct),
                    await db.SubscriptionRequests.CountAsync(r => r.OrganizationId == o.Id && r.Status == "open", ct),
                    await db.BillingInvoices.CountAsync(i => i.OrganizationId == o.Id && i.Status == "issued", ct));
            }, ct);
            rows.Add(row);
        }

        AuthAudit.Add(db, time, "customers_listed", null, null, details: $"operator={operatorName};count={rows.Count}");
        await db.SaveChangesAsync(ct);
        return rows;
    }

    public Task<string> DescribeAsync(Guid org, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        var e = EntitlementRules.Evaluate(sub, plan, Now);
        var lines = new List<string>
        {
            $"subscription={sub.Id:D}", $"plan={plan.Code}", $"interval={sub.Interval}", $"state={e.State}", $"period_start={sub.PeriodStart:O}", $"period_end={sub.PeriodEnd:O}",
            $"valid_until={e.ValidUntil:O}", $"max_businesses={e.MaxBusinesses}", $"max_branches={e.MaxBranches}", $"tills_per_branch={e.TerminalsPerBranch}",
            $"phones_per_branch={e.WaiterPhonesPerBranch}", $"features={string.Join(",", e.Features)}", $"offline_grace_hours={e.OfflineGraceHours}",
        };
        foreach (var i in await db.BillingInvoices.AsNoTracking().Where(x => x.SubscriptionId == sub.Id).OrderBy(x => x.Number).ToListAsync(ct))
        {
            lines.Add($"invoice={i.Number} kind={i.Kind} status={i.Status} total_minor={i.TotalMinor} issued={i.IssuedAt:O}");
        }

        foreach (var r in await db.SubscriptionRequests.AsNoTracking().Where(x => x.OrganizationId == org && x.Status == "open").ToListAsync(ct))
        {
            lines.Add($"request={r.Id:D} plan={r.PlanCode} interval={r.Interval} businesses+={r.ExtraBusinesses} branches+={r.ExtraBranches} tills+={r.ExtraTerminalsPerBranch} addons={r.Addons}");
        }

        return string.Join('\n', lines);
    }, ct);

    // ------------------------------------------------------------------------------------------------ subscriptions

    public Task<Entitlement> SetSubscriptionAsync(Guid org, SubscriptionInput i, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        ArgumentNullException.ThrowIfNull(i);
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        var changes = new List<string>();
        if (i.PlanCode is { } code && code != plan.Code)
        {
            plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Code == code && p.Status == "active", ct)
                ?? throw new CloudException(400, "invalid_request", "Formule inconnue ou retirée.");
            sub.PlanId = plan.Id;
            changes.Add($"plan={code}");
        }

        if (i.Interval is { } interval)
        {
            sub.Interval = interval is "month" or "year" ? interval : throw new CloudException(400, "invalid_request", "Périodicité : month ou year.");
            changes.Add($"interval={interval}");
        }

        void Set(int? v, Action<int> set, string name)
        {
            if (v is { } x)
            {
                if (x < 0)
                {
                    throw new CloudException(400, "invalid_request", $"{name} : valeur positive attendue.");
                }

                set(x);
                changes.Add($"{name}={x}");
            }
        }

        Set(i.ExtraBusinesses, x => sub.ExtraBusinesses = x, "extra_businesses");
        Set(i.ExtraBranches, x => sub.ExtraBranches = x, "extra_branches");
        Set(i.ExtraTerminalsPerBranch, x => sub.ExtraTerminalsPerBranch = x, "extra_tills");
        Set(i.TerminalsPerBranch, x => sub.TerminalsPerBranchOverride = x, "tills_per_branch");
        Set(i.WaiterPhonesPerBranch, x => sub.WaiterPhonesPerBranchOverride = x, "phones_per_branch");
        Set(i.PaymentGraceDays, x => sub.PaymentGraceDaysOverride = x, "grace_days");
        Set(i.OfflineGraceHours, x => sub.OfflineGraceHoursOverride = Math.Max(1, x), "offline_grace_hours");
        if (i.ResetFeatures)
        {
            sub.FeaturesOverride = null;
            changes.Add("features=plan");
        }
        else if (i.Features is { } f)
        {
            if (f.Any(x => !Features.IsKnown(x)))
            {
                throw new CloudException(400, "invalid_request", $"Fonctionnalités connues : {string.Join(", ", Features.All)}.");
            }

            sub.FeaturesOverride = JsonSerializer.Serialize(f.Distinct(StringComparer.Ordinal));
            changes.Add($"features={string.Join(",", f)}");
        }

        if (i.PeriodEnd is { } end)
        {
            if (end <= sub.PeriodStart)
            {
                sub.PeriodStart = sub.Interval == "year" ? end.AddYears(-1) : end.AddMonths(-1); // a correction into the past moves the whole period
            }

            sub.PeriodEnd = end;
            sub.RemindersSent = "[]";
            changes.Add($"period_end={end:O}");
        }

        if (plan.IncludedBusinesses + sub.ExtraBusinesses > plan.MaxBusinesses || plan.IncludedBranches + sub.ExtraBranches > plan.MaxBranches)
        {
            throw new CloudException(400, "plan_limit", $"La formule {plan.Name} permet au plus {plan.MaxBusinesses} entreprise(s) et {plan.MaxBranches} établissement(s).");
        }

        Touch(sub, "subscription_changed", operatorName, string.Join(";", changes));
        await db.SaveChangesAsync(ct);
        return EntitlementRules.Evaluate(sub, plan, Now);
    }, ct);

    public Task<Entitlement> SuspendAsync(Guid org, string reason, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        if (string.IsNullOrWhiteSpace(reason) || reason.Length > 200)
        {
            throw new CloudException(400, "invalid_request", "Motif de suspension requis (200 caractères au plus).");
        }

        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        if (sub.Status != SubscriptionStates.Suspended)
        {
            sub.Status = SubscriptionStates.Suspended;
            sub.SuspendedAt = Now;
            sub.SuspendedReason = reason.Trim();
            Touch(sub, "subscription_suspended", operatorName, $"reason={reason.Trim()}");
            await db.SaveChangesAsync(ct);
        }

        return EntitlementRules.Evaluate(sub, plan, Now);
    }, ct);

    public Task<Entitlement> ResumeAsync(Guid org, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        if (sub.Status == SubscriptionStates.Suspended)
        {
            var paid = await db.BillingInvoices.AnyAsync(i => i.SubscriptionId == sub.Id && i.Kind == "period" && i.Status == "paid", ct);
            sub.Status = paid ? SubscriptionStates.Active : SubscriptionStates.Trial;
            sub.SuspendedAt = null;
            sub.SuspendedReason = null;
            Touch(sub, "subscription_resumed", operatorName, $"status={sub.Status}");
            await db.SaveChangesAsync(ct);
        }

        return EntitlementRules.Evaluate(sub, plan, Now);
    }, ct);

    /// <summary>No renewal: the subscription runs to the end of its period, then sales stop (no payment grace). Data stays readable.</summary>
    public Task<Entitlement> CancelAsync(Guid org, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        if (sub.Status != SubscriptionStates.Cancelled)
        {
            sub.Status = SubscriptionStates.Cancelled;
            sub.CancelledAt = Now;
            Touch(sub, "subscription_cancelled", operatorName, $"until={sub.PeriodEnd:O}");
            await db.SaveChangesAsync(ct);
        }

        return EntitlementRules.Evaluate(sub, plan, Now);
    }, ct);

    /// <summary>Applies an owner's change request to the subscription settings and issues the matching invoice(s).</summary>
    public Task<List<BillingInvoice>> ApplyRequestAsync(Guid org, Guid requestId, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var r = await db.SubscriptionRequests.SingleOrDefaultAsync(x => x.Id == requestId && x.Status == "open", ct)
            ?? throw new CloudException(404, "not_found", "Demande introuvable ou déjà traitée.");
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        var target = await db.Plans.AsNoTracking().SingleAsync(p => p.Code == r.PlanCode, ct);
        sub.PlanId = target.Id;
        sub.Interval = r.Interval;
        sub.ExtraBusinesses = r.ExtraBusinesses;
        sub.ExtraBranches = r.ExtraBranches;
        sub.ExtraTerminalsPerBranch = r.ExtraTerminalsPerBranch;
        r.Status = "handled";
        r.HandledAt = Now;
        r.HandledBy = operatorName;
        Touch(sub, "request_applied", operatorName, $"request={r.Id:D};plan={r.PlanCode};interval={r.Interval}");
        await db.SaveChangesAsync(ct);

        var invoices = new List<BillingInvoice> { await IssueAsync(sub, target, "period", [], operatorName, ct) };
        var addons = JsonSerializer.Deserialize<List<AddonQuantity>>(r.Addons, LicenseProtocol.Json) ?? [];
        if (addons.Count > 0)
        {
            invoices.Add(await IssueAsync(sub, target, "addons", addons, operatorName, ct));
        }

        return invoices;
    }, ct);

    // ------------------------------------------------------------------------------------------------ invoices & payments

    public Task<BillingInvoice> InvoiceAsync(Guid org, string kind, IReadOnlyList<AddonQuantity> addons, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        if (kind is not ("period" or "addons"))
        {
            throw new CloudException(400, "invalid_request", "Type de facture : period ou addons.");
        }

        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        return await IssueAsync(sub, plan, kind, addons, operatorName, ct);
    }, ct);

    private async Task<BillingInvoice> IssueAsync(Subscription sub, Plan plan, string kind, IReadOnlyList<AddonQuantity> addons, string operatorName, CancellationToken ct)
    {
        var catalog = await db.PlanAddons.AsNoTracking().ToListAsync(ct);
        List<Pricing.Line> lines;
        if (kind == "period")
        {
            var current = await db.SubscriptionAddons.AsNoTracking().Where(a => a.SubscriptionId == sub.Id && a.Quantity > 0).ToListAsync(ct);
            lines = Pricing.Period(plan, sub.Interval, sub.ExtraBusinesses, sub.ExtraBranches, sub.ExtraTerminalsPerBranch,
                current.Select(c => (catalog.Single(a => a.Id == c.AddonId), c.Quantity)));
        }
        else
        {
            if (addons.Count == 0 || addons.Any(a => a.Quantity <= 0 || catalog.All(c => c.Code != a.Code || c.Status != "active")))
            {
                throw new CloudException(400, "invalid_request", "Options à facturer : code=quantité, options actives uniquement.");
            }

            lines = [.. addons.Select(a => catalog.Single(c => c.Code == a.Code)).Zip(addons)
                .Select(x => new Pricing.Line(x.First.Kind == "monthly" ? $"{x.First.Name} · mise en place (premier mois)" : x.First.Name, x.Second.Quantity, x.First.PriceMinor))];
        }

        var number = (await db.BillingInvoices.Where(i => i.OrganizationId == sub.OrganizationId).MaxAsync(i => (int?)i.Number, ct) ?? 0) + 1;
        var invoice = new BillingInvoice
        {
            OrganizationId = sub.OrganizationId, Id = Guid.CreateVersion7(), SubscriptionId = sub.Id, Number = number, Kind = kind, Status = "issued", Currency = plan.Currency,
            TotalMinor = lines.Sum(l => l.TotalMinor), PlanCode = kind == "period" ? plan.Code : null, Interval = kind == "period" ? sub.Interval : null, Provider = provider.Name,
            IssuedAt = Now, DueAt = Now.AddDays(15), IssuedBy = operatorName,
            ProviderReference = kind == "addons" ? JsonSerializer.Serialize(addons, LicenseProtocol.Json) : null,
        };
        db.BillingInvoices.Add(invoice);
        var no = 0;
        foreach (var l in lines)
        {
            db.BillingInvoiceLines.Add(new BillingInvoiceLine { OrganizationId = sub.OrganizationId, InvoiceId = invoice.Id, LineNo = ++no, Label = l.Label, Quantity = l.Quantity, UnitMinor = l.UnitMinor, TotalMinor = l.TotalMinor });
        }

        Touch(sub, "invoice_issued", operatorName, $"invoice={number};kind={kind};total_minor={invoice.TotalMinor}");
        await db.SaveChangesAsync(ct);
        return invoice;
    }

    /// <summary>
    /// A manual payment received (Tunisian customers: transfer, cash, cheque, card terminal). A period invoice activates or
    /// renews the subscription: from the current end while still running (no lost days), from today otherwise.
    /// </summary>
    public Task<Entitlement> ConfirmPaymentAsync(Guid org, int invoiceNumber, string method, string reference, long amountMinor, DateTimeOffset? receivedAt, string operatorName,
        CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var invoice = await db.BillingInvoices.SingleOrDefaultAsync(i => i.OrganizationId == org && i.Number == invoiceNumber, ct)
            ?? throw new CloudException(404, "not_found", "Facture introuvable.");
        if (invoice.Status != "issued")
        {
            throw new CloudException(409, "invoice_closed", $"Facture déjà {(invoice.Status == "paid" ? "réglée" : "annulée")}.");
        }

        provider.ValidateConfirmation(invoice, method, reference, amountMinor);
        var (sub, plan) = await entitlements.EnsureAsync(org, ct);
        var now = Now;
        db.BillingPayments.Add(new BillingPayment
        {
            OrganizationId = org, Id = Guid.CreateVersion7(), InvoiceId = invoice.Id, AmountMinor = amountMinor, Method = method, Reference = reference.Trim(),
            Provider = provider.Name, ReceivedAt = receivedAt ?? now, ConfirmedBy = operatorName, ConfirmedAt = now,
        });
        invoice.Status = "paid";
        invoice.PaidAt = now;
        if (invoice.Kind == "period")
        {
            var e = EntitlementRules.Evaluate(sub, plan, now);
            var start = e.State is SubscriptionStates.Active ? sub.PeriodEnd : now; // renewal while running: no lost days
            if (invoice.PlanCode is { } code && code != plan.Code)
            {
                plan = await db.Plans.AsNoTracking().SingleAsync(p => p.Code == code, ct);
                sub.PlanId = plan.Id;
            }

            sub.Interval = invoice.Interval ?? sub.Interval;
            sub.PeriodStart = start;
            sub.PeriodEnd = sub.Interval == "year" ? start.AddYears(1) : start.AddMonths(1);
            sub.Status = SubscriptionStates.Active;
            sub.SuspendedAt = null;
            sub.SuspendedReason = null;
            sub.CancelledAt = null;
            sub.RemindersSent = "[]";
            invoice.PeriodStart = sub.PeriodStart;
            invoice.PeriodEnd = sub.PeriodEnd;
        }
        else if (invoice.ProviderReference is { } json)
        {
            foreach (var a in JsonSerializer.Deserialize<List<AddonQuantity>>(json, LicenseProtocol.Json) ?? [])
            {
                var addon = await db.PlanAddons.AsNoTracking().SingleAsync(x => x.Code == a.Code, ct);
                var row = await db.SubscriptionAddons.SingleOrDefaultAsync(x => x.SubscriptionId == sub.Id && x.AddonId == addon.Id, ct);
                if (row is null)
                {
                    db.SubscriptionAddons.Add(new SubscriptionAddon { OrganizationId = org, SubscriptionId = sub.Id, AddonId = addon.Id, Quantity = a.Quantity, CreatedAt = now });
                }
                else
                {
                    row.Quantity = addon.Kind == "monthly" ? a.Quantity : row.Quantity + a.Quantity;
                    row.UpdatedAt = now;
                }
            }
        }

        Touch(sub, "payment_confirmed", operatorName, $"invoice={invoiceNumber};method={method};amount_minor={amountMinor};period_end={sub.PeriodEnd:O}");
        await db.SaveChangesAsync(ct);
        return EntitlementRules.Evaluate(sub, plan, now);
    }, ct);

    public Task VoidInvoiceAsync(Guid org, int invoiceNumber, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var invoice = await db.BillingInvoices.SingleOrDefaultAsync(i => i.OrganizationId == org && i.Number == invoiceNumber, ct)
            ?? throw new CloudException(404, "not_found", "Facture introuvable.");
        if (invoice.Status != "issued")
        {
            throw new CloudException(409, "invoice_closed", "Seule une facture non réglée peut être annulée.");
        }

        invoice.Status = "void";
        invoice.VoidedAt = Now;
        var sub = await db.Subscriptions.SingleAsync(s => s.Id == invoice.SubscriptionId, ct);
        Touch(sub, "invoice_voided", operatorName, $"invoice={invoiceNumber}");
        await db.SaveChangesAsync(ct);
        return 0;
    }, ct);

    // ------------------------------------------------------------------------------------------------ devices & reminders

    public Task<bool> RevokeTerminalAsync(Guid org, Guid branchId, string terminalId, string operatorName, CancellationToken ct) => db.InTenantAsync(org, async () =>
    {
        var branch = await db.Branches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == branchId, ct) ?? throw new CloudException(404, "not_found", "Établissement introuvable.");
        if (await db.TerminalRevocations.AnyAsync(r => r.BranchId == branchId && r.TerminalId == terminalId, ct))
        {
            return false;
        }

        db.TerminalRevocations.Add(new TerminalRevocation { OrganizationId = org, BusinessId = branch.BusinessId, BranchId = branchId, TerminalId = terminalId, RevokedAt = Now, RevokedBy = $"platform:{operatorName}" });
        AuthAudit.Add(db, time, "terminal_revoked", null, null, organizationId: org, details: $"operator={operatorName};branch={branchId:D};terminal={terminalId}");
        await db.SaveChangesAsync(ct);
        return true;
    }, ct);

    public async Task<int> RemindersAsync(CancellationToken ct)
    {
        reminders.SendEmails = false; // the platform role never reads users (doc 16): the service sends the emails
        var orgs = await db.Organizations.AsNoTracking().Select(o => o.Id).ToListAsync(ct);
        var sent = 0;
        foreach (var org in orgs)
        {
            sent += await db.InTenantAsync(org, () => reminders.ForOrganizationAsync(org, ct), ct);
        }

        return sent;
    }

    private void Touch(Subscription sub, string kind, string operatorName, string details)
    {
        sub.Version++;
        sub.UpdatedAt = Now;
        db.SubscriptionEvents.Add(new SubscriptionEvent { OrganizationId = sub.OrganizationId, Id = Guid.CreateVersion7(), SubscriptionId = sub.Id, At = Now, Kind = kind, Actor = $"platform:{operatorName}", Details = details });
        AuthAudit.Add(db, time, kind, null, null, organizationId: sub.OrganizationId, details: $"operator={operatorName};{details}");
    }

    public static long ParseMoney(string value) =>
        long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var minor) ? minor
        : decimal.TryParse(value.Replace(',', '.').Replace(" ", "", StringComparison.Ordinal), NumberStyles.Number, CultureInfo.InvariantCulture, out var dt) ? (long)Math.Round(dt * 1000m)
        : throw new CloudException(400, "invalid_request", "Montant attendu en millimes (89000) ou en dinars (89,000).");
}
