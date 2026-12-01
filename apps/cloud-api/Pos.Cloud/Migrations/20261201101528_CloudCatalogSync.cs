using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pos.Cloud.Migrations
{
    /// <inheritdoc />
    public partial class CloudCatalogSync : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_catalog_products_price",
                table: "catalog_products");

            migrationBuilder.AddColumn<long>(
                name: "catalog_revision",
                table: "businesses",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddCheckConstraint(
                name: "ck_catalog_products_price",
                table: "catalog_products",
                sql: "price_minor >= 0 AND price_minor <= 1000000000");

            // Doc 19: the revision is maintained by the database, in the writer's transaction, whoever writes. It only grows.
            migrationBuilder.Sql("""
                ALTER TABLE businesses ADD CONSTRAINT ck_businesses_catalog_revision CHECK (catalog_revision >= 0);
                """);
            migrationBuilder.Sql("""
                CREATE FUNCTION app_catalog_bump_revision() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        UPDATE businesses SET catalog_revision = catalog_revision + 1 WHERE organization_id = OLD.organization_id AND id = OLD.business_id;
                    ELSE
                        UPDATE businesses SET catalog_revision = catalog_revision + 1 WHERE organization_id = NEW.organization_id AND id = NEW.business_id;
                    END IF;
                    RETURN NULL;
                END $$;
                """);
            migrationBuilder.Sql("""
                CREATE FUNCTION app_catalog_business_revision() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
                BEGIN
                    IF NEW.catalog_revision < OLD.catalog_revision THEN
                        RAISE EXCEPTION 'catalog revision cannot decrease' USING ERRCODE = 'check_violation';
                    END IF;
                    IF NEW.currency IS DISTINCT FROM OLD.currency THEN
                        NEW.catalog_revision := GREATEST(NEW.catalog_revision, OLD.catalog_revision + 1);
                    END IF;
                    RETURN NEW;
                END $$;
                """);
            migrationBuilder.Sql("""
                REVOKE ALL ON FUNCTION app_catalog_bump_revision() FROM PUBLIC;
                """);
            migrationBuilder.Sql("""
                REVOKE ALL ON FUNCTION app_catalog_business_revision() FROM PUBLIC;
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER catalog_categories_revision AFTER INSERT OR UPDATE OR DELETE ON catalog_categories
                    FOR EACH ROW EXECUTE FUNCTION app_catalog_bump_revision();
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER catalog_products_revision AFTER INSERT OR UPDATE OR DELETE ON catalog_products
                    FOR EACH ROW EXECUTE FUNCTION app_catalog_bump_revision();
                """);
            migrationBuilder.Sql("""
                CREATE TRIGGER businesses_catalog_revision BEFORE UPDATE ON businesses
                    FOR EACH ROW EXECUTE FUNCTION app_catalog_business_revision();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER businesses_catalog_revision ON businesses;
                DROP TRIGGER catalog_products_revision ON catalog_products;
                DROP TRIGGER catalog_categories_revision ON catalog_categories;
                DROP FUNCTION app_catalog_business_revision();
                DROP FUNCTION app_catalog_bump_revision();
                ALTER TABLE businesses DROP CONSTRAINT ck_businesses_catalog_revision;
                """);

            migrationBuilder.DropCheckConstraint(
                name: "ck_catalog_products_price",
                table: "catalog_products");

            migrationBuilder.DropColumn(
                name: "catalog_revision",
                table: "businesses");

            migrationBuilder.AddCheckConstraint(
                name: "ck_catalog_products_price",
                table: "catalog_products",
                sql: "price_minor >= 0 AND price_minor <= 1000000000000");
        }
    }
}
