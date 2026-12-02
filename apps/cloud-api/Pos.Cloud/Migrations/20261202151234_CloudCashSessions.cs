using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudCashSessions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "cash_session_id",
                table: "order_refunds",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "cash_session_id",
                table: "order_payments",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "cash_sessions",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    version = table.Column<long>(type: "bigint", nullable: false),
                    terminal_id = table.Column<Guid>(type: "uuid", nullable: false),
                    float_minor = table.Column<long>(type: "bigint", nullable: false),
                    open_note = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    opened_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    opened_by_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    opened_by_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    closed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    closed_by_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    closed_by_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    expected_minor = table.Column<long>(type: "bigint", nullable: true),
                    counted_minor = table.Column<long>(type: "bigint", nullable: true),
                    diff_reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    approved_by_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    approved_by_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    report = table.Column<string>(type: "jsonb", nullable: true),
                    last_sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_cash_sessions", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_cash_sessions_closed", "(status = 'closed') = (closed_at IS NOT NULL AND expected_minor IS NOT NULL AND counted_minor IS NOT NULL AND report IS NOT NULL)");
                    table.CheckConstraint("ck_cash_sessions_reason", "(counted_minor IS NULL OR counted_minor = expected_minor) OR diff_reason IS NOT NULL");
                    table.CheckConstraint("ck_cash_sessions_status", "status IN ('open', 'closed') AND version >= 1 AND number >= 1 AND float_minor >= 0");
                    table.ForeignKey(
                        name: "fk_cash_sessions_branches_organization_id_business_id_branch_id",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "cash_counts",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    mode = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    counts = table.Column<string>(type: "jsonb", nullable: true),
                    counted_minor = table.Column<long>(type: "bigint", nullable: false),
                    expected_minor = table.Column<long>(type: "bigint", nullable: false),
                    operator_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    operator_name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
                    terminal_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_cash_counts", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_cash_counts_mode", "(mode = 'denom') = (counts IS NOT NULL)");
                    table.CheckConstraint("ck_cash_counts_values", "counted_minor >= 0 AND seq >= 1 AND mode IN ('denom', 'manual')");
                    table.ForeignKey(
                        name: "fk_cash_counts_cash_sessions_branch_id_session_id",
                        columns: x => new { x.branch_id, x.session_id },
                        principalTable: "cash_sessions",
                        principalColumns: new[] { "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "cash_movements",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<int>(type: "integer", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    amount_minor = table.Column<long>(type: "bigint", nullable: false),
                    reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    note = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: true),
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
                    table.PrimaryKey("pk_cash_movements", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_cash_movements_amount", "amount_minor > 0 AND kind IN ('in', 'out') AND seq >= 1");
                    table.CheckConstraint("ck_cash_movements_reason", "length(reason) BETWEEN 1 AND 200");
                    table.ForeignKey(
                        name: "fk_cash_movements_cash_sessions_branch_id_session_id",
                        columns: x => new { x.branch_id, x.session_id },
                        principalTable: "cash_sessions",
                        principalColumns: new[] { "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_cash_counts_branch_id_session_id_seq",
                table: "cash_counts",
                columns: new[] { "branch_id", "session_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_cash_movements_branch_id_session_id_seq",
                table: "cash_movements",
                columns: new[] { "branch_id", "session_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_cash_sessions_branch_id_number",
                table: "cash_sessions",
                columns: new[] { "branch_id", "number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_cash_sessions_organization_id_business_id_branch_id_opened_~",
                table: "cash_sessions",
                columns: new[] { "organization_id", "business_id", "branch_id", "opened_at" });

            // Phase 2.4B (doc 23): sessions belong to their organization; movements and counts are visible exactly when their
            // session is (as order lines, doc 15).
            migrationBuilder.Sql("""
                ALTER TABLE cash_sessions ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON cash_sessions
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                """);
            foreach (var table in new[] { "cash_movements", "cash_counts" })
            {
                migrationBuilder.Sql($"""
                    ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
                    CREATE POLICY tenant_isolation ON {table}
                      USING (EXISTS (SELECT 1 FROM cash_sessions s WHERE s.branch_id = {table}.branch_id AND s.id = {table}.session_id))
                      WITH CHECK (EXISTS (SELECT 1 FROM cash_sessions s WHERE s.branch_id = {table}.branch_id AND s.id = {table}.session_id));
                    """);
            }

            // Movements and counts are immutable; a session keeps its identity, is never deleted and is final once closed.
            migrationBuilder.Sql("""
                CREATE TRIGGER cash_movements_immutable BEFORE UPDATE OR DELETE ON cash_movements FOR EACH ROW EXECUTE FUNCTION app_financial_record_immutable();
                CREATE TRIGGER cash_counts_immutable BEFORE UPDATE OR DELETE ON cash_counts FOR EACH ROW EXECUTE FUNCTION app_financial_record_immutable();
                CREATE FUNCTION app_cash_session_guard() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF TG_OP = 'DELETE' OR OLD.status = 'closed'
                       OR NEW.organization_id <> OLD.organization_id OR NEW.business_id <> OLD.business_id OR NEW.branch_id <> OLD.branch_id
                       OR NEW.id <> OLD.id OR NEW.number <> OLD.number OR NEW.terminal_id <> OLD.terminal_id
                       OR NEW.float_minor <> OLD.float_minor OR NEW.opened_at <> OLD.opened_at OR NEW.version < OLD.version THEN
                        RAISE EXCEPTION 'cash sessions are final once closed and keep their identity (%)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
                    END IF;
                    RETURN NEW;
                END;
                $$;
                REVOKE ALL ON FUNCTION app_cash_session_guard() FROM PUBLIC;
                CREATE TRIGGER cash_sessions_guard BEFORE UPDATE OR DELETE ON cash_sessions FOR EACH ROW EXECUTE FUNCTION app_cash_session_guard();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER cash_sessions_guard ON cash_sessions;
                DROP TRIGGER cash_movements_immutable ON cash_movements;
                DROP TRIGGER cash_counts_immutable ON cash_counts;
                DROP FUNCTION app_cash_session_guard();
                """);

            migrationBuilder.DropTable(
                name: "cash_counts");

            migrationBuilder.DropTable(
                name: "cash_movements");

            migrationBuilder.DropTable(
                name: "cash_sessions");

            migrationBuilder.DropColumn(
                name: "cash_session_id",
                table: "order_refunds");

            migrationBuilder.DropColumn(
                name: "cash_session_id",
                table: "order_payments");
        }
    }
}
