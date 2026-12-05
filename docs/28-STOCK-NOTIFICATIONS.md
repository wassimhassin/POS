# 28 — Stock Management & Notifications (Phase 2.4G)

> **Status: implemented (targeted validation, 2026-12-04).** ADR-100 to ADR-107.

Optional stock tracking per product and branch, deducted by sales, adjusted by staff, counted by inventories, visible on
every till, waiter phone and the customer QR menu, and managed from the Owner Dashboard with in-app and email alerts.
Out of scope: ingredients, recipes, suppliers, purchase orders, retail features.

## 1. Stock authority and synchronization

**The branch gateway is the authority** for quantities and for the movement ledger. Quantities change only in a gateway
transaction. The branch keeps selling, deducting and counting on its LAN without internet (ADR-100).

| Change | Where it starts | How it is applied |
|---|---|---|
| Entry, withdrawal, adjustment, settings, inventory | A till (bridge → gateway) | Directly, one gateway transaction |
| Sale | Payment that settles an order | Inside the payment's transaction |
| Change from the Owner Dashboard | Cloud | A **command** queued in the cloud, pulled by the gateway (signed channel), applied in sequence order |

**Events.** Every committed change appends a `stock_changed` event to the gateway's sync outbox in the same transaction:

- its movements;
- the resulting state of each product it touched (tracked, quantity, threshold, unit, reserved);
- the branch's oversell policy;
- for a command: the command id and, when refused, the reason.

The cloud applies these events in sequence order. It **mirrors** the state (absolute values: the last event wins) and
appends the movements to its own immutable ledger. Duplicates are ignored by movement id.

**Conflict rules:**

- Commands are applied in their cloud order against the gateway's current quantity, never against what the dashboard
  displayed. A withdrawal larger than the stock is **refused**, never clipped. A refused command comes back refused, with
  its reason, and is never retried.
- A dashboard count ("Inventaire") sets the quantity the branch has *when the command arrives*. Sales recorded in between
  are not lost: they are separate movements before it.
- A command waiting for an offline branch is shown "en attente" and applied when the branch reconnects: once, because
  its id is its idempotency key.
- The cloud ignores nothing that the gateway committed, and invents no quantity.

## 2. Rules

**Tracking.** Tracking is optional per product and branch: off by default, with a threshold (default 5) and the design's
unit (pièce, portion, bouteille, canette). Status:

| Status | Condition |
|---|---|
| `out` | quantity ≤ 0 |
| `low` | quantity ≤ threshold |
| `ok` | otherwise |
| `none` | not tracked |

**Sales.** A sale is deducted when its order becomes **fully paid**, in the payment's transaction.

- The ledger allows one sale movement per order and product (a unique index), so replays, retries and recoveries cannot
  deduct twice.
- A shortfall never takes the quantity below 0. It is recorded on the movement ("Stock insuffisant · N non déduits, à
  vérifier").
- Orders cancelled or discarded before payment are never deducted.

**Refunds and cancellations (explicit restocking rule).** A refund **never restocks by itself**: a refunded item may
have been consumed or thrown away. Staff restock explicitly with an *Entrée · Retour en stock* or *Retour client*
movement.

**Manual movements:**

- entry or withdrawal by a quantity, or adjustment to a counted quantity;
- the reason is mandatory, from the designs' lists; "Autre" requires a note of up to 80 characters;
- attributed to the signed-in operator, plus the manager who approved it.

**Sensitive changes** need `stock.adjust` (a new staff permission, part of the manager role) or a manager's single-use
PIN approval. They are:

- adjustments;
- withdrawals of 10 or more;
- tracking settings;
- inventory validation.

The gateway refuses them without that permission or approval.

**Inventory.**

- One draft per branch, shared by every till; counts are stored on the gateway as they are typed.
- Review, then validation: each difference becomes an "Inventaire" movement.
- Products left uncounted keep their quantity.
- The dashboard's inventory sends one count command per difference.

**Oversell policy.** Per branch, on by default, set in **Établissements** in the dashboard. Units on active unpaid orders
are **reserved**. When the policy is on, an order line cannot grow beyond quantity minus the other orders' reservations.
This applies to tills, waiter phones and accepted QR orders, because they all go through the same order path. Lines that
do not grow are never refused, so existing orders stay editable. When the policy is off, sales continue without stock and
alerts remain.

**Immutable history.** SQLite triggers on the gateway and a PostgreSQL trigger in the cloud refuse any update or delete of
a movement. Inventories are kept, including discarded ones.

## 3. Real-time availability

| Where | What |
|---|---|
| Tills | Hub method `stockChanged`, snapshot reload. The order view shows the design's tile states: "Reste N", "Épuisé", and a refused tap with "rupture de stock" or "plus que N en stock" when nothing is left beyond this ticket |
| Waiter phones | SSE event `stock` and the `/waiter/api/stock` availability. Same tile rule; phones also reload stock on `orders` events |
| Customer QR menu (cloud) | Hides tracked products with nothing left, from the mirror. A submission above the on-hand quantity is refused. The gateway re-checks against reservations at acceptance (oversell rule) |
| Owner Dashboard | Polls every 15 s, every 3 s while commands wait |

## 4. Alerts and notifications

**In-app notifications.** When the cloud applies an event in which a tracked product's **quantity goes down** and its
status worsens (ok → low, or anything → out), it creates a notification: "Stock faible · X" or "Rupture · X". Tracking a
product that is already at 0 does not alert.

The notifications appear in the dashboard's header bell (the design's popover). Read state is per member, and the
notifications a member sees are limited to the businesses and branches that member covers.

