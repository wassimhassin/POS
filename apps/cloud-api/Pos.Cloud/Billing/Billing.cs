using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Billing;

/// <summary>Deployment settings (environment): the trial plan and the payment instructions shown with invoices.</summary>
public sealed record BillingSettings(string TrialPlan, string PaymentInstructions)
{
    public static BillingSettings FromEnvironment(Func<string, string?> env)
    {
        ArgumentNullException.ThrowIfNull(env);
        return new BillingSettings(
            env("POS_BILLING_TRIAL_PLAN") is { Length: > 0 } p ? p : "essai",
            env("POS_BILLING_INSTRUCTIONS") is { Length: > 0 } i ? i
                : "Règlement par virement bancaire, en indiquant le numéro de facture en libellé. Nos coordonnées bancaires figurent sur la facture ; "
                + "le règlement en espèces ou par chèque est possible auprès de votre conseiller. L’abonnement est activé dès la confirmation du paiement.");
    }
}

/// <summary>What an organization is entitled to now (derived from its subscription and plan at a given time).</summary>
public sealed record Entitlement(
    Guid OrganizationId,
    Guid SubscriptionId,
    string PlanCode,
    string PlanName,
    string Interval,
    string State,
    DateTimeOffset PeriodStart,
    DateTimeOffset PeriodEnd,
    DateTimeOffset ValidUntil,
    int PaymentGraceDays,
    int OfflineGraceHours,
    int WarnDays,
    int MaxBusinesses,
    int MaxBranches,
    int TerminalsPerBranch,
    int WaiterPhonesPerBranch,
    IReadOnlyList<string> Features,
    string? SuspendedReason)
{
    public bool AllowsSales => SubscriptionStates.AllowsSales(State);

    public bool Has(string feature) => Features.Contains(feature, StringComparer.Ordinal);

    public int DaysLeft(DateTimeOffset now) => (int)Math.Ceiling((ValidUntil - now).TotalDays);
}

public static class EntitlementRules
{
    public static IReadOnlyList<string> ParseFeatures(string? json) =>
        string.IsNullOrWhiteSpace(json) ? [] : (JsonSerializer.Deserialize<List<string>>(json) ?? []).Where(Features.IsKnown).Distinct(StringComparer.Ordinal).ToList();

    /// <summary>
    /// The state at <paramref name="now"/>: trial/active until the period end; then "grace" while the payment grace runs
    /// (paid subscriptions only); then "expired". Suspension (platform) and cancellation (no renewal) apply at once.
    /// </summary>
    public static Entitlement Evaluate(Subscription s, Plan p, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(s);
        ArgumentNullException.ThrowIfNull(p);
        var grace = s.Status == SubscriptionStates.Trial ? 0 : s.PaymentGraceDaysOverride ?? p.PaymentGraceDays;
        var validUntil = s.PeriodEnd.AddDays(s.Status == SubscriptionStates.Cancelled ? 0 : grace);
        var state = s.Status switch
        {
            SubscriptionStates.Suspended => SubscriptionStates.Suspended,
            _ when now < s.PeriodEnd => s.Status == SubscriptionStates.Trial ? SubscriptionStates.Trial : SubscriptionStates.Active,
            _ when now < validUntil => SubscriptionStates.Grace,
            SubscriptionStates.Cancelled => SubscriptionStates.Cancelled,
            _ => SubscriptionStates.Expired,
        };
        var features = s.FeaturesOverride is { } f ? ParseFeatures(f) : ParseFeatures(p.Features);
        return new Entitlement(s.OrganizationId, s.Id, p.Code, p.Name, s.Interval, state, s.PeriodStart, s.PeriodEnd,
            state == SubscriptionStates.Suspended ? now : validUntil, grace, s.OfflineGraceHoursOverride ?? p.OfflineGraceHours, p.WarnDays,
            Math.Min(p.MaxBusinesses, p.IncludedBusinesses + s.ExtraBusinesses), Math.Min(p.MaxBranches, p.IncludedBranches + s.ExtraBranches),
            (s.TerminalsPerBranchOverride ?? p.TerminalsPerBranch) + s.ExtraTerminalsPerBranch, s.WaiterPhonesPerBranchOverride ?? p.WaiterPhonesPerBranch,
            features, s.SuspendedReason);
    }

