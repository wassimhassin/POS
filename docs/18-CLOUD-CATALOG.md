# 18 — Cloud catalog: categories and products (Phase 2.2A)

Scope: the **backend** of the business catalog, as the Owner Dashboard's "Produits" module will need it:
- categories;
- products with a price, a preparation destination (Cuisine, Bar, Comptoir), an optional SKU and description;
- the business currency;
- archive and restore.

The phase reuses tenancy and RLS (doc 15), RBAC (doc 14), versions and the organization lock (doc 16), and lifecycle and
audit (doc 17). Decisions: ADR-039…042.

**Not in this phase:**
- frontend integration;
- variants and extras;
- per-branch prices and availability;
- photos and taxes;
- inventory;
- importing gateway catalogs;
- **cloud → gateway synchronization** (Phase 2.2B, now delivered: doc 19).

In 2.2A, gateways kept their local catalog unchanged, and the products they publish one way (`branch_products`)
stayed a reporting view. Since 2.2B the cloud is the single writer: a gateway adopts the cloud catalog explicitly and
local edits are refused (doc 19, ADR-043…046).

---

## 1. Ownership and model

A catalog belongs to a **business**, and its branches share it (ADR-039). Every row carries `organization_id` and
`business_id`, and composite foreign keys keep a product in a category of the same business and tenant.

| Table | Columns | Database rules |
|---|---|---|
| `catalog_categories` | id, organization, business, `name` (≤120), `sort_order` (≥0), `version`, created/updated, `archived_at` | FK (organization, business) → businesses; **unique `(organization, business, lower(name))`**; RLS `tenant_isolation` |
| `catalog_products` | id, organization, business, `category_id`, `name` (≤120), `description` (≤500), `sku` (≤64), `price_minor` (0…10¹²), `currency` (char 3), `destination`, `sort_order`, `version`, created/updated, `archived_at` | FK → category (same business); **FK (organization, business, currency) → businesses (organization, id, currency) `ON UPDATE RESTRICT`**; CHECK destination ∈ {cuisine, bar, comptoir}; **unique `(organization, business, category, lower(name))`**; **unique `(organization, business, lower(sku)) WHERE sku IS NOT NULL`**; RLS `tenant_isolation` |
| `businesses` (+) | `currency` (char 3, nullable) | CHECK `^[A-Z]{3}$`; unique `(organization, id, currency)` (target of the product FK) |

Archived rows count for uniqueness: an archived name or SKU stays reserved, and the answer suggests restoring.

## 2. Business currency (configuration, not inferred)

