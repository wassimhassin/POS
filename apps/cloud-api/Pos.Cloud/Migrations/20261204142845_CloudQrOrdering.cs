using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudQrOrdering : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "is_available",
                table: "catalog_products",
                type: "boolean",
                nullable: false,
                defaultValue: true); // existing products stay "En vente"

            migrationBuilder.AddColumn<bool>(
                name: "qr_enabled",
                table: "catalog_products",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "branch_qr_settings",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    enabled = table.Column<bool>(type: "boolean", nullable: false),
                    mode = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    inbox_seq = table.Column<long>(type: "bigint", nullable: false),
                    delivered_seq = table.Column<long>(type: "bigint", nullable: false),
                    gateway_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    table_orders = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_branch_qr_settings", x => x.branch_id);
                    table.CheckConstraint("ck_branch_qr_settings_mode", "mode IN ('approval', 'auto') AND inbox_seq >= 0 AND delivered_seq >= 0");
                    table.ForeignKey(
                        name: "fk_branch_qr_settings_branches_organization_id_business_id_bra~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "qr_table_codes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    table_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    code_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    sealed_code = table.Column<byte[]>(type: "bytea", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_qr_table_codes", x => x.id);
                    table.UniqueConstraint("ak_qr_table_codes_organization_id_business_id_branch_id_id", x => new { x.organization_id, x.business_id, x.branch_id, x.id });
                    table.ForeignKey(
                        name: "fk_qr_table_codes_branches_organization_id_business_id_branch_~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "qr_sessions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    table_code_id = table.Column<Guid>(type: "uuid", nullable: false),
                    table_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    token_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    order_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ended_reason = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_qr_sessions", x => x.id);
                    table.UniqueConstraint("ak_qr_sessions_organization_id_business_id_branch_id_id", x => new { x.organization_id, x.business_id, x.branch_id, x.id });
                    table.ForeignKey(
                        name: "fk_qr_sessions_branches_organization_id_business_id_branch_id",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_qr_sessions_qr_table_codes_organization_id_business_id_bran~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id, x.table_code_id },
                        principalTable: "qr_table_codes",
                        principalColumns: new[] { "organization_id", "business_id", "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "qr_submissions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    operation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    request_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false),
                    table_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    table_number = table.Column<int>(type: "integer", nullable: true),
                    customer_name = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    lines = table.Column<string>(type: "jsonb", nullable: false),
                    total_minor = table.Column<long>(type: "bigint", nullable: false),
                    currency = table.Column<string>(type: "character(3)", fixedLength: true, maxLength: 3, nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    gateway_version = table.Column<long>(type: "bigint", nullable: false),
                    reason = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    order_id = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: true),
                    order_number = table.Column<int>(type: "integer", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    delivered_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_qr_submissions", x => x.id);
                    table.CheckConstraint("ck_qr_submissions_amounts", "total_minor >= 0 AND seq >= 1 AND gateway_version >= 0");
                    table.CheckConstraint("ck_qr_submissions_status", "status IN ('sent', 'expired', 'received', 'accepted', 'rejected', 'preparing', 'ready', 'served', 'cancelled')");
                    table.ForeignKey(
                        name: "fk_qr_submissions_branches_organization_id_business_id_branch_~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_qr_submissions_qr_sessions_organization_id_business_id_bran~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id, x.session_id },
                        principalTable: "qr_sessions",
                        principalColumns: new[] { "organization_id", "business_id", "branch_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_branch_qr_settings_organization_id_business_id_branch_id",
                table: "branch_qr_settings",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            migrationBuilder.CreateIndex(
                name: "ix_qr_sessions_branch_id_table_id",
                table: "qr_sessions",
                columns: new[] { "branch_id", "table_id" },
                filter: "ended_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_qr_sessions_organization_id_business_id_branch_id_table_cod~",
                table: "qr_sessions",
                columns: new[] { "organization_id", "business_id", "branch_id", "table_code_id" });

            migrationBuilder.CreateIndex(
                name: "ix_qr_sessions_token_hash",
                table: "qr_sessions",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_qr_submissions_branch_id_seq",
                table: "qr_submissions",
                columns: new[] { "branch_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_qr_submissions_organization_id_business_id_branch_id_sessio~",
                table: "qr_submissions",
                columns: new[] { "organization_id", "business_id", "branch_id", "session_id" });

            migrationBuilder.CreateIndex(
                name: "ix_qr_submissions_session_id_operation_id",
                table: "qr_submissions",
                columns: new[] { "session_id", "operation_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_qr_table_codes_branch_id_table_id",
                table: "qr_table_codes",
                columns: new[] { "branch_id", "table_id" },
                unique: true,
                filter: "revoked_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_qr_table_codes_code_hash",
                table: "qr_table_codes",
                column: "code_hash",
                unique: true);

            // Phase 2.4F (doc 27): the QR tables belong to their organization (RLS); public scans and customer sessions are
            // resolved by hash through SECURITY DEFINER lookups before the tenant is known (one row, never the stored values).
            migrationBuilder.Sql("""
                ALTER TABLE branch_qr_settings ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON branch_qr_settings
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE qr_table_codes ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON qr_table_codes
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE qr_sessions ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON qr_sessions
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                ALTER TABLE qr_submissions ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON qr_submissions
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());

                CREATE FUNCTION app_qr_code(p_code_hash text)
                RETURNS TABLE (organization_id uuid, business_id uuid, branch_id uuid, id uuid, table_id text)
                LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
                AS $$ SELECT c.organization_id, c.business_id, c.branch_id, c.id, c.table_id::text FROM public.qr_table_codes c
                      WHERE c.code_hash = p_code_hash AND c.revoked_at IS NULL $$;
                CREATE FUNCTION app_qr_session(p_token_hash text)
                RETURNS TABLE (organization_id uuid, business_id uuid, branch_id uuid, id uuid)
                LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
                AS $$ SELECT s.organization_id, s.business_id, s.branch_id, s.id FROM public.qr_sessions s
                      WHERE s.token_hash = p_token_hash AND s.ended_at IS NULL $$;
                REVOKE ALL ON FUNCTION app_qr_code(text) FROM PUBLIC;
                REVOKE ALL ON FUNCTION app_qr_session(text) FROM PUBLIC;

                -- What a customer submitted never changes: only its status (and the gateway's answer) moves.
                CREATE FUNCTION app_qr_submission_guard() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF NEW.lines IS DISTINCT FROM OLD.lines OR NEW.total_minor <> OLD.total_minor OR NEW.seq <> OLD.seq
                       OR NEW.session_id <> OLD.session_id OR NEW.operation_id <> OLD.operation_id OR NEW.request_hash <> OLD.request_hash
                       OR NEW.table_id <> OLD.table_id OR NEW.currency <> OLD.currency OR NEW.customer_name IS DISTINCT FROM OLD.customer_name THEN
                        RAISE EXCEPTION 'a QR submission is immutable' USING ERRCODE = 'integrity_constraint_violation';
                    END IF;
                    RETURN NEW;
                END;
                $$;
                REVOKE ALL ON FUNCTION app_qr_submission_guard() FROM PUBLIC;
                CREATE TRIGGER qr_submissions_immutable BEFORE UPDATE ON qr_submissions FOR EACH ROW EXECUTE FUNCTION app_qr_submission_guard();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER qr_submissions_immutable ON qr_submissions;
                DROP FUNCTION app_qr_submission_guard();
                DROP FUNCTION app_qr_session(text);
                DROP FUNCTION app_qr_code(text);
                """);

            migrationBuilder.DropTable(
                name: "branch_qr_settings");

            migrationBuilder.DropTable(
                name: "qr_submissions");

            migrationBuilder.DropTable(
                name: "qr_sessions");

            migrationBuilder.DropTable(
                name: "qr_table_codes");

            migrationBuilder.DropColumn(
                name: "is_available",
                table: "catalog_products");

            migrationBuilder.DropColumn(
                name: "qr_enabled",
                table: "catalog_products");
        }
    }
}