    public static string StateLabel(string state) => state switch
    {
        SubscriptionStates.Trial => "Essai",
        SubscriptionStates.Active => "Actif",
        SubscriptionStates.Grace => "Paiement attendu",
        SubscriptionStates.Expired => "Expiré",
        SubscriptionStates.Suspended => "Suspendu",
        SubscriptionStates.Cancelled => "Résilié",
        _ => state,
    };

    public static string Day(DateTimeOffset t) => t.ToOffset(TimeSpan.FromHours(1)).ToString("d MMMM yyyy", CultureInfo.GetCultureInfo("fr-FR"));
}

/// <summary>The price of a period: base plan, extra businesses / branches / tills, monthly add-ons (annual = 10 months).</summary>
public static class Pricing
{
    public sealed record Line(string Label, int Quantity, long UnitMinor)
    {
        public long TotalMinor => Quantity * UnitMinor;
    }

    public static List<Line> Period(Plan plan, string interval, int extraBusinesses, int extraBranches, int extraTerminalsPerBranch,
        IEnumerable<(PlanAddon Addon, int Quantity)> addons)
    {
        ArgumentNullException.ThrowIfNull(plan);
        var year = interval == "year";
        var months = year ? 10 : 1;
        var label = year ? "an" : "mois";
        var lines = new List<Line> { new($"Formule {plan.Name} · 1 {label}", 1, year ? plan.AnnualMinor : plan.MonthlyMinor) };
        if (extraBusinesses > 0)
        {
            lines.Add(new($"Entreprise supplémentaire · 1 {label}", extraBusinesses, plan.ExtraBusinessMonthlyMinor * months));
        }

        if (extraBranches > 0)
        {
            lines.Add(new($"Établissement supplémentaire · 1 {label}", extraBranches, plan.ExtraBranchMonthlyMinor * months));
        }

        if (extraTerminalsPerBranch > 0)
        {
            var branches = Math.Min(plan.MaxBranches, plan.IncludedBranches + extraBranches);
            lines.Add(new($"Caisse supplémentaire ({extraTerminalsPerBranch} par établissement) · 1 {label}", extraTerminalsPerBranch * branches, plan.ExtraTerminalMonthlyMinor * months));
        }

        foreach (var (addon, quantity) in addons.Where(a => a.Addon.Kind == "monthly" && a.Quantity > 0))
        {
            lines.Add(new($"{addon.Name} · 1 {label}", quantity, addon.PriceMinor * months));
        }

        return lines;
    }
}

/// <summary>
/// Billing providers (doc 30 §5). Phase 2.5 has one: manual confirmation by the platform (bank transfer, cash, cheque,
/// card terminal). An online provider will implement the same contract (create a payment for an invoice, confirm it from
/// a verified notification) without changing subscriptions, invoices or licenses.
/// </summary>
public interface IBillingProvider
{
    string Name { get; }

    /// <summary>What the customer is told to do to pay this invoice (instructions or, later, a payment link).</summary>
    string PaymentInstructions(BillingInvoice invoice);

    /// <summary>Validates a confirmation before the invoice is marked paid (manual: method and reference).</summary>
    void ValidateConfirmation(BillingInvoice invoice, string method, string reference, long amountMinor);
}

public sealed class ManualBillingProvider(BillingSettings settings) : IBillingProvider
{
    public static readonly IReadOnlyList<string> Methods = ["transfer", "cash", "cheque", "card_terminal"];

    public string Name => "manual";

    public string PaymentInstructions(BillingInvoice invoice) =>
        $"{settings.PaymentInstructions} Facture n° {invoice.Number:D5} · {Money(invoice.TotalMinor)} {invoice.Currency}.";

    public void ValidateConfirmation(BillingInvoice invoice, string method, string reference, long amountMinor)
    {
        ArgumentNullException.ThrowIfNull(invoice);
        if (!Methods.Contains(method, StringComparer.Ordinal))
        {
            throw new CloudException(400, "invalid_request", "Mode de paiement inconnu (transfer, cash, cheque, card_terminal).");
        }

        if (string.IsNullOrWhiteSpace(reference) || reference.Length > 120)
        {
            throw new CloudException(400, "invalid_request", "Référence du paiement requise (n° de virement, de chèque ou de reçu).");
        }

        if (amountMinor != invoice.TotalMinor)
        {
            throw new CloudException(409, "amount_mismatch", $"Le montant reçu ({Money(amountMinor)}) diffère du total de la facture ({Money(invoice.TotalMinor)}).");
        }
    }

