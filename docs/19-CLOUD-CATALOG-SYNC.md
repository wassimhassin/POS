# 19 — Cloud → gateway catalog synchronization (Phase 2.2B)

The cloud becomes the authority for a business's catalog: categories, products, prices, preparation destinations and
archive states. Each branch gateway pulls a **versioned, hashed, consistent snapshot** of **its** business catalog,
verifies it and applies it **atomically**. It then pushes the catalog to its connected POS terminals.
- Orders and recorded prices are never rewritten.
- The branch keeps selling from the last valid catalog during outages.
- The existing reporting flow (gateway → cloud events) is unchanged.

Decisions: ADR-043…046. Builds on doc 18 (catalog), doc 07/10 (sync protocol), doc 15 (RLS), doc 17 (lifecycle).

**Not in this phase:**
- frontend integration (the POS UI loads the product list at start; live refresh in the UI is a frontend task);
- variants, modifiers and inventory;
- per-branch prices and availability.

---

## 1. Flow

```
Owner (API, doc 18) ──writes──▶ PostgreSQL ── triggers: businesses.catalog_revision + 1 (same transaction)
                                    │
Gateway (signed GET /v1/sync/catalog?known=R) ◀── snapshot of ITS business at revision N (or "unchanged")
   │ verify: format, SHA-256, business = its own, N > R
   ├─ local mode  → stage (no change to what the branch sells) ─ « catalog-adopt » ─▶ adopt
   └─ cloud mode  → apply in ONE SQLite transaction under the order writer lock
   │
   └─ SignalR "catalogChanged" ──▶ POS terminals: GET /v1/branches/{id}/catalog → applied to the till's products table
```

## 2. Cloud

- **Revision.** `businesses.catalog_revision` (bigint, ≥ 0) is maintained by **PostgreSQL triggers**, not by the
  service:
  - every insert, update or delete of a category or product increments it in the writer's transaction;
  - a currency change increments it;
  - a trigger refuses any decrease, even by the schema owner.
  
  Every catalog change, whoever makes it, therefore yields a new, strictly greater revision, committed atomically with
  the change.
- **Endpoint** `GET /v1/sync/catalog?known={revision}`:
  - authentication: the gateway's signed credential (as for `/v1/sync/*`); the business comes **only** from the
    credential, inside the tenant transaction (RLS);
  - `known` equal to the current revision → `{revision, snapshot: null}` (idempotent polling);
  - otherwise → `{revision, snapshot}`;
  - `known < 0` → 400; no credential → 401; revoked credential → 401 `gateway_revoked` (the gateway fences itself,
    doc 08).
- **Consistency.** The endpoint share-locks the organization row (`FOR SHARE`). Catalog writers hold it exclusively
  (`FOR NO KEY UPDATE`, doc 16), so the revision, categories and products of a snapshot come from one committed state.
- **Snapshot** (`Pos.Sync.CatalogSnapshot`, shared by cloud and gateway):
  - fields: `schemaVersion`, `businessId`, `revision`, `currency`, `generatedAt`, `categories[]`
    (`id, name, sortOrder, archived`), `products[]` (`id, categoryId, name, sku, priceMinor, destination, sortOrder,
    archived`), `contentHash`;
  - categories and products are in display order;
  - archived rows are **included** (flagged), never omitted;
  - `contentHash` = SHA-256 of the canonical JSON of everything but `generatedAt` and the hash.
- **Bounds aligned with the sync protocol:**
  - catalog prices are now ≤ 10⁹ minor units (1,000,000 DT), the order-line limit of the event protocol (database
    CHECK changed by migration `CloudCatalogSync`). Before, a product priced above 10⁹ would have made its sales
    unsynchronizable;
  - the reporting event accepts category names up to 120 characters (was 80), the catalog limit.

## 3. Gateway

**State** (`catalog_state`, gateway schema 5):
- `mode`: `local` or `cloud`;
- `revision`, `content_hash`, `currency`, `applied_at`, `adopted_at`;
- the staged snapshot;
- `adopt_requested_at`;
- `last_check_at` and `last_error`.

