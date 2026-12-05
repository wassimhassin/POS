using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudDashboard : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "time_zone",
                table: "branches",
                type: "text",
                nullable: false,
                defaultValue: "");

            migrationBuilder.CreateTable(
                name: "branch_terminals",
                columns: table => new
                {
                    branch_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    enrolled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    last_sequence = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_branch_terminals", x => new { x.branch_id, x.id });
                    table.CheckConstraint("ck_branch_terminals_kind", "kind IN ('till', 'waiter')");
                    table.CheckConstraint("ck_branch_terminals_status", "status IN ('active', 'revoked')");
                    table.ForeignKey(
                        name: "fk_branch_terminals_branches_organization_id_business_id_branc~",
                        columns: x => new { x.organization_id, x.business_id, x.branch_id },
                        principalTable: "branches",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_branch_terminals_organization_id_business_id_branch_id",
                table: "branch_terminals",
                columns: new[] { "organization_id", "business_id", "branch_id" });

            // Phase 2.4H (doc 29): the branch terminal registry belongs to its organization (RLS); time zones are validated by the API (IANA ids).
            migrationBuilder.Sql("""
                ALTER TABLE branch_terminals ENABLE ROW LEVEL SECURITY;
                CREATE POLICY tenant_isolation ON branch_terminals
                  USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "branch_terminals");

            migrationBuilder.DropColumn(
                name: "time_zone",
                table: "branches");
        }
    }
}