    public static string Money(long minor) => (minor / 1000m).ToString("N3", CultureInfo.GetCultureInfo("fr-FR"));
}

/// <summary>Subscriptions inside the current tenant: ensure (trial), evaluate, enforce limits and features.</summary>
public sealed class EntitlementService(CloudDb db, TimeProvider time, BillingSettings settings)
{
    /// <summary>The organization's subscription; a trial is started the first time (new and pre-existing organizations).</summary>
    public async Task<(Subscription Sub, Plan Plan)> EnsureAsync(Guid organizationId, CancellationToken ct)
    {
        var sub = await db.Subscriptions.SingleOrDefaultAsync(s => s.OrganizationId == organizationId, ct);
        if (sub is not null)
        {
            return (sub, await db.Plans.AsNoTracking().SingleAsync(p => p.Id == sub.PlanId, ct));
        }

        var plan = await db.Plans.AsNoTracking().SingleOrDefaultAsync(p => p.Code == settings.TrialPlan, ct)
            ?? throw new CloudException(503, "billing_unconfigured", "Formule d’essai introuvable : vérifiez la configuration (POS_BILLING_TRIAL_PLAN).");
        var now = time.GetUtcNow();
        sub = new Subscription
        {
            OrganizationId = organizationId, Id = Guid.CreateVersion7(), PlanId = plan.Id, Interval = "month", Status = SubscriptionStates.Trial,
            PeriodStart = now, PeriodEnd = now.AddDays(Math.Max(1, plan.TrialDays)), Version = 1, CreatedAt = now,
        };
        db.Subscriptions.Add(sub);
        db.SubscriptionEvents.Add(new SubscriptionEvent
        {
            OrganizationId = organizationId, Id = Guid.CreateVersion7(), SubscriptionId = sub.Id, At = now, Kind = "trial_started", Actor = "system",
            Details = $"plan={plan.Code};until={LicenseProtocol.Iso(sub.PeriodEnd)}",
        });
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            // created concurrently by another request: use it
            db.ChangeTracker.Clear();
            sub = await db.Subscriptions.SingleAsync(s => s.OrganizationId == organizationId, ct);
            plan = await db.Plans.AsNoTracking().SingleAsync(p => p.Id == sub.PlanId, ct);
        }

        return (sub, plan);
    }

    public async Task<Entitlement> CurrentAsync(Guid organizationId, CancellationToken ct)
    {
        var (sub, plan) = await EnsureAsync(organizationId, ct);
        return EntitlementRules.Evaluate(sub, plan, time.GetUtcNow());
    }

    public static CloudException Inactive(Entitlement e) => e.State == SubscriptionStates.Suspended
        ? new CloudException(403, "subscription_suspended", "Abonnement suspendu" + (e.SuspendedReason is { } r ? $" : {r}" : "") + ". Contactez votre conseiller pour le réactiver.")
        : new CloudException(403, "subscription_expired", $"Abonnement expiré le {EntitlementRules.Day(e.ValidUntil)}. Renouvelez-le depuis Abonnement pour reprendre ; vos données restent accessibles.");

    public async Task RequireActiveAsync(Guid organizationId, CancellationToken ct)
    {
        var e = await CurrentAsync(organizationId, ct);
        if (!e.AllowsSales)
        {
            throw Inactive(e);
        }
    }

    public async Task RequireFeatureAsync(Guid organizationId, string feature, CancellationToken ct)
    {
        var e = await CurrentAsync(organizationId, ct);
        if (!e.AllowsSales)
        {
            throw Inactive(e);
        }

        if (!e.Has(feature))
        {
            throw new CloudException(403, "feature_unavailable", $"« {Features.Label(feature)} » n’est pas inclus dans la formule {e.PlanName}. Changez de formule depuis Abonnement.");
        }
    }

    /// <summary>A new business: within the plan's businesses (active ones counted).</summary>
    public async Task RequireBusinessSlotAsync(Guid organizationId, CancellationToken ct)
    {
        var e = await CurrentAsync(organizationId, ct);
        if (!e.AllowsSales)
        {
            throw Inactive(e);
        }

        var used = await db.Businesses.CountAsync(b => b.OrganizationId == organizationId && b.ArchivedAt == null, ct);
        if (used >= e.MaxBusinesses)
        {
            throw new CloudException(403, "plan_limit", $"Votre formule {e.PlanName} comprend {e.MaxBusinesses} entreprise{(e.MaxBusinesses > 1 ? "s" : "")}. Ajoutez-en depuis Abonnement.");
        }
    }

    /// <summary>A new (or restored) branch: within the plan's branches across the organization (active ones counted).</summary>
    public async Task RequireBranchSlotAsync(Guid organizationId, CancellationToken ct)
    {
        var e = await CurrentAsync(organizationId, ct);
        if (!e.AllowsSales)
        {
            throw Inactive(e);
        }

        var used = await db.Branches.CountAsync(b => b.OrganizationId == organizationId && b.ArchivedAt == null, ct);
        if (used >= e.MaxBranches)
        {
            throw new CloudException(403, "plan_limit", $"Votre formule {e.PlanName} comprend {e.MaxBranches} établissement{(e.MaxBranches > 1 ? "s" : "")}. Ajoutez-en depuis Abonnement.");
        }
    }
}

