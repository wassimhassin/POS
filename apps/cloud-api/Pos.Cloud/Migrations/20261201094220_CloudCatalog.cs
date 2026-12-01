using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudCatalog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "currency",
                table: "businesses",
                type: "character(3)",
                fixedLength: true,
                maxLength: 3,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "catalog_categories",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    archived_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_catalog_categories", x => x.id);
                    table.UniqueConstraint("ak_catalog_categories_organization_id_business_id_id", x => new { x.organization_id, x.business_id, x.id });
                    table.CheckConstraint("ck_catalog_categories_sort", "sort_order >= 0");
                    table.ForeignKey(
                        name: "fk_catalog_categories_businesses_organization_id_business_id",
                        columns: x => new { x.organization_id, x.business_id },
                        principalTable: "businesses",
                        principalColumns: new[] { "organization_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "catalog_products",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    business_id = table.Column<Guid>(type: "uuid", nullable: false),
                    category_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    description = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    sku = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    price_minor = table.Column<long>(type: "bigint", nullable: false),
                    currency = table.Column<string>(type: "character(3)", fixedLength: true, maxLength: 3, nullable: false),
                    destination = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    archived_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_catalog_products", x => x.id);
                    table.CheckConstraint("ck_catalog_products_currency", "currency ~ '^[A-Z]{3}$'");
                    table.CheckConstraint("ck_catalog_products_destination", "destination IN ('cuisine', 'bar', 'comptoir')");
                    table.CheckConstraint("ck_catalog_products_price", "price_minor >= 0 AND price_minor <= 1000000000000");
                    table.CheckConstraint("ck_catalog_products_sort", "sort_order >= 0");
                    table.ForeignKey(
                        name: "fk_catalog_products_catalog_categories_organization_id_busines~",
                        columns: x => new { x.organization_id, x.business_id, x.category_id },
                        principalTable: "catalog_categories",
                        principalColumns: new[] { "organization_id", "business_id", "id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_businesses_currency",
                table: "businesses",
                sql: "currency IS NULL OR currency ~ '^[A-Z]{3}$'");

            migrationBuilder.CreateIndex(
                name: "ix_catalog_products_organization_id_business_id_category_id",
                table: "catalog_products",
                columns: new[] { "organization_id", "business_id", "category_id" });

            // Currency integrity (doc 18 §3): a product's currency must equal its business's currency, so the business
            // currency cannot change while a product references it (ON UPDATE RESTRICT). NULL currencies match nothing.
            migrationBuilder.Sql("""
                ALTER TABLE businesses ADD CONSTRAINT ak_businesses_organization_id_id_currency UNIQUE (organization_id, id, currency);
                ALTER TABLE catalog_products ADD CONSTRAINT fk_catalog_products_business_currency
                  FOREIGN KEY (organization_id, business_id, currency) REFERENCES businesses (organization_id, id, currency)
                  ON UPDATE RESTRICT ON DELETE RESTRICT;
                """);

            // Uniqueness in the database (doc 18 §4), archived rows included: names case-insensitive per sibling set, SKU per
            // business when present. The service checks first (Unicode case folding); these indexes are the backstop.
            migrationBuilder.Sql("""
                CREATE UNIQUE INDEX ux_catalog_categories_name ON catalog_categories (organization_id, business_id, lower(name));
                CREATE UNIQUE INDEX ux_catalog_products_name ON catalog_products (organization_id, business_id, category_id, lower(name));
                CREATE UNIQUE INDEX ux_catalog_products_sku ON catalog_products (organization_id, business_id, lower(sku)) WHERE sku IS NOT NULL;
                """);

            // Row-level security, as every organization-owned table (doc 15).
            foreach (var table in new[] { "catalog_categories", "catalog_products" })
            {
                migrationBuilder.Sql($"""
                    ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;
                    CREATE POLICY tenant_isolation ON {table}
                      USING (organization_id = app_current_organization()) WITH CHECK (organization_id = app_current_organization());
                    """);
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE catalog_products DROP CONSTRAINT fk_catalog_products_business_currency; ALTER TABLE businesses DROP CONSTRAINT ak_businesses_organization_id_id_currency;");

            migrationBuilder.DropTable(
                name: "catalog_products");

            migrationBuilder.DropTable(
                name: "catalog_categories");

            migrationBuilder.DropCheckConstraint(
                name: "ck_businesses_currency",
                table: "businesses");

            migrationBuilder.DropColumn(
                name: "currency",
                table: "businesses");
        }
    }
}
