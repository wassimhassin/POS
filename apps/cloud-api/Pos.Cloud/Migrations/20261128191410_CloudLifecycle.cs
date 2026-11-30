using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudLifecycle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "archived_at",
                table: "businesses",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "archived_at",
                table: "branches",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "held_sequence",
                table: "branch_sync_states",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "held_since",
                table: "branch_sync_states",
                type: "timestamp with time zone",
                nullable: true);

            // Sibling-name uniqueness at the database level, only if existing data allows it (never renames or deletes).
            migrationBuilder.Sql(NameUniqueness.EnforceSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS ux_branches_name; DROP INDEX IF EXISTS ux_businesses_name;");

            migrationBuilder.DropColumn(
                name: "archived_at",
                table: "businesses");

            migrationBuilder.DropColumn(
                name: "archived_at",
                table: "branches");

            migrationBuilder.DropColumn(
                name: "held_sequence",
                table: "branch_sync_states");

            migrationBuilder.DropColumn(
                name: "held_since",
                table: "branch_sync_states");
        }
    }
}
