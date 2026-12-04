using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudStock : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members");

            migrationBuilder.CreateTable(
                name: "branch_stock_items",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    tracked = table.Column<bool>(type: "boolean", nullable: false),
                    quantity = table.Column<int>(type: "integer", nullable: false),
                    threshold = table.Column<int>(type: "integer", nullable: false),
                    unit = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    reserved = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_branch_stock_items", x => new { x.branch_id, x.product_id });
                    table.CheckConstraint("ck_branch_stock_items_values", "quantity >= 0 AND threshold >= 0 AND reserved >= 0");
                    table.ForeignKey(
                        name: "fk_branch_stock_items_branches_organization_id_business_id_bra~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "branch_stock_states",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    block_oversell = table.Column<bool>(type: "boolean", nullable: false),
                    command_seq = table.Column<long>(type: "bigint", nullable: false),
                    reported_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    pulled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_branch_stock_states", x => x.branch_id);
                    table.CheckConstraint("ck_branch_stock_states_seq", "command_seq >= 0");
                    table.ForeignKey(
                        name: "fk_branch_stock_states_branches_organization_id_business_id_br~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "notification_preferences",
                columns: table => new
                {
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    stock_email = table.Column<bool>(type: "boolean", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_notification_preferences", x => new { x.organization_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_notification_preferences_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "notifications",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: true),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    product_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    title = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    body = table.Column<string>(type: "character varying(400)", maxLength: 400, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    emailed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_notifications", x => x.id);
                    table.CheckConstraint("ck_notifications_kind", "kind IN ('stock_low', 'stock_out')");
                    table.ForeignKey(
                        name: "fk_notifications_organizations_organization_id",
                        column: x => x.organization_id,
                        principalTable: "organizations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_commands",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    error = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    resolved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_commands", x => x.id);
                    table.CheckConstraint("ck_stock_commands_kind", "kind IN ('move', 'settings', 'policy', 'count')");
                    table.CheckConstraint("ck_stock_commands_status", "status IN ('pending', 'applied', 'refused')");
                    table.ForeignKey(
                        name: "fk_stock_commands_branches_organization_id_business_id_branch_~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "stock_movements",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    product_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    kind = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    delta = table.Column<int>(type: "integer", nullable: false),
                    previous = table.Column<int>(type: "integer", nullable: false),
                    next = table.Column<int>(type: "integer", nullable: false),
                    reason = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    note = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    by_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    approved_by_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    reference = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    order_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    command_id = table.Column<Guid>(type: "uuid", nullable: true),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_stock_movements", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_stock_movements_kind", "kind IN ('in', 'out', 'adj', 'sale', 'inv')");
                    table.CheckConstraint("ck_stock_movements_math", "previous >= 0 AND next >= 0 AND next = previous + delta");
                    table.ForeignKey(
                        name: "fk_stock_movements_branches_organization_id_business_id_branch~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "notification_reads",
                columns: table => new
                {
                    notification_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    read_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_notification_reads", x => new { x.notification_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_notification_reads_notifications_notification_id",
                        column: x => x.notification_id,
                        principalTable: "notifications",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members",
                sql: "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports', 'terminals', 'stock.adjust']::text[]");

            migrationBuilder.CreateIndex(
                name: "ix_branch_stock_items_organization_id_business_id_branch_id",
                table: "branch_stock_items",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_branch_stock_states_organization_id_business_id_branch_id",
                table: "branch_stock_states",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_notifications_organization_id_created_at",
                table: "notifications",
                columns: new[] { "organization_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_commands_branch_id_seq",
                table: "stock_commands",
                columns: new[] { "branch_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stock_commands_organization_id_business_id_branch_id",
                table: "stock_commands",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_movements_branch_id_at",
                table: "stock_movements",
                columns: new[] { "branch_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_movements_business_id_product_id_at",
                table: "stock_movements",
                columns: new[] { "business_id", "product_id", "at" });

            migrationBuilder.CreateIndex(
                name: "ix_stock_movements_organization_id_business_id_branch_id",
                table: "stock_movements",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            // Phase 2.4G (doc 28): stock and notification tables belong to their organization (RLS); the ledger is append-only.
            migrationBuilder.Sql("""
                ALTER TABLE branch_stock_items ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON branch_stock_items
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE branch_stock_states ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON branch_stock_states
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON stock_movements
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE stock_commands ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON stock_commands
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON notifications
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE notification_reads ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON notification_reads
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON notification_preferences
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());

                CREATE FUNCTION app_stock_ledger_guard() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    RAISE EXCEPTION 'the stock ledger is append-only' USING ERRCODE = 'integrity_constraint_violation';
                END;
                $$;
                REVOKE ALL ON FUNCTION app_stock_ledger_guard() FROM PUBLIC;
                CREATE TRIGGER stock_movements_immutable BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION app_stock_ledger_guard();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER stock_movements_immutable ON stock_movements;
                DROP FUNCTION app_stock_ledger_guard();
                """);

            migrationBuilder.DropTable(
                name: "branch_stock_items");

            migrationBuilder.DropTable(
                name: "branch_stock_states");

            migrationBuilder.DropTable(
                name: "notification_preferences");

            migrationBuilder.DropTable(
                name: "notification_reads");

            migrationBuilder.DropTable(
                name: "stock_commands");

            migrationBuilder.DropTable(
                name: "stock_movements");

            migrationBuilder.DropTable(
                name: "notifications");

            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members",
                sql: "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports', 'terminals']::text[]");
        }
    }
}
