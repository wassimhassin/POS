using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudBilling : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_kind",
                table: "notifications");

            migrationBuilder.CreateTable(
                name: "license_issues",
                columns: table => new
                {
                    gateway_id = table.Column<Guid>(type: "uuid", nullable: false),
                    serial = table.Column<long>(type: "bigint", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    issued_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    valid_until = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_license_issues", x => new { x.gateway_id, x.serial });
                    table.ForeignKey(
                        name: "fk_license_issues_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "license_signing_keys",
                columns: table => new
                {
                    kid = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    public_key = table.Column<byte[]>(type: "bytea", nullable: false),
                    private_key_protected = table.Column<byte[]>(type: "bytea", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    retired_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_license_signing_keys", x => x.kid);
                });

            migrationBuilder.CreateTable(
                name: "plan_addons",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    description = table.Column<string>(type: "character varying(400)", maxLength: 400, nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    price_minor = table.Column<long>(type: "bigint", nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_plan_addons", x => x.id);
                    table.CheckConstraint("ck_plan_addons_values", "price_minor >= 0 AND kind IN ('one_time', 'monthly') AND status IN ('active', 'retired')");
                });

            migrationBuilder.CreateTable(
                name: "plans",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    name = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    description = table.Column<string>(type: "character varying(400)", maxLength: 400, nullable: false),
                    currency = table.Column<string>(type: "character(3)", fixedLength: true, maxLength: 3, nullable: false),
                    monthly_minor = table.Column<long>(type: "bigint", nullable: false),
                    annual_minor = table.Column<long>(type: "bigint", nullable: false),
                    included_businesses = table.Column<int>(type: "integer", nullable: false),
                    included_branches = table.Column<int>(type: "integer", nullable: false),
                    terminals_per_branch = table.Column<int>(type: "integer", nullable: false),
                    waiter_phones_per_branch = table.Column<int>(type: "integer", nullable: false),
                    max_businesses = table.Column<int>(type: "integer", nullable: false),
                    max_branches = table.Column<int>(type: "integer", nullable: false),
                    extra_business_monthly_minor = table.Column<long>(type: "bigint", nullable: false),
                    extra_branch_monthly_minor = table.Column<long>(type: "bigint", nullable: false),
                    extra_terminal_monthly_minor = table.Column<long>(type: "bigint", nullable: false),
                    features = table.Column<string>(type: "jsonb", nullable: false),
                    trial_days = table.Column<int>(type: "integer", nullable: false),
                    payment_grace_days = table.Column<int>(type: "integer", nullable: false),
                    offline_grace_hours = table.Column<int>(type: "integer", nullable: false),
                    warn_days = table.Column<int>(type: "integer", nullable: false),
                    @public = table.Column<bool>(name: "public", type: "boolean", nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_plans", x => x.id);
                    table.CheckConstraint("ck_plans_status", "status IN ('active', 'retired')");
                    table.CheckConstraint("ck_plans_values", "monthly_minor >= 0 AND annual_minor >= 0 AND included_businesses >= 1 AND included_branches >= 1 AND terminals_per_branch >= 1 AND waiter_phones_per_branch >= 0 AND max_businesses >= included_businesses AND max_branches >= included_branches AND extra_business_monthly_minor >= 0 AND extra_branch_monthly_minor >= 0 AND extra_terminal_monthly_minor >= 0 AND trial_days >= 0 AND payment_grace_days BETWEEN 0 AND 60 AND offline_grace_hours BETWEEN 1 AND 2160 AND warn_days BETWEEN 0 AND 60");
                });

            migrationBuilder.CreateTable(
                name: "subscription_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    requested_by = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    interval = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: false),
                    extra_businesses = table.Column<int>(type: "integer", nullable: false),
                    extra_branches = table.Column<int>(type: "integer", nullable: false),
                    extra_terminals_per_branch = table.Column<int>(type: "integer", nullable: false),
                    addons = table.Column<string>(type: "jsonb", nullable: false),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    handled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    handled_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_subscription_requests", x => x.id);
                    table.CheckConstraint("ck_subscription_requests_values", "interval IN ('month', 'year') AND status IN ('open', 'handled', 'cancelled') AND extra_businesses >= 0 AND extra_branches >= 0 AND extra_terminals_per_branch >= 0");
                    table.ForeignKey(
                        name: "fk_subscription_requests_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "terminal_revocations",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    terminal_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_terminal_revocations", x => new { x.branch_id, x.terminal_id });
                    table.ForeignKey(
                        name: "fk_terminal_revocations_branches_organization_id_business_id_b~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "subscriptions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    interval = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    period_start = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    period_end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    extra_businesses = table.Column<int>(type: "integer", nullable: false),
                    extra_branches = table.Column<int>(type: "integer", nullable: false),
                    extra_terminals_per_branch = table.Column<int>(type: "integer", nullable: false),
                    terminals_per_branch_override = table.Column<int>(type: "integer", nullable: true),
                    waiter_phones_per_branch_override = table.Column<int>(type: "integer", nullable: true),
                    payment_grace_days_override = table.Column<int>(type: "integer", nullable: true),
                    offline_grace_hours_override = table.Column<int>(type: "integer", nullable: true),
                    features_override = table.Column<string>(type: "jsonb", nullable: true),
                    suspended_reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    suspended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    cancelled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    license_serial = table.Column<long>(type: "bigint", nullable: false),
                    reminders_sent = table.Column<string>(type: "jsonb", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_subscriptions", x => x.id);
                    table.CheckConstraint("ck_subscriptions_suspended", "(status = 'suspended') = (suspended_at IS NOT NULL)");
                    table.CheckConstraint("ck_subscriptions_values", "interval IN ('month', 'year') AND status IN ('trial', 'active', 'suspended', 'cancelled') AND extra_businesses >= 0 AND extra_branches >= 0 AND extra_terminals_per_branch >= 0 AND period_end > period_start AND license_serial >= 0 AND version >= 1");
                    table.ForeignKey(
                        name: "fk_subscriptions_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_subscriptions_plans_plan_id",
                        column: x => x.plan_id,
                        principalTable: "plans",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "billing_invoices",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    subscription_id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    status = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    currency = table.Column<string>(type: "character(3)", fixedLength: true, maxLength: 3, nullable: false),
                    total_minor = table.Column<long>(type: "bigint", nullable: false),
                    plan_code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    interval = table.Column<string>(type: "character varying(5)", maxLength: 5, nullable: true),
                    period_start = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    period_end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    provider = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    provider_reference = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    issued_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    due_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    paid_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    voided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    issued_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_billing_invoices", x => x.id);
                    table.CheckConstraint("ck_billing_invoices_paid", "(status = 'paid') = (paid_at IS NOT NULL) AND (status = 'void') = (voided_at IS NOT NULL)");
                    table.CheckConstraint("ck_billing_invoices_values", "total_minor >= 0 AND number >= 1 AND kind IN ('period', 'addons', 'adjustment') AND status IN ('issued', 'paid', 'void')");
                    table.ForeignKey(
                        name: "fk_billing_invoices_subscriptions_subscription_id",
                        column: x => x.subscription_id,
                        principalTable: "subscriptions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "subscription_addons",
                columns: table => new
                {
                    subscription_id = table.Column<Guid>(type: "uuid", nullable: false),
                    addon_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    quantity = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_subscription_addons", x => new { x.subscription_id, x.addon_id });
                    table.CheckConstraint("ck_subscription_addons_quantity", "quantity >= 0");
                    table.ForeignKey(
                        name: "fk_subscription_addons_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_subscription_addons_plan_addons_addon_id",
                        column: x => x.addon_id,
                        principalTable: "plan_addons",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_subscription_addons_subscriptions_subscription_id",
                        column: x => x.subscription_id,
                        principalTable: "subscriptions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "subscription_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    subscription_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    kind = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    actor = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    details = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_subscription_events", x => x.id);
                    table.ForeignKey(
                        name: "fk_subscription_events_subscriptions_subscription_id",
                        column: x => x.subscription_id,
                        principalTable: "subscriptions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "billing_invoice_lines",
                columns: table => new
                {
                    invoice_id = table.Column<Guid>(type: "uuid", nullable: false),
                    line_no = table.Column<int>(type: "integer", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    label = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    quantity = table.Column<int>(type: "integer", nullable: false),
                    unit_minor = table.Column<long>(type: "bigint", nullable: false),
                    total_minor = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_billing_invoice_lines", x => new { x.invoice_id, x.line_no });
                    table.CheckConstraint("ck_billing_invoice_lines_values", "quantity >= 1 AND unit_minor >= 0 AND total_minor = quantity * unit_minor");
                    table.ForeignKey(
                        name: "fk_billing_invoice_lines_billing_invoices_invoice_id",
                        column: x => x.invoice_id,
                        principalTable: "billing_invoices",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "billing_payments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    invoice_id = table.Column<Guid>(type: "uuid", nullable: false),
                    amount_minor = table.Column<long>(type: "bigint", nullable: false),
                    method = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    reference = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    provider = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    confirmed_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    confirmed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_billing_payments", x => x.id);
                    table.CheckConstraint("ck_billing_payments_values", "amount_minor > 0 AND method IN ('transfer', 'cash', 'cheque', 'card_terminal')");
                    table.ForeignKey(
                        name: "fk_billing_payments_billing_invoices_invoice_id",
                        column: x => x.invoice_id,
                        principalTable: "billing_invoices",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_kind",
                table: "notifications",
                sql: "kind IN ('stock_low', 'stock_out', 'billing')");

            migrationBuilder.CreateIndex(
                name: "ix_billing_invoices_organization_id_number",
                table: "billing_invoices",
                columns: new[] { "organization_id", "number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_billing_invoices_subscription_id",
                table: "billing_invoices",
                column: "subscription_id");

            migrationBuilder.CreateIndex(
                name: "ix_billing_payments_invoice_id",
                table: "billing_payments",
                column: "invoice_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_license_issues_organization_id_issued_at",
                table: "license_issues",
                columns: new[] { "organization_id", "issued_at" });

            migrationBuilder.CreateIndex(
                name: "ix_plan_addons_code",
                table: "plan_addons",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_plans_code",
                table: "plans",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_subscription_addons_addon_id",
                table: "subscription_addons",
                column: "addon_id");

            migrationBuilder.CreateIndex(
                name: "ix_subscription_addons_organization_id",
                table: "subscription_addons",
                column: "organization_id");

            migrationBuilder.CreateIndex(
                name: "ix_subscription_events_organization_id_at",
                table: "subscription_events",
                columns: new[] { "organization_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_subscription_events_subscription_id",
                table: "subscription_events",
                column: "subscription_id");

            migrationBuilder.CreateIndex(
                name: "ix_subscription_requests_organization_id_created_at",
                table: "subscription_requests",
                columns: new[] { "organization_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_subscriptions_organization_id",
                table: "subscriptions",
                column: "organization_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_subscriptions_plan_id",
                table: "subscriptions",
                column: "plan_id");

            migrationBuilder.CreateIndex(
                name: "ix_terminal_revocations_organization_id_business_id_branch_id",
                table: "terminal_revocations",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            // Phase 2.5 (doc 30): subscriptions and billing belong to their organization (RLS); plans, add-ons and license keys are platform data.
            migrationBuilder.Sql("""
                ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON subscriptions
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE subscription_addons ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON subscription_addons
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON billing_invoices
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE billing_invoice_lines ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON billing_invoice_lines
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE billing_payments ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON billing_payments
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE subscription_events ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON subscription_events
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE subscription_requests ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON subscription_requests
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE terminal_revocations ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON terminal_revocations
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE license_issues ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON license_issues
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                """);

            // The renewal worker's list of organizations to check: ids only, without reading any tenant row (like app_gateway_credential).
            migrationBuilder.Sql("""
                CREATE FUNCTION app_billing_due() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
                  SELECT organization_id FROM subscriptions WHERE period_end < now() + interval '15 days' AND period_end > now() - interval '60 days';
                $$;
                REVOKE ALL ON FUNCTION app_billing_due() FROM PUBLIC;
                """);

            // The initial catalog of plans and add-ons (TND, millimes), managed afterwards with the platform CLI (plan-set, addon-set).
            migrationBuilder.Sql("""
                INSERT INTO plans (id, code, name, description, currency, monthly_minor, annual_minor, included_businesses, included_branches, terminals_per_branch,
                  waiter_phones_per_branch, max_businesses, max_branches, extra_business_monthly_minor, extra_branch_monthly_minor, extra_terminal_monthly_minor,
                  features, trial_days, payment_grace_days, offline_grace_hours, warn_days, public, status, sort_order, version, created_at) VALUES
                ('0193a5a0-0000-7000-8000-000000000001', 'essai', 'Essai', 'Toutes les fonctionnalités pendant 30 jours, sans engagement.',
                  'TND', 0, 0, 10, 25, 10, 10, 10, 25, 0, 0, 0, '["qr_ordering","stock","waiter_app","kds","exports"]', 30, 0, 168, 7, false, 'active', 0, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000002', 'essentiel', 'Essentiel', 'La caisse pour un café ou un comptoir : ventes, paiements, clôtures, stocks et exports.',
                  'TND', 49000, 490000, 1, 1, 2, 0, 1, 3, 0, 39000, 15000, '["stock","exports"]', 0, 7, 168, 14, true, 'active', 1, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000003', 'pro', 'Pro', 'Le restaurant complet : commande QR, application serveur, écrans cuisine, stocks et exports.',
                  'TND', 89000, 890000, 1, 1, 3, 4, 3, 10, 30000, 69000, 15000, '["qr_ordering","stock","waiter_app","kds","exports"]', 0, 7, 168, 14, true, 'active', 2, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000004', 'multisites', 'Multi-sites', 'Plusieurs entreprises et établissements, tarifs dégressifs par site.',
                  'TND', 249000, 2490000, 3, 5, 5, 8, 20, 100, 25000, 49000, 12000, '["qr_ordering","stock","waiter_app","kds","exports"]', 0, 10, 168, 14, true, 'active', 3, 1, now());
                INSERT INTO plan_addons (id, code, name, description, kind, price_minor, status, sort_order, version, created_at) VALUES
                ('0193a5a0-0000-7000-8000-000000000101', 'installation', 'Installation et formation', 'Mise en service sur site, paramétrage de la carte et formation de l’équipe (une journée).', 'one_time', 150000, 'active', 0, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000102', 'assistance', 'Assistance prioritaire', 'Assistance téléphonique 7 j/7 et intervention à distance prioritaire.', 'monthly', 30000, 'active', 1, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000103', 'pack_caisse', 'Pack caisse tactile', 'Écran tactile 15,6 pouces, tiroir-caisse et support, configurés et livrés.', 'one_time', 1450000, 'active', 2, 1, now()),
                ('0193a5a0-0000-7000-8000-000000000104', 'imprimante', 'Imprimante tickets 80 mm', 'Imprimante thermique réseau, configurée pour la caisse ou la cuisine.', 'one_time', 320000, 'active', 3, 1, now());
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS app_billing_due();");

            migrationBuilder.DropTable(
                name: "billing_invoice_lines");

            migrationBuilder.DropTable(
                name: "billing_payments");

            migrationBuilder.DropTable(
                name: "license_issues");

            migrationBuilder.DropTable(
                name: "license_signing_keys");

            migrationBuilder.DropTable(
                name: "subscription_addons");

            migrationBuilder.DropTable(
                name: "subscription_events");

            migrationBuilder.DropTable(
                name: "subscription_requests");

            migrationBuilder.DropTable(
                name: "terminal_revocations");

            migrationBuilder.DropTable(
                name: "billing_invoices");

            migrationBuilder.DropTable(
                name: "plan_addons");

            migrationBuilder.DropTable(
                name: "subscriptions");

            migrationBuilder.DropTable(
                name: "plans");

            migrationBuilder.DropCheckConstraint(
                name: "ck_notifications_kind",
                table: "notifications");

            migrationBuilder.AddCheckConstraint(
                name: "ck_notifications_kind",
                table: "notifications",
                sql: "kind IN ('stock_low', 'stock_out')");
        }
    }
}
