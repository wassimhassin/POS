using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudStaff : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.AddColumn<string>(
                name: "cancel_approved_by_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "cancel_approved_by_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "cancel_reason",
                table: "orders",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "cancelled_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "cancelled_by_operator_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "cancelled_by_operator_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "created_by_operator_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "created_by_operator_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "submitted_by_operator_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "submitted_by_operator_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<byte[]>(
                name: "staff_pin_key",
                table: "businesses",
                type: "bytea",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "staff_pin_key_id",
                table: "businesses",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "staff_revision",
                table: "businesses",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "staff_members",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    display_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    role = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    permissions = table.Column<string[]>(type: "text[]", nullable: false),
                    pin_verifier = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    pin_set_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    deactivated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_staff_members", x => x.id);
                    table.UniqueConstraint("ak_staff_members_organization_id_business_id_id", x => new { x.organization_id, x.business_id, x.id });
                    table.CheckConstraint("ck_staff_members_permissions", "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports']::text[]");
                    table.CheckConstraint("ck_staff_members_pin_verifier", "pin_verifier IS NULL OR pin_verifier ~ '^[0-9A-F]{64}$'");
                    table.CheckConstraint("ck_staff_members_role", "role IN ('caissier', 'serveur', 'manager')");
                    table.ForeignKey(
                        name: "fk_staff_members_businesses_organization_id_business_id",
                        columns: x => new { x.organization_id, x.business_id },
                        principalTable: "businesses",
                        principalColumns: new[] { "organization_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "staff_branch_assignments",
                columns: table => new
                {
                    staff_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_staff_branch_assignments", x => new { x.staff_id, x.branch_id });
                    table.ForeignKey(
                        name: "fk_staff_branch_assignments_branches_organization_id_business_~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_staff_branch_assignments_staff_members_organization_id_busi~",
                        columns: x => new { x.organization_id, x.business_id, x.staff_id },
                        principalTable: "staff_members",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_cancelled",
                table: "orders",
                sql: "(status = 'cancelled') = (cancelled_at IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted', 'cancelled')");

            migrationBuilder.CreateIndex(
                name: "ix_staff_branch_assignments_organization_id_business_id_branch~",
                table: "staff_branch_assignments",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_staff_branch_assignments_organization_id_business_id_staff_~",
                table: "staff_branch_assignments",
                columns: new[] { "organization_id", "business_id", "staff_id" });

            migrationBuilder.CreateIndex(
                name: "ux_staff_members_pin",
                table: "staff_members",
                columns: new[] { "organization_id", "business_id", "pin_verifier" },
                unique: true,
                filter: "pin_verifier IS NOT NULL AND deactivated_at IS NULL");

            // Row-level security, as every organization-owned table (doc 15).
            foreach (var table in new[] { "staff_members", "staff_branch_assignments" })
            {
                migrationBuilder.Sql($"""
                    ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
                    CREATE POLICY tenant_isolation ON {table}
                      USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                    """);
            }

            // Staff revision (doc 20): maintained by the database in the writer's transaction, never decreasing (as the catalog's, doc 19).
            migrationBuilder.Sql("""
                ALTER TABLE businesses ADD CONSTRAINT ck_businesses_staff_revision CHECK (staff_revision >= 0);
                """);
            migrationBuilder.Sql("""
                CREATE FUNCTION app_staff_bump_revision() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        UPDATE businesses SET staff_revision = staff_revision + 1 WHERE organization_id = OLD.organization_id AND id = OLD.business_id;
                    ELSE
                        UPDATE businesses SET staff_revision = staff_revision + 1 WHERE organization_id = NEW.organization_id AND id = NEW.business_id;
                    END IF;
                    RETURN NULL;
                END $$;
                """);
            migrationBuilder.Sql("""
                CREATE FUNCTION app_staff_business_revision() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF NEW.staff_revision < OLD.staff_revision THEN
                        RAISE EXCEPTION 'staff revision cannot decrease' USING ERRCODE = 'check_violation';
                    END IF;
                    RETURN NEW;
                END $$;
                """);
            migrationBuilder.Sql("""
                REVOKE ALL ON FUNCTION app_staff_bump_revision() FROM PUBLIC;
                """);
            migrationBuilder.Sql("""
                REVOKE ALL ON FUNCTION app_staff_business_revision() FROM PUBLIC;
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER staff_members_revision AFTER INSERT OR UPDATE OR DELETE ON staff_members
                    FOR EACH ROW EXECUTE FUNCTION app_staff_bump_revision();
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER staff_branch_assignments_revision AFTER INSERT OR UPDATE OR DELETE ON staff_branch_assignments
                    FOR EACH ROW EXECUTE FUNCTION app_staff_bump_revision();
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER businesses_staff_revision BEFORE UPDATE ON businesses
                    FOR EACH ROW EXECUTE FUNCTION app_staff_business_revision();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER businesses_staff_revision ON businesses;
                DROP TRIGGER staff_branch_assignments_revision ON staff_branch_assignments;
                DROP TRIGGER staff_members_revision ON staff_members;
                DROP FUNCTION app_staff_business_revision();
                DROP FUNCTION app_staff_bump_revision();
                ALTER TABLE businesses DROP CONSTRAINT ck_businesses_staff_revision;
                """);

            migrationBuilder.DropTable(
                name: "staff_branch_assignments");

            migrationBuilder.DropTable(
                name: "staff_members");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_cancelled",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancel_approved_by_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancel_approved_by_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancel_reason",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancelled_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancelled_by_operator_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "cancelled_by_operator_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "created_by_operator_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "created_by_operator_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "submitted_by_operator_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "submitted_by_operator_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "staff_pin_key",
                table: "businesses");

            migrationBuilder.DropColumn(
                name: "staff_pin_key_id",
                table: "businesses");

            migrationBuilder.DropColumn(
                name: "staff_revision",
                table: "businesses");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted')");
        }
    }
}