**Email.** Critical alerts (out of stock) are emailed to members who opted in. The opt-in switch is at the foot of the
notification popover and is off by default. The email goes through the existing mail outbox (SMTP or pickup directory).
Each notification records when it was emailed.

**The till.** The till shows its own alerts on the stock screen: the counts, and "Stock faible" and "Rupture" filters with
badges.

## 5. QR prices (Phase 2.4F follow-up)

A customer's order is priced by the cloud when submitted. The gateway now **refuses** to accept it if the branch's price
for a line differs from the price the customer confirmed (`409 price_changed`). It never applies a different price
silently.

- **Staff approval mode:** staff refuse the order with the new reason **"Prix modifié"**.
- **Automatic mode:** the gateway refuses it itself with the reason "Prix modifié depuis votre commande · commandez à
  nouveau au prix affiché". The customer sees the reason and orders again at the new price.

## 6. Interfaces (design fidelity)

**Till.** The approved POS design's **"Gestion des stocks"** screen is ported verbatim into the generated `PosView`, on
the gateway snapshot (`useStockCtl.ts`). It opens from **Produits & Catégories** on the main menu. It includes:

- the overview with filters and the product drawer (tracking switch, threshold, unit, recent movements);
- the movement sheet with keypad, kinds and reasons;
- the inventory tab with review, discard and history;
- the read-only history.

The design's animations are kept: drawer and sheet slides, staggered rows, quantity pulse, dialogs. The design's tile
states appear in the order view.

**Owner Dashboard.** The approved **"Vos stocks"** section and its product drawer are ported verbatim
(`stock.design.html` → generated `StockView.tsx`). The view-model is ported from the design's `stockVals` onto the cloud
API, and includes:

- KPIs, filters and the category popover;
- the stale-branch banner ("quantités arrêtées à …");
- the inventory with review and validation dialog;
- the history grouped by day;
- the drawer: per-branch quantities, modes and reasons, confirmation, "Rendre indisponible / Remettre en vente", and
  settings.

The design's header **notifications bell** is implemented. The design's **mobile navigation** is implemented: below
720 px the sidebar is an off-canvas drawer over a backdrop, opened from a header menu button. This fixes the phone layout
outstanding since Phase 2.2.

## 7. Security

| Threat | Control |
|---|---|
| Unauthorized stock changes | The gateway checks the signed-in operator (`orders`) and `stock.adjust` or a single-use approval for sensitive changes. Cloud commands need `catalog.manage` and are scoped to the member's businesses and branches |
| Tampering with history | Append-only triggers on both sides; movements are validated (prev + delta = next ≥ 0) by both |
| Duplicate deductions | Unique (order, product) sale movement inside the payment transaction; idempotent operations (operation id + request hash) on the gateway; commands applied once by id |
| Cross-tenant access | RLS on the seven new tables; gateway endpoints derive the branch from the credential; notifications filtered by the member's scope |
| Email abuse | Opt-in per member; only out-of-stock alerts; only to verified addresses of members covering the branch |

## 8. Validation record (2026-12-04, targeted)

Run one at a time under the free-memory guard. The lowest free memory seen was 2.2 GB.