- **Supported currencies** and their decimals: `TND` 3 (millimes; the designs' "DT"), `LYD` 3, `EUR`/`USD`/`MAD`/`DZD` 2.
- **Setting it:** at business creation (`POST …/businesses {name, currency?}`, CLI `business-create --currency`) or
  later with `PUT …/businesses/{id}/currency {currency, expectedVersion}`, where `expectedVersion` is the business
  version. Permission `businesses.manage`. `GET …/currency` returns `{currency, decimals, version}`; `currency` is also
  in `BusinessInfo`.
- **Products need a configured currency:** without one, product creation answers 409 `currency_not_configured`. The
  first product never fixes the currency implicitly.
- **Changing it:** allowed while the business has no product. Afterwards it is refused with 409 `currency_in_use`, by
  the service and by the database: the product foreign key is `ON UPDATE RESTRICT`, so even the schema owner cannot
  change a referenced currency. A product's `currency` therefore always equals its business's.
- **Prices** are integers in minor units (`priceMinor`; 2.500 DT = `2500`), from 0 to 10⁹ (the order-line bound of the
  sync protocol; lowered from a larger limit in 2.2B, doc 19). The cloud never converts or rounds.

## 3. API (`/v1/organizations/{org}/businesses/{businessId}/…`; deny-by-default filter, session with MFA)

| Method and path | Permission | Notes |
|---|---|---|
| `GET …/currency`, `PUT …/currency` | `catalog.read`, `businesses.manage` | §2 |
| `GET …/catalog/categories?includeArchived` | `catalog.read` | Ordered by `sortOrder`, name; includes `activeProducts` |
| `POST …/catalog/categories {name, sortOrder?}` | `catalog.manage` | 201; position defaults to the end |
| `GET …/catalog/categories/{id}` | `catalog.read` | |
| `PATCH …/catalog/categories/{id} {name?, sortOrder?, expectedVersion}` | `catalog.manage` | Omitted fields unchanged |
| `POST …/catalog/categories/{id}/archive`, `…/restore {expectedVersion}` | `catalog.manage` | Archive requires no active product |
| `GET …/catalog/products?categoryId&includeArchived&limit&offset` | `catalog.read` | Page `{items, total, nextOffset}`, limit ≤ 500 (default 200) |
| `POST …/catalog/products {categoryId, name, priceMinor, destination, description?, sku?, sortOrder?}` | `catalog.manage` | 201 |
| `GET …/catalog/products/{id}` | `catalog.read` | |
| `PATCH …/catalog/products/{id} {categoryId?, name?, priceMinor?, destination?, description?, sku?, sortOrder?, expectedVersion}` | `catalog.manage` | Omitted fields unchanged; `""` clears description or SKU |
| `POST …/catalog/products/{id}/archive`, `…/restore {expectedVersion}` | `catalog.manage` | Restore requires an active category |

14 new operations; the OpenAPI document now has 64. `businesses` responses gain `currency` (additive). The
business-create request accepts an optional `currency`: existing clients sending `{name}` are unchanged.

**Validation (400 `invalid_product` / `invalid_currency`, `invalid_name`):**
- names: 1–120 characters, no control characters;
- price: 0…10¹²;
- destination: exactly `cuisine`, `bar` or `comptoir`;
- SKU: letters, digits and `- _ .` (≤64);
- description: ≤500 characters;
- sort position: 0…100000;
- `limit`/`offset`: 1…500 and ≥0;
- the category must exist in the same business.

**Conflicts (409):**
- `version_conflict`: stale `expectedVersion`, checked first.
- `name_taken`: a category name in the business, or a product name in its category; case-insensitive, archived
  included.
- `sku_taken`
- `invalid_state`
- `category_not_empty`
- `category_archived`: create in, move into, edit, or restore a product of an archived category.
- `product_archived`: edit of an archived product.
- `currency_not_configured`, `currency_in_use`
- `business_archived`: any catalog write in an archived business. Reads stay allowed.
- `limit_reached`: 200 categories or 5000 products per business. 5000 is the gateway catalog snapshot bound, so a
  business catalog fits one branch.

**Preparation destination.** Each product has exactly one destination:

| Value | Label (designs) |
|---|---|
| `cuisine` | Cuisine |
| `bar` | Bar |
| `comptoir` | Comptoir |

Branches route to their own printers or stations. Since 2.2B, gateways map destinations to their stations
(`cuisine` → kitchen, `bar` → bar, `comptoir` → counter; doc 19 §3). The designs' default rule (drinks → bar, pastries/desserts → comptoir, others → cuisine) is a UI
suggestion; the API always takes an explicit value.

## 4. Permissions and scopes

| Code | Roles | Scope rule |
|---|---|---|
| `catalog.read` | Owner, Admin, Manager, Viewer | Organization scope: any business. Business or branch scope: that business's catalog (branch staff read the menu they sell). |
| `catalog.manage` | Owner, Admin, Manager | The scope must cover the **whole business**: a branch-scoped manager can read but not edit (403, audited `permission_denied`), because the catalog is shared by every branch. |

Out-of-scope or other-tenant businesses, categories and products answer exactly like nonexistent ones (404).

## 5. Concurrency and integrity

- Every write runs in one tenant transaction (RLS) and takes the organization row lock (`FOR NO KEY UPDATE`, as doc 16).
  It then checks that the business is active, validates, and updates **conditionally on the expected version**.
  Concurrent writes are serialized: of several same-version edits exactly one wins, and duplicate creations yield one
  row.
- Uniqueness is checked by the service (Unicode case-insensitive) and **enforced by the database** (unique indexes
  above). If the database still refuses (a writer outside the service, a race), the API answers 409, never 500.
- Invariants tested under races:
  - no active product in an archived category;
  - every product's currency equals its business's.
- `lower()` follows the database collation (C locale: ASCII folding only), so non-ASCII case variants rely on the
  service check, as in doc 17 §4.

## 6. Historical prices

Recorded sales never depend on the catalog. Order lines are written by the gateway sync with their own
`unit_price_minor`, `line_total_minor` and name (doc 07), and no foreign key or trigger links them to catalog products.
Editing or archiving a product changes future sales only, as the Owner Dashboard states ("Les commandes passées gardent
leur prix d'origine"). Tested: a sale synchronized before a price change keeps its price. Since 2.2B sends the catalog to
branches, the gateway keeps snapshotting the price on each order line (ADR-042, tested end to end in doc 19).

## 7. Audit (ids, versions and changed field names; never names, descriptions or prices)

| Event | Details |
|---|---|
| `business_currency_set` | `business=…;currency=XXX;version=n` |
| `catalog_category_created` / `_updated` / `_archived` / `_restored` | `business=…;category=…[;version=n][;fields=name,sortOrder]` |
| `catalog_product_created` / `_updated` / `_archived` / `_restored` | `business=…;[category=…;]product=…[;version=n][;fields=price,description,…]` |

## 8. Deployment

`Pos.Cloud migrate` (migration `CloudCatalog`: additive, with two new tables, a nullable column, constraints and
policies). Then re-run the runtime grants (doc 15 §5: `GRANT … ON ALL TABLES`) so `pos_app` can use the new tables.
The platform role gets nothing new: its exact-grant check is unchanged. `check-config` verifies RLS on the new tables
(classified as tenant tables). `scripts/ci-deploy-check.ps1` exercises all of this.

## 9. Tests (`CatalogTests`, plus updated `AccessControlTests` permission lists and the `ApiFoundationTests` count)

| Requirement | Test |
|---|---|
| Roles, scopes (branch manager read-only), 404 parity across scopes and tenants, RLS without tenant, audit content | `Catalog_access_follows_roles_scopes_and_tenants` |
| Explicit currency, no implicit lock, change refused once used (service and database), CLI/API creation with currency | `The_business_currency_is_configured_explicitly_and_cannot_drift_from_its_products` |
| Destinations, validation, case-insensitive uniqueness (service and database), versions, moves, paging, historical sale price kept | `Products_are_validated_versioned_unique_and_never_rewrite_recorded_sales` |
| Archive and restore rules, archived business read-only | `Archive_rules_keep_categories_and_products_consistent` |
| Concurrent creations, edits, archive vs create, currency change vs create | `Concurrent_catalog_writes_are_serialized_and_invariants_hold` |

## 10. Limitations and residual risks

1. ~~Not yet on the tills~~: resolved in 2.2B (doc 19). A gateway sells the cloud catalog once it has adopted it.
2. **One organization lock** serializes all catalog writes of an organization (and its structure changes). This is
   ample for owner editing, but bulk imports would need batching.
3. **Offset paging** can skip or repeat an item if the catalog changes between pages (≤5000 rows; acceptable for the
   dashboard).
4. **Currency list** is a fixed allowlist; adding one is a code change.
5. Variants, extras, per-branch availability and prices, photos and taxes (all present in the designs) are still to
   come.

## 11. Validation status (targeted, per the testing policy)

Run on the final code, 2026-12-01:

| Check | Result |
|---|---|
| Before starting: 2.1G outstanding `CloudProtocolTests` + `CloudRecoveryTests` (Debug), E2E `cloud-sync` | 12/12 passed; PASS |
| `dotnet build PosSaaS.slnx` Debug / Release | 0 warnings, 0 errors / 0 warnings, 0 errors |
| Cloud, affected and security-critical classes (Debug): `CatalogTests`, `AccessControlTests`, `ApiFoundationTests`, `StructureManagementTests`, `LifecycleTests`, `RowLevelSecurityTests`, `MultiTenantTests`, `CloudSecurityTests`, `CloudProtocolTests` | 53/53 passed |
| `scripts/ci-deploy-check.ps1` Debug / Release (migration, grants, RLS on the new tables, `check-config`) | PASS / PASS |

Not run in this phase (full regression is for the next milestone or CI):
- the other cloud classes;
- the Release test suites;
- Core and Gateway (unchanged);
- E2E other than `cloud-sync`, and E2E against this phase's code.