/// <summary>Signs the gateways' licenses (ECDSA P-256; private keys encrypted with the data key ring).</summary>
public sealed class LicenseIssuer(CloudDb db, SecretKeyRing keys, TimeProvider time, EntitlementService entitlements, BillingReminders reminders)
{
    private const string Purpose = "license-signing-key";

    public async Task<IReadOnlyList<LicenseKey>> TrustedKeysAsync(CancellationToken ct)
    {
        await ActiveKeyAsync(ct);
        return [.. (await db.LicenseSigningKeys.AsNoTracking().Where(k => k.RetiredAt == null).OrderBy(k => k.CreatedAt).ToListAsync(ct))
            .Select(k => new LicenseKey(k.Kid, Convert.ToBase64String(k.PublicKey), LicenseProtocol.Iso(k.CreatedAt)))];
    }

    private async Task<LicenseSigningKey> ActiveKeyAsync(CancellationToken ct)
    {
        var key = await db.LicenseSigningKeys.AsNoTracking().Where(k => k.RetiredAt == null).OrderByDescending(k => k.CreatedAt).FirstOrDefaultAsync(ct);
        if (key is not null)
        {
            return key;
        }

        using var ec = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var publicKey = ec.ExportSubjectPublicKeyInfo();
        key = new LicenseSigningKey
        {
            Kid = LicenseProtocol.KeyId(publicKey), PublicKey = publicKey, CreatedAt = time.GetUtcNow(),
            PrivateKeyProtected = keys.Protect(ec.ExportPkcs8PrivateKey(), Purpose, Guid.Empty),
        };
        db.LicenseSigningKeys.Add(key);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear(); // created by a concurrent request
            return await db.LicenseSigningKeys.AsNoTracking().Where(k => k.RetiredAt == null).OrderByDescending(k => k.CreatedAt).FirstAsync(ct);
        }