| Run | Result |
|---|---|
| Gateway stock tests (`WaiterTests.Stock_*`, `Sales_*`, `An_inventory_*`) | 3/3 passed: reasons, attribution, approvals, idempotency, negative stock refused, immutability, outbox; sale deducted once at payment (replay included), refund without restock, cancelled order never deducted, reservations and oversell refusal; shared inventory validated once |
| Gateway QR tests (with the new price-change refusal) | 3/3 passed |
| Gateway suites touched by the order hooks (Payment, TablesOrders, SharedOrder, Waiter, PrepKds, GatewaySecurity) | 56/56 passed |
| Cloud `StockSyncTests` (real cloud + gateway) | 2/2 passed: till movements and paid sale in the mirror and ledger; dashboard commands applied in order, a refused one reported; low and out notifications; out-of-stock email to the opted-in owner; read state; cloud ledger immutable; another business refused; QR menu hides a sold-out product; a changed branch price refused automatically with the reason |
| Cloud regression (ApiFoundation, RowLevelSecurity, QrOrdering, CloudProtocol, Staff) | 26/26 passed (with the permission constraint fix) |
| Till host (BridgeDispatcher, PosDatabase, TerminalStore, GatewayClient) | 38/38 passed |
| Vitest | pos-web 91/91 (3 new stock-tile tests), owner-dashboard 6/6 |
| E2E `stock.mjs` `pos` | Passed, 32 checks |
| E2E `stock.mjs` `dashboard` | Passed, 28 checks |
| E2E `stock.mjs` `offline` | Passed, 10 checks |
| E2E `qr.mjs` `auto` (after the shared-kit refactor) | Passed, 19 checks |
| Debug and Release builds | 0 warnings, 0 errors |

What the stock E2E scenarios covered:

- **`pos`:** tracking via a manager PIN; an entry with the keypad and a reason; an adjustment approved by PIN; "Reste 5"
  on the tile; a sixth unit refused; a paid sale deducted once (with a replay); "Épuisé" at 0; an inventory validated by
  PIN and reaching the cloud ledger. The stock screen was checked at 1024×768, 1280×800, 1366×768, 1440×900 and
  1920×1080 in both themes: no overflow and no control cut off.
- **`dashboard`:** tracking and the first count from the drawer, applied by the branch; a withdrawal crossing the
  threshold; the bell, notification, email opt-in and "read all"; the history tab. The page was checked at the five
  desktop sizes, 820×1180, 1180×820, 390×844, 430×932 and 844×390 in both themes with no overflow. On phones, the sidebar
  drawer opens, closes from the backdrop, and closes on navigation.
- **`offline`:** with the gateway down, the change waits and the branch is shown disconnected with the pending change;
  after restart it is applied exactly once and the low-stock alert follows.

**Defects found and fixed during validation:**

- Enabling tracking at 0 raised a false "Rupture" alert. Alerts now follow quantity drops only.
- The staff permission check constraint did not allow `stock.adjust`.
- The dashboard lacked the design's `--bg-2` / `--surface-2` tokens, so the stock drawer was transparent.
- The till stock screen's filter row overflowed at 1024 px. It now wraps below the reference width and is unchanged at
  1366 px.
- A missing approval token answered `approval_invalid`; it now answers `approval_required`.

**Reused (unchanged, not rerun):**

- the other Phase 2.4C–2.4F E2Es;
- the other cloud and gateway suites;
- the full regression, which is milestone-only.

**Outstanding for the MVP regression milestone:**

- the Phase 2.4E waiter PIN layout checks (doc 26);
- tests on real phones;
- email through a real SMTP relay (tests use the pickup directory).

## 9. Deviations and limits

- **POS approvals.** The design's stock module uses the permission name `stock.adjust`. The tills' own permission model
  (Phase 2.2C) gains it, and the manager role holds it by default.
- **Dashboard design data.** The dashboard design's stock data is per branch with "Transfert reçu/envoyé" reasons. The
  reasons are kept as labels; there is no inter-branch transfer (out of scope).
- **The dashboard's "Corriger".** It sends an adjustment, and the dashboard inventory sends counts. Both are applied by the
  branch, so the dashboard shows "en attente" for a few seconds.
- **Email preference.** The opt-in sat in the notification popover until Phase 2.4H; it is now in Paramètres → Notifications (doc 29).
- **Oversell checks.** They count reservations of active orders. Two tills adding the last unit at the same instant are
  serialized by the gateway; one is refused.
- **QR mirror freshness.** The QR menu uses the cloud mirror, which can lag the branch by a sync cycle (seconds). The
  gateway's acceptance check is authoritative.
- **Waiter app.** The design's inventory and history exist on tills and the dashboard, not on waiter phones; phones show
  availability only.