**Verification before any use** (`CatalogSnapshots.Validate`, then the gateway's own checks). A refused snapshot never
changes the catalog in service. The reason is recorded in `catalog_state.last_error` (shown by `status`) and logged.

| Check | Outcome |
|---|---|
| Format version, GUIDs, unique ids, every product in a listed category, destination ∈ {cuisine, bar, comptoir}, price 0…10⁹, names ≤ 120, SKU ≤ 64, ≤ 200 categories, ≤ 5000 products, currency `^[A-Z]{3}$` (required if products exist) | refused |
| `contentHash` ≠ recomputed SHA-256 (altered, truncated, mixed) | refused |
| `businessId` ≠ the business of this gateway's cloud link | refused (cross-business/tenant protection, in addition to the cloud deriving the business from the credential) |
| revision < the one in force (or staged) | **stale**: ignored, logged |
| same revision, same hash | **duplicate**: nothing to do |
| same revision, different hash | refused (integrity conflict) |
| a cloud product id equal to a local product's id | refused |

**Application** (`cloud` mode), in **one SQLite transaction** under the same writer lock as order operations:
1. categories are mirrored (`catalog_categories`);
2. products are upserted by id (`source = 'cloud'`): name, category, price, currency, display order (snapshot order),
   `is_active = not archived and category not archived`, `destination`, and `station_id` mapped from the destination
   (`cuisine` → `kitchen`, `bar` → `bar`, `comptoir` → `counter`, the existing print stations);
3. cloud products no longer listed are deactivated;
4. `catalog_state` and `catalog_history` (one row per applied revision) are updated.

So an order operation sees the old catalog or the new one, never a mix. Nothing is deleted: order lines reference
products.

**Recorded and open orders.** A shared-order line stores its own name and unit price when it is added.
- Repricing or archiving a product changes **new** lines only.
- An open order keeps its lines and can still change their quantity, even for a product since archived.
- Only adding a product that is no longer active is refused (`unknown_product`).
- Synced sales keep their price in the cloud (doc 18 §6).

**Local edits are refused by the database.** In `cloud` mode, SQLite triggers abort any `INSERT`, `UPDATE` or `DELETE`
on `products` and `catalog_categories` with `catalog_cloud_managed`. The only exception is inside the application
transaction, which holds a row in `catalog_write_guard` that is never committed. This also protects the archived
local products, which cannot be reactivated. The printer assigned to each station stays local (`Pos.Gateway printer`);
it is branch hardware, not catalog.

**Offline.** The catalog in service lives in the gateway's SQLite file. An outage or a gateway restart changes nothing.
`status` shows "Catalogue non vérifié (le catalogue en service est conservé)" until the cloud answers again. Then the
next revision (if any) is applied. A catalog problem never blocks event synchronization, and the reverse is also true.

**Interrupted synchronization.** Download and application are separate:
- a lost or partial response fails verification or deserialization and is retried at the next poll (default 30 s,
  `--catalog-poll`);
- a crash during application rolls the transaction back and is retried after restart (tested with a fault injected
  inside the transaction).

## 4. Migration of existing gateways (never silent, nothing deleted)

1. After upgrading, a gateway is in **`local` mode**: it keeps selling its existing catalog unchanged.
2. Once linked, it downloads the business catalog and **stages** it. Nothing the branch sells changes. `status` shows:
   « Catalogue du cloud révision N reçu … : « catalog-adopt » pour l'utiliser ».
3. The operator runs **`Pos.Gateway catalog-adopt`**. It is refused if nothing is staged, if the staged catalog has no
   active product (the branch could no longer sell), or if the catalog is already adopted. The running gateway then,
   in one transaction:
   - records the **complete previous local catalog** (JSON) in `catalog_history (kind 'adopted')`;
   - deactivates the local products (kept: past orders reference them);
   - applies the snapshot;
   - switches to `cloud` mode.
   
   A refused adoption keeps the local catalog and withdraws the request (reason in `status`).
4. From then on, revisions apply automatically. There is no return to `local` mode: the cloud stays the single writer
   of the catalog.

Existing open orders are preserved through the adoption (see §3).

## 5. POS terminals

- Gateway API: `GET /v1/branches/{branchId}/catalog` (terminal session, same branch check as the other endpoints)
  returns `BranchCatalog {source, revision, contentHash, products}`, where `products` are the active ones in display
  order.
- The hub method `catalogChanged {revision}` is sent to the branch's terminals after each application.
- A terminal reloads the catalog at every (re)connection and on `catalogChanged`. When `source = "cloud"`, it applies
  the catalog to **its own `products` table** in one transaction (POS schema v4):
  - the first time, its own catalog is recorded (`gateway_catalog.previous`) and deactivated, never deleted (draft
    lines reference products);
  - cloud products are upserted, and the ones no longer sold are deactivated;
  - an older revision is ignored.
  
  So the product list, the direct sale ("Vente directe", local drafts priced from the local table) and printing
  routing all use the cloud catalog, also after a restart while the gateway is unreachable.
- A `local` gateway catalog changes nothing on the terminal (pre-2.2B behaviour).
- The terminal refuses `routing.update` for a cloud-managed catalog (`catalog_cloud_managed`): the destination is set
  in the dashboard.
- Shared-order lines are always priced by the gateway from its catalog. The terminal's copy is for display and direct
  sales.

## 6. Schema changes

| Component | Change |
|---|---|
| Cloud (`CloudCatalogSync`) | `businesses.catalog_revision` + CHECK ≥ 0; trigger functions `app_catalog_bump_revision`, `app_catalog_business_revision` (`SET search_path`, `REVOKE ALL FROM PUBLIC`); triggers on `catalog_categories`, `catalog_products`, `businesses`; `ck_catalog_products_price` ≤ 10⁹ |
| POS schema v4 (tills and gateways) | `products.source` (`local` default), `category_id`, `cloud_sku`, `destination`; table `gateway_catalog` (till) |
| Gateway schema 5 (idempotent) | `catalog_state`, `catalog_categories`, `catalog_history`, `catalog_write_guard`, 6 guard triggers |

The reporting event `catalog_published` is unchanged. After adoption it lists the cloud products only: the archived
local ones are no longer published, so the snapshot fits the protocol's 5000-product bound.

## 7. Operations

- Cloud deployment: `Pos.Cloud migrate`, then the runtime grants (doc 15 §5). The trigger functions need no grant:
  trigger execution is checked at trigger creation. The platform role is unchanged. `scripts/ci-deploy-check.ps1`
  covers it.
- Gateway:
  - `Pos.Gateway status` shows the catalog mode, revision, active products, staged revision and last error;
  - `Pos.Gateway catalog-adopt` adopts the staged catalog;
  - `run --catalog-poll <seconds>` sets the polling interval (1…3600, default 30).
- Fault injection (Debug builds only, tests):
  - `POS_GATEWAY_FAULT_CATALOG_APPLY=crash_during_apply`;
  - `POS_GATEWAY_FAULT_CATALOG=tamper`.

## 8. Tests

| Requirement | Test |
|---|---|
| Initial sync: staged, explicit adoption, local data kept (archived + history), open order preserved, push to tills, direct sale priced, shared order priced, reporting flow, local edits refused | `CatalogSyncTests.The_first_cloud_catalog_is_staged_then_adopted_explicitly…` |
| Product and price updates, archive and restore (product and category), open and recorded orders keep prices, offline till catches up at reconnection, each revision applied once | `CatalogSyncTests.Price_changes_archives_and_restores…` |
| Offline, gateway restart offline, reconnection, crash during application (no partial state, applied after restart) | `CatalogSyncTests.The_catalog_in_service_survives_outages_restarts_and_an_interrupted_application` |
| Tampered (hash), foreign business, stale snapshots refused; catalog in service kept; recovery | `CatalogSyncTests.Tampered_foreign_and_stale_snapshots…` |
| Tenant and business isolation of the endpoint, unchanged/duplicate pulls, archived flagged, 400/401, revision maintained by triggers and never decreasing | `CatalogSyncTests.A_gateway_receives_only_its_own_business_catalog…` |
| Snapshot validation and hashing (alteration, duplicates, unknown category, destination, price bound, currency, format) | `CatalogSnapshotTests` |
| Real POS desktop app + gateway + cloud + PostgreSQL: staged → adopted → pushed live → UI after restart → UI shared order, direct sale → price change and archive pushed live → outage → recovery with original prices → local edits refused | E2E `tests/e2e/catalog-sync.mjs` |

## 9. Limitations and residual risks

1. **UI refresh.** The POS UI loads the product list at start. Catalog updates reach the terminal's database and
   bridge live (`products.list`), but the grid shows them after the next reload or restart. A `gateway.changed`
   listener in the UI is part of frontend integration.
2. **Polling, not push, from the cloud.** The default delay is up to 30 s plus the request time. A lighter
   "revision changed" signal could come later.
3. **Adoption is per gateway and manual.** An owner cannot see from the dashboard which branches adopted which revision
   yet (`status` on the gateway). A branch-level "catalog revision applied" report is a follow-up.
4. **A draft open on a till at adoption** keeps its lines, but saving it again fails if it contains a former local
   product (`unknown_product`): the cashier removes that line. Shared orders are not affected.
5. **No rollback to the local catalog.** A wrong cloud change is fixed by a new cloud change (new revision). The
   previous local catalog is preserved in `catalog_history` for reference.
6. **Snapshot size.** A full snapshot is sent per revision (≤ 5000 products, about 1–2 MB at the limit). Deltas are not
   needed at current sizes.
