using Microsoft.EntityFrameworkCore;

namespace Pos.Cloud.Billing;

// Phase 2.5 (doc 30): plans, subscriptions, manual billing and license signing.
// Platform tables (no tenant): plans, plan_addons, license_signing_keys.
// Tenant tables (RLS by organization, added by the migration): subscriptions, subscription_addons, billing_invoices,
// billing_invoice_lines, billing_payments, subscription_events, subscription_requests, terminal_revocations, license_issues.

/// <summary>A plan (catalog managed by the platform). Prices in millimes; annual = paid once a year.</summary>
public sealed class Plan
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string Currency { get; set; } = "TND";
    public long MonthlyMinor { get; set; }
    public long AnnualMinor { get; set; }
    public int IncludedBusinesses { get; set; }
    public int IncludedBranches { get; set; }
    public int TerminalsPerBranch { get; set; }
    public int WaiterPhonesPerBranch { get; set; }
    public int MaxBusinesses { get; set; }
    public int MaxBranches { get; set; }
    /// <summary>Monthly price of each extra business / branch / till (per branch) beyond the included ones.</summary>
    public long ExtraBusinessMonthlyMinor { get; set; }
    public long ExtraBranchMonthlyMinor { get; set; }
    public long ExtraTerminalMonthlyMinor { get; set; }
    public string Features { get; set; } = "[]"; // jsonb array of Features.*
    public int TrialDays { get; set; }
    public int PaymentGraceDays { get; set; }
    public int OfflineGraceHours { get; set; }
    public int WarnDays { get; set; }
    public bool Public { get; set; }
    public string Status { get; set; } = "active"; // active | retired
    public int SortOrder { get; set; }
    public int Version { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
}

/// <summary>Optional packages: installation, assistance, hardware (one-time or monthly).</summary>
public sealed class PlanAddon
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string Kind { get; set; } = "one_time"; // one_time | monthly
    public long PriceMinor { get; set; }
    public string Status { get; set; } = "active";
    public int SortOrder { get; set; }
    public int Version { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>License signing keys (ECDSA P-256). The private key is encrypted with the data key ring.</summary>
public sealed class LicenseSigningKey
{
    public string Kid { get; set; } = "";
    public byte[] PublicKey { get; set; } = [];
    public byte[] PrivateKeyProtected { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? RetiredAt { get; set; }
}

public sealed class Subscription
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid PlanId { get; set; }
    public string Interval { get; set; } = "month"; // month | year
    public string Status { get; set; } = "trial"; // trial | active | suspended | cancelled (grace/expired are derived from dates)
    public DateTimeOffset PeriodStart { get; set; }
    public DateTimeOffset PeriodEnd { get; set; }
    public int ExtraBusinesses { get; set; }
    public int ExtraBranches { get; set; }
    public int ExtraTerminalsPerBranch { get; set; }
    /// <summary>Per-customer overrides (null = the plan's): limits and grace.</summary>
    public int? TerminalsPerBranchOverride { get; set; }
    public int? WaiterPhonesPerBranchOverride { get; set; }
    public int? PaymentGraceDaysOverride { get; set; }
    public int? OfflineGraceHoursOverride { get; set; }
    public string? FeaturesOverride { get; set; } // jsonb array or null
    public string? SuspendedReason { get; set; }
    public DateTimeOffset? SuspendedAt { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public long LicenseSerial { get; set; }
    public string RemindersSent { get; set; } = "[]"; // jsonb: reminder keys already sent for this period
    public int Version { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
}

public sealed class SubscriptionAddon
{
    public Guid OrganizationId { get; set; }
    public Guid SubscriptionId { get; set; }
    public Guid AddonId { get; set; }
    public int Quantity { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
}

public sealed class BillingInvoice
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid SubscriptionId { get; set; }
    public int Number { get; set; }
    public string Kind { get; set; } = "period"; // period | addons | adjustment
    public string Status { get; set; } = "issued"; // issued | paid | void
    public string Currency { get; set; } = "TND";
    public long TotalMinor { get; set; }
    public string? PlanCode { get; set; }
    public string? Interval { get; set; }
    public DateTimeOffset? PeriodStart { get; set; }
    public DateTimeOffset? PeriodEnd { get; set; }
    public string Provider { get; set; } = "manual";
    public string? ProviderReference { get; set; }
    public DateTimeOffset IssuedAt { get; set; }
    public DateTimeOffset DueAt { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public DateTimeOffset? VoidedAt { get; set; }
    public string IssuedBy { get; set; } = "";
}

public sealed class BillingInvoiceLine
{
    public Guid OrganizationId { get; set; }
    public Guid InvoiceId { get; set; }
    public int LineNo { get; set; }
    public string Label { get; set; } = "";
    public int Quantity { get; set; }
    public long UnitMinor { get; set; }
    public long TotalMinor { get; set; }
}

public sealed class BillingPayment
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid InvoiceId { get; set; }
    public long AmountMinor { get; set; }
    public string Method { get; set; } = ""; // transfer | cash | cheque | card_terminal
    public string Reference { get; set; } = "";
    public string Provider { get; set; } = "manual";
    public DateTimeOffset ReceivedAt { get; set; }
    public string ConfirmedBy { get; set; } = "";
    public DateTimeOffset ConfirmedAt { get; set; }
}

/// <summary>Append-only history of every subscription and billing change (who, what, when).</summary>
public sealed class SubscriptionEvent
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid SubscriptionId { get; set; }
    public DateTimeOffset At { get; set; }
    public string Kind { get; set; } = "";
    public string Actor { get; set; } = "";
    public string Details { get; set; } = "";
}

/// <summary>A change asked by the customer from the dashboard (applied by the platform after payment).</summary>
public sealed class SubscriptionRequest
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid RequestedBy { get; set; }
    public string PlanCode { get; set; } = "";
    public string Interval { get; set; } = "month";
    public int ExtraBusinesses { get; set; }
    public int ExtraBranches { get; set; }
    public int ExtraTerminalsPerBranch { get; set; }
    public string Addons { get; set; } = "[]"; // jsonb [{code, quantity}]
    public string? Note { get; set; }
    public string Status { get; set; } = "open"; // open | handled | cancelled
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? HandledAt { get; set; }
    public string? HandledBy { get; set; }
}

/// <summary>A till or waiter phone revoked from the cloud: carried in the branch's next license, applied by the gateway.</summary>
public sealed class TerminalRevocation
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public string TerminalId { get; set; } = "";
    public DateTimeOffset RevokedAt { get; set; }
    public string RevokedBy { get; set; } = "";
}

