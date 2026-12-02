using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudPayments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.AddColumn<string>(
                name: "discount_approved_by_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "discount_approved_by_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "discount_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "discount_by_operator_id",
                table: "orders",
                type: "character varying(36)",
                maxLength: 36,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "discount_by_operator_name",
                table: "orders",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "discount_kind",
                table: "orders",
                type: "character varying(10)",
                maxLength: 10,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "discount_minor",
                table: "orders",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<string>(
                name: "discount_reason",
                table: "orders",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "discount_value",
                table: "orders",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "net_minor",
                table: "orders",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "paid_at",
                table: "orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "paid_minor",
                table: "orders",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<long>(
                name: "refunded_minor",
                table: "orders",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<long>(
                name: "split_base_minor",
                table: "orders",
                type: "bigint",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "order_payments",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    method = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    amount_minor = table.Column<long>(type: "bigint", nullable: false),
                    tendered_minor = table.Column<long>(type: "bigint", nullable: false),
                    change_minor = table.Column<long>(type: "bigint", nullable: false),
                    allocation = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: true),
                    part_index = table.Column<int>(type: "integer", nullable: true),
                    part_count = table.Column<int>(type: "integer", nullable: true),
                    items = table.Column<string>(type: "jsonb", nullable: true),
                    label = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    operator_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    operator_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    terminal_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_order_payments", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_order_payments_amounts", "amount_minor > 0 AND change_minor >= 0 AND tendered_minor = amount_minor + change_minor");
                    table.CheckConstraint("ck_order_payments_method", "method IN ('cash', 'card') AND (method = 'cash' OR change_minor = 0)");
                    table.CheckConstraint("ck_order_payments_seq", "seq >= 1");
                    table.ForeignKey(
                        name: "fk_order_payments_orders_branch_id_order_id",
                        columns: x => new { x.branch_id, x.order_id },
                        principalTable: "orders",
                        principalColumns: new[] { "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "order_refunds",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    method = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    amount_minor = table.Column<long>(type: "bigint", nullable: false),
                    reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    operator_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    operator_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    approved_by_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    approved_by_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    terminal_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_order_refunds", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_order_refunds_amount", "amount_minor > 0 AND method IN ('cash', 'card') AND seq >= 1");
                    table.CheckConstraint("ck_order_refunds_reason", "length(reason) BETWEEN 1 AND 200");
                    table.ForeignKey(
                        name: "fk_order_refunds_orders_branch_id_order_id",
                        columns: x => new { x.branch_id, x.order_id },
                        principalTable: "orders",
                        principalColumns: new[] { "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            // Orders synced before 2.4A: no discount, so the net total is the lines' total.
            migrationBuilder.Sql("UPDATE orders SET net_minor = total_minor;");

            // Phase 2.4A (doc 22): payments and refunds are visible exactly when their order is (as order lines, doc 15),
            // and immutable: the database refuses any UPDATE or DELETE, whoever asks.
            foreach (var table in new[] { "order_payments", "order_refunds" })
            {
                migrationBuilder.Sql($"""
                    ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
                    CREATE POLICY tenant_isolation ON {table}
                      USING (EXISTS (SELECT 1 FROM orders o WHERE o.branch_id = {table}.branch_id AND o.id = {table}.order_id))
                      WITH CHECK (EXISTS (SELECT 1 FROM orders o WHERE o.branch_id = {table}.branch_id AND o.id = {table}.order_id));
                    """);
            }

            migrationBuilder.Sql("""
                CREATE FUNCTION app_financial_record_immutable() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    RAISE EXCEPTION 'financial records are immutable (%)', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
                END;
                $$;
                REVOKE ALL ON FUNCTION app_financial_record_immutable() FROM PUBLIC;
                CREATE TRIGGER order_payments_immutable BEFORE UPDATE OR DELETE ON order_payments FOR EACH ROW EXECUTE FUNCTION app_financial_record_immutable();
                CREATE TRIGGER order_refunds_immutable BEFORE UPDATE OR DELETE ON order_refunds FOR EACH ROW EXECUTE FUNCTION app_financial_record_immutable();
                """);

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_discount",
                table: "orders",
                sql: "(discount_kind IS NULL) = (discount_value IS NULL) AND discount_minor >= 0 AND discount_minor <= total_minor AND (discount_kind IS NULL OR discount_kind IN ('pct', 'amount'))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_paid",
                table: "orders",
                sql: "(status = 'paid') = (paid_at IS NOT NULL AND cancelled_at IS NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_settlement",
                table: "orders",
                sql: "net_minor = total_minor - discount_minor AND paid_minor >= 0 AND refunded_minor >= 0 AND refunded_minor <= paid_minor");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted', 'cancelled', 'paid')");

            migrationBuilder.CreateIndex(
                name: "ix_order_payments_branch_id_order_id_seq",
                table: "order_payments",
                columns: new[] { "branch_id", "order_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_order_refunds_branch_id_order_id_seq",
                table: "order_refunds",
                columns: new[] { "branch_id", "order_id", "seq" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER order_payments_immutable ON order_payments;
                DROP TRIGGER order_refunds_immutable ON order_refunds;
                DROP FUNCTION app_financial_record_immutable();
                """);

            migrationBuilder.DropTable(
                name: "order_payments");

            migrationBuilder.DropTable(
                name: "order_refunds");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_discount",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_paid",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_settlement",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_status",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_approved_by_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_approved_by_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_by_operator_id",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_by_operator_name",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_kind",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_minor",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_reason",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "discount_value",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "net_minor",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "paid_at",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "paid_minor",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "refunded_minor",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "split_base_minor",
                table: "orders");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_status",
                table: "orders",
                sql: "status IN ('open', 'submitted', 'cancelled')");
        }
    }
}