        return key;
    }

    /// <summary>The gateway's current license. The serial grows only when the entitlements change; times refresh on every pull.</summary>
    public async Task<LicensePull> PullAsync(GatewayPrincipal gateway, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(gateway);
        var (sub, plan) = await entitlements.EnsureAsync(gateway.OrganizationId, ct);
        var now = time.GetUtcNow();
        var e = EntitlementRules.Evaluate(sub, plan, now);
        await reminders.ForOrganizationAsync(gateway.OrganizationId, ct);
        var revoked = await db.TerminalRevocations.AsNoTracking().Where(r => r.BranchId == gateway.BranchId).OrderBy(r => r.TerminalId).Select(r => r.TerminalId).ToListAsync(ct);
        var content = string.Join("|", e.State, e.PlanCode, LicenseProtocol.Iso(e.PeriodEnd), LicenseProtocol.Iso(e.ValidUntil), e.OfflineGraceHours, e.TerminalsPerBranch,
            e.WaiterPhonesPerBranch, string.Join(",", e.Features), string.Join(",", revoked));
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))).ToLowerInvariant();
        var last = await db.LicenseIssues.AsNoTracking().Where(i => i.GatewayId == gateway.GatewayId).OrderByDescending(i => i.Serial).FirstOrDefaultAsync(ct);
        var serial = last?.Serial ?? 0;
        if (last is null || last.Hash != hash)
        {
            serial++;
            db.LicenseIssues.Add(new LicenseIssue
            {
                OrganizationId = gateway.OrganizationId, GatewayId = gateway.GatewayId, Serial = serial, BranchId = gateway.BranchId, Hash = hash, Status = e.State,
                IssuedAt = now, ValidUntil = e.ValidUntil,
            });
            await db.SaveChangesAsync(ct);
        }

        var key = await ActiveKeyAsync(ct);
        var payload = new LicensePayload(LicenseProtocol.Version, $"{gateway.GatewayId:D}:{serial}", serial, gateway.OrganizationId.ToString("D"), gateway.BusinessId.ToString("D"),
            gateway.BranchId.ToString("D"), gateway.GatewayId.ToString("D"), e.PlanCode, e.PlanName, e.State, LicenseProtocol.Iso(now), LicenseProtocol.Iso(e.PeriodEnd),
            LicenseProtocol.Iso(e.ValidUntil), LicenseProtocol.Iso(now.AddHours(e.OfflineGraceHours)), e.OfflineGraceHours, e.WarnDays, e.TerminalsPerBranch,
            e.WaiterPhonesPerBranch, e.Features, revoked);
        using var ec = ECDsa.Create();
        ec.ImportPkcs8PrivateKey(keys.Unprotect(key.PrivateKeyProtected, Purpose, Guid.Empty), out _);
        return new LicensePull(LicenseProtocol.Sign(payload, key.Kid, ec), await TrustedKeysAsync(ct));
    }
}

/// <summary>
/// Renewal reminders and expiry notices for one organization, idempotent per period (keys kept on the subscription):
/// 14, 7, 3 and 1 day(s) before the end of the period, payment grace and expiry. Dashboard notification for every member
/// (kind "billing") and an email to the owners. Run in-tenant (gateway license pulls, dashboard) and by the platform
/// command <c>billing-reminders</c> for every organization.
/// </summary>
public sealed class BillingReminders(CloudDb db, IAuthMailer mailer, AuthSettings auth, TimeProvider time)
{
    private static readonly int[] Days = [14, 7, 3, 1];

    /// <summary>
    /// False for the platform command: the platform role never reads users or memberships (doc 16); the emails are sent by
    /// the service (gateway license pulls, dashboard, and the hourly <see cref="BillingReminderWorker"/>).
    /// </summary>
    public bool SendEmails { get; set; } = true;

