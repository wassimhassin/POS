using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class StaffTerminalsPermission : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members",
                sql: "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports', 'terminals']::text[]");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members");

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_members_permissions",
                table: "staff_members",
                sql: "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports']::text[]");
        }
    }
}