/// <summary>Licenses issued to each gateway (serial, validity): what the branch was entitled to and when.</summary>
public sealed class LicenseIssue
{
    public Guid OrganizationId { get; set; }
    public Guid GatewayId { get; set; }
    public long Serial { get; set; }
    public Guid BranchId { get; set; }
    public string Hash { get; set; } = "";
    public string Status { get; set; } = "";
    public DateTimeOffset IssuedAt { get; set; }
    public DateTimeOffset ValidUntil { get; set; }
}

public static class BillingModel
{
    public static void Configure(ModelBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.Entity<Plan>(e =>
        {
            e.ToTable("plans", t =>
            {
                t.HasCheckConstraint("ck_plans_values", "monthly_minor >= 0 AND annual_minor >= 0 AND included_businesses >= 1 AND included_branches >= 1"
                    + " AND terminals_per_branch >= 1 AND waiter_phones_per_branch >= 0 AND max_businesses >= included_businesses AND max_branches >= included_branches"
                    + " AND extra_business_monthly_minor >= 0 AND extra_branch_monthly_minor >= 0 AND extra_terminal_monthly_minor >= 0"
                    + " AND trial_days >= 0 AND payment_grace_days BETWEEN 0 AND 60 AND offline_grace_hours BETWEEN 1 AND 2160 AND warn_days BETWEEN 0 AND 60");
                t.HasCheckConstraint("ck_plans_status", "status IN ('active', 'retired')");
            });
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Code).IsUnique();
            e.Property(x => x.Code).HasMaxLength(32);
            e.Property(x => x.Name).HasMaxLength(60);
            e.Property(x => x.Description).HasMaxLength(400);
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.Features).HasColumnType("jsonb");
            e.Property(x => x.Status).HasMaxLength(10);
        });
        builder.Entity<PlanAddon>(e =>
        {
            e.ToTable("plan_addons", t =>
            {
                t.HasCheckConstraint("ck_plan_addons_values", "price_minor >= 0 AND kind IN ('one_time', 'monthly') AND status IN ('active', 'retired')");
            });
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Code).IsUnique();
            e.Property(x => x.Code).HasMaxLength(32);
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Description).HasMaxLength(400);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.Status).HasMaxLength(10);
        });
        builder.Entity<LicenseSigningKey>(e =>
        {
            e.ToTable("license_signing_keys");
            e.HasKey(x => x.Kid);
            e.Property(x => x.Kid).HasMaxLength(32);
        });
        builder.Entity<Subscription>(e =>
        {
            e.ToTable("subscriptions", t =>
            {
                t.HasCheckConstraint("ck_subscriptions_values", "interval IN ('month', 'year') AND status IN ('trial', 'active', 'suspended', 'cancelled')"
                    + " AND extra_businesses >= 0 AND extra_branches >= 0 AND extra_terminals_per_branch >= 0 AND period_end > period_start AND license_serial >= 0 AND version >= 1");
                t.HasCheckConstraint("ck_subscriptions_suspended", "(status = 'suspended') = (suspended_at IS NOT NULL)");
            });
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.OrganizationId).IsUnique(); // one subscription per organization
            e.Property(x => x.Interval).HasMaxLength(5);
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.FeaturesOverride).HasColumnType("jsonb");
            e.Property(x => x.RemindersSent).HasColumnType("jsonb");
            e.Property(x => x.SuspendedReason).HasMaxLength(200);
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Plan>().WithMany().HasForeignKey(x => x.PlanId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<SubscriptionAddon>(e =>
        {
            e.ToTable("subscription_addons", t => t.HasCheckConstraint("ck_subscription_addons_quantity", "quantity >= 0"));
            e.HasKey(x => new { x.SubscriptionId, x.AddonId });
            e.HasOne<Subscription>().WithMany().HasForeignKey(x => x.SubscriptionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<PlanAddon>().WithMany().HasForeignKey(x => x.AddonId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<BillingInvoice>(e =>
        {
            e.ToTable("billing_invoices", t =>
            {
                t.HasCheckConstraint("ck_billing_invoices_values", "total_minor >= 0 AND number >= 1 AND kind IN ('period', 'addons', 'adjustment') AND status IN ('issued', 'paid', 'void')");
                t.HasCheckConstraint("ck_billing_invoices_paid", "(status = 'paid') = (paid_at IS NOT NULL) AND (status = 'void') = (voided_at IS NOT NULL)");
            });
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.OrganizationId, x.Number }).IsUnique();
            e.Property(x => x.Kind).HasMaxLength(12);
            e.Property(x => x.Status).HasMaxLength(8);
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.PlanCode).HasMaxLength(32);
            e.Property(x => x.Interval).HasMaxLength(5);
            e.Property(x => x.Provider).HasMaxLength(20);
            e.Property(x => x.ProviderReference).HasMaxLength(120);
            e.Property(x => x.IssuedBy).HasMaxLength(120);
            e.HasOne<Subscription>().WithMany().HasForeignKey(x => x.SubscriptionId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<BillingInvoiceLine>(e =>
        {
            e.ToTable("billing_invoice_lines", t => t.HasCheckConstraint("ck_billing_invoice_lines_values", "quantity >= 1 AND unit_minor >= 0 AND total_minor = quantity * unit_minor"));
            e.HasKey(x => new { x.InvoiceId, x.LineNo });
            e.Property(x => x.Label).HasMaxLength(160);
            e.HasOne<BillingInvoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<BillingPayment>(e =>
        {
            e.ToTable("billing_payments", t => t.HasCheckConstraint("ck_billing_payments_values", "amount_minor > 0 AND method IN ('transfer', 'cash', 'cheque', 'card_terminal')"));
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.InvoiceId).IsUnique(); // an invoice is paid once (full payment)
            e.Property(x => x.Method).HasMaxLength(16);
            e.Property(x => x.Reference).HasMaxLength(120);
            e.Property(x => x.Provider).HasMaxLength(20);
            e.Property(x => x.ConfirmedBy).HasMaxLength(120);
            e.HasOne<BillingInvoice>().WithMany().HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<SubscriptionEvent>(e =>
        {
            e.ToTable("subscription_events");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.OrganizationId, x.At });
            e.Property(x => x.Kind).HasMaxLength(40);
            e.Property(x => x.Actor).HasMaxLength(120);
            e.Property(x => x.Details).HasMaxLength(1000);
            e.HasOne<Subscription>().WithMany().HasForeignKey(x => x.SubscriptionId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<SubscriptionRequest>(e =>
        {
            e.ToTable("subscription_requests", t => t.HasCheckConstraint("ck_subscription_requests_values", "interval IN ('month', 'year') AND status IN ('open', 'handled', 'cancelled')"
                + " AND extra_businesses >= 0 AND extra_branches >= 0 AND extra_terminals_per_branch >= 0"));
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.OrganizationId, x.CreatedAt });
            e.Property(x => x.PlanCode).HasMaxLength(32);
            e.Property(x => x.Interval).HasMaxLength(5);
            e.Property(x => x.Addons).HasColumnType("jsonb");
            e.Property(x => x.Note).HasMaxLength(500);
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.HandledBy).HasMaxLength(120);
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<TerminalRevocation>(e =>
        {
            e.ToTable("terminal_revocations");
            e.HasKey(x => new { x.BranchId, x.TerminalId });
            e.Property(x => x.TerminalId).HasMaxLength(64);
            e.Property(x => x.RevokedBy).HasMaxLength(120);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<LicenseIssue>(e =>
        {
            e.ToTable("license_issues");
            e.HasKey(x => new { x.GatewayId, x.Serial });
            e.HasIndex(x => new { x.OrganizationId, x.IssuedAt });
            e.Property(x => x.Hash).HasMaxLength(64);
            e.Property(x => x.Status).HasMaxLength(10);
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