    public async Task<int> ForOrganizationAsync(Guid organizationId, CancellationToken ct)
    {
        var sub = await db.Subscriptions.SingleOrDefaultAsync(s => s.OrganizationId == organizationId, ct);
        if (sub is null)
        {
            return 0;
        }

        var plan = await db.Plans.AsNoTracking().SingleAsync(p => p.Id == sub.PlanId, ct);
        var now = time.GetUtcNow();
        var e = EntitlementRules.Evaluate(sub, plan, now);
        var sent = JsonSerializer.Deserialize<List<string>>(sub.RemindersSent) ?? [];
        var period = LicenseProtocol.Iso(sub.PeriodEnd)[..10];
        string? key = null;
        (string Title, string Body)? message = null;
        if (e.State is SubscriptionStates.Active or SubscriptionStates.Trial)
        {
            var left = (sub.PeriodEnd - now).TotalDays;
            foreach (var d in Days.Where(d => left <= d).OrderBy(d => d).Take(1))
            {
                key = $"{period}:d{d}";
                var trial = e.State == SubscriptionStates.Trial;
                message = ($"{(trial ? "Fin de l’essai" : "Renouvellement")} dans {Math.Max(1, (int)Math.Ceiling(left))} jour{(left > 1 ? "s" : "")}",
                    $"{(trial ? "Votre période d’essai" : $"Votre abonnement {plan.Name}")} se termine le {EntitlementRules.Day(sub.PeriodEnd)}. "
                    + "Renouvelez depuis Abonnement pour continuer à encaisser sans interruption.");
            }
        }
        else if (e.State == SubscriptionStates.Grace)
        {
            key = $"{period}:grace";
            message = ("Paiement de l’abonnement attendu",
                $"Votre abonnement {plan.Name} a pris fin le {EntitlementRules.Day(sub.PeriodEnd)}. Les caisses fonctionnent normalement jusqu’au {EntitlementRules.Day(e.ValidUntil)} ; "
                + "réglez la facture de renouvellement pour éviter l’interruption des ventes.");
        }
        else if (e.State is SubscriptionStates.Expired or SubscriptionStates.Cancelled)
        {
            key = $"{period}:expired";
            message = ("Abonnement expiré",
                $"Votre abonnement a pris fin le {EntitlementRules.Day(e.ValidUntil)}. Les nouvelles commandes sont suspendues sur les caisses ; les commandes ouvertes, "
                + "l’historique, les rapports et la clôture de caisse restent accessibles. Renouvelez depuis Abonnement pour reprendre.");
        }

        if (key is null || message is null || sent.Contains(key, StringComparer.Ordinal))
        {
            return 0;
        }

        sent.Add(key);
        sub.RemindersSent = JsonSerializer.Serialize(sent);
        db.Notifications.Add(new NotificationRecord
        {
            OrganizationId = organizationId, Id = Guid.CreateVersion7(), Kind = "billing", Title = message.Value.Title, Body = message.Value.Body, CreatedAt = now,
        });
        db.SubscriptionEvents.Add(new SubscriptionEvent
        {
            OrganizationId = organizationId, Id = Guid.CreateVersion7(), SubscriptionId = sub.Id, At = now, Kind = "reminder_sent", Actor = "system", Details = key,
        });
        await db.SaveChangesAsync(ct);
        if (!SendEmails)
        {
            return 1;
        }

        var owners = await db.OrganizationMemberships.AsNoTracking().Where(m => m.OrganizationId == organizationId && m.RevokedAt == null && m.Role == MembershipRoles.Owner)
            .Select(m => m.UserId).ToListAsync(ct);
        var emails = await db.Users.AsNoTracking().Where(u => owners.Contains(u.Id) && u.EmailConfirmed && u.Email != null).Select(u => u.Email!).ToListAsync(ct);
        foreach (var email in emails)
        {
            await mailer.SendAsync(email, message.Value.Title, message.Value.Body + $"\n\nVotre abonnement : {auth.PublicOrigin}/app/#billing", ct);
        }

        return 1;
    }
}

/// <summary>
/// Hourly renewal reminders for every organization whose period ends within 15 days or has ended (runtime service). The
/// organizations are listed by <c>app_billing_due()</c> (SECURITY DEFINER, ids only); each is then handled inside its tenant.
/// </summary>
public sealed partial class BillingReminderWorker(IServiceScopeFactory scopes, TimeProvider time, ILogger<BillingReminderWorker> logger) : BackgroundService
{
    public static readonly TimeSpan FirstRun = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(FirstRun, time, stoppingToken);
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetRequiredService<CloudDb>();
                    var reminders = scope.ServiceProvider.GetRequiredService<BillingReminders>();
                    var due = await db.Database.SqlQuery<Guid>($"""SELECT app_billing_due AS "Value" FROM app_billing_due()""").ToListAsync(stoppingToken);
                    var sent = 0;
                    foreach (var org in due)
                    {
                        sent += await db.InTenantAsync(org, () => reminders.ForOrganizationAsync(org, stoppingToken), stoppingToken);
                    }

                    LogRun(logger, due.Count, sent);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    LogFailed(logger, ex.GetType().Name);
                }

                await Task.Delay(Interval, time, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Billing reminders: {Due} organizations checked, {Sent} reminders sent")]
    private static partial void LogRun(ILogger logger, int due, int sent);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Billing reminders failed: {Error}")]
    private static partial void LogFailed(ILogger logger, string error);
}
