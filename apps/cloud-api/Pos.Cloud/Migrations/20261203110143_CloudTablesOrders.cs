using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudTablesOrders : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "bill_requested_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "covers",
                table: "orders",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "customer_name",
                table: "orders",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "discarded_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "merged_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "merged_into_id",
                table: "orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "mode",
                table: "orders",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "counter");

            migrationBuilder.AddColumn<int>(
                name: "rounds",
                table: "orders",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "space_name",
                table: "orders",
                type: "character varying(30)",
                maxLength: 30,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "table_id",
                table: "orders",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "table_number",
                table: "orders",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "sent_quantity",
                table: "order_lines",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "branch_floors",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    layout = table.Column<string>(type: "jsonb", nullable: false),
                    table_count = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_branch_floors", x => x.branch_id);
                    table.CheckConstraint("ck_branch_floors_revision", "revision >= 1 AND table_count >= 0");
                    table.ForeignKey(
                        name: "fk_branch_floors_branches_organization_id_business_id_branch_id",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            // Orders sent before 2.4C sent everything in one round.
            migrationBuilder.Sql("""
                UPDATE order_lines l SET sent_quantity = l.quantity FROM orders o
                WHERE o.branch_id = l.branch_id AND o.id = l.order_id AND o.submitted_at IS NOT NULL;
                UPDATE orders SET rounds = 1 WHERE submitted_at IS NOT NULL;
                """);

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_discarded",
                table: "orders",
                sql: "(status = 'discarded') = (discarded_at IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_merged",
                table: "orders",
                sql: "(status = 'merged') = (merged_at IS NOT NULL AND merged_into_id IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_service",
                table: "orders",
                sql: "mode IN ('dine_in', 'takeaway', 'counter') AND rounds >= 0 AND (covers IS NULL OR covers BETWEEN 1 AND 99) AND (table_id IS NULL OR mode = 'dine_in')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted', 'cancelled', 'paid', 'merged', 'discarded')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_order_lines_sent",
                table: "order_lines",
                sql: "sent_quantity BETWEEN 0 AND quantity");

            migrationBuilder.CreateIndex(
                name: "ix_branch_floors_organization_id_business_id_branch_id",
                table: "branch_floors",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            // Phase 2.4C (doc 24): the floor plan belongs to its organization; merged and released orders are final.
            migrationBuilder.Sql("""
                ALTER TABLE branch_floors ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON branch_floors
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                CREATE FUNCTION app_order_closed_final() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF OLD.status IN ('merged', 'discarded') THEN
                        RAISE EXCEPTION 'merged and released orders are final' USING ERRCODE = 'integrity_constraint_violation';
                    END IF;
                    RETURN NEW;
                END;
                $$;
                REVOKE ALL ON FUNCTION app_order_closed_final() FROM PUBLIC;
                CREATE TRIGGER orders_closed_final BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION app_order_closed_final();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER orders_closed_final ON orders;
                DROP FUNCTION app_order_closed_final();
                """);

            migrationBuilder.DropTable(
                name: "branch_floors");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_discarded",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_merged",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_service",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_order_lines_sent",
                table: "order_lines");

            migrationBuilder.DropColumn(
                name: "bill_requested_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "covers",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "customer_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discarded_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "merged_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "merged_into_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "mode",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "rounds",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "space_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "table_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "table_number",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "sent_quantity",
                table: "order_lines");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted', 'cancelled', 'paid')");
        }
    }
}
