# 29 — Owner Dashboard (Phase 2.4H)

> **Status: implemented (targeted validation, 2026-12-04).** ADR-108 to ADR-114.

The complete Owner Dashboard. It covers the nine modules of the approved design's navigation, on real data:

- Vue d'ensemble
- Ventes
- Produits
- Stocks
- Équipe
- Établissements
- Rapports
- Abonnement
- Paramètres

Out of scope:

- billing (Phase 2.5);
- retail features;
- new payment methods.

## 1. Screens and design fidelity

The approved export `Premium POS Owner Dashboard/Owner Dashboard.dc.html` is the source.

**Drawn screens are converted verbatim (ADR-108).** The markup is extracted from the export into
`apps/owner-dashboard/src/design/*.design.html` and converted by `scripts/design-to-jsx.mjs` into generated views. The
generated views are not edited by hand.

| Design section | Generated view | View model |
|---|---|---|
| Shell (sidebar, top bar, popovers, dialog, mobile tab bar, toast) | `ShellView.tsx` | `shellVm.ts` + `Shell.tsx` |
| Vue d'ensemble + transaction / alert drawer | `OverviewView.tsx` | `overviewVm.ts` |
| Ventes + order drawer | `SalesView.tsx` | `salesVm.ts` |
| Produits + product editor + categories drawer | `ProductsView.tsx` | `productsVm.ts` |
| Équipe + member drawer | `TeamView.tsx` | `teamVm.ts` |
| Stocks (Phase 2.4G) | `stock/StockView.tsx` | `stock/stockVm.ts` |

The view models port the design's own logic (`renderVals`, `salesVals`, `prodVals`, `teamVals`): formatting, colours,
labels, empty and error states, count-up, bar growth, delays and the comparison rules. They replace its synthetic data with
API calls.

**Screens the design names but does not draw** use the drawn screens' building blocks (`design/kit.tsx`): page head,
surface sections, rows, switches, segmented controls, buttons and fields. These are Établissements, Rapports, Abonnement
and Paramètres.

The Phase 2.4F QR codes screen is the "Commande QR" tab of Établissements.

**Responsive.** The design's breakpoints (`uiOf`): phone below 720 px, tablet below 1100 px.

- On phones the sidebar is an off-canvas drawer and the design's bottom tab bar appears.
- Both themes use the design's tokens.
- The theme switch uses the design's circular view transition.

**Removed with a reason (deviations, §8).**

| Removed element | Reason |
|---|---|
| Fixed "TVA 7 %" lines | No tax configuration exists |
| Product photos | Not stored |
| Sizes and extras | Not modelled |
| Phone field of a member | Not stored |
| Role "preview" | The popover shows the signed-in member's real rights instead |

## 2. Figures

All money is in minor units (millimes) on the server and DT with 3 decimals on screen.

| Figure | Definition |
|---|---|
| Sale | An order fully **paid**, dated at its payment time in the **branch's local time zone** |
| Gross | Lines total |
| Discounts | Order discount |
| Sales | Gross − discounts |
| Refunds | Dated when made (they may fall on a later day than the sale) |
| Net (chiffre d'affaires) | Sales − refunds of the period |
| Orders | Paid orders |
| Average ticket | Sales ÷ orders |
| Cancellations | Orders cancelled before payment (not revenue) |

Discarded and merged orders never count.

**Payments.** Only cash and card exist on the tills. Change is never revenue (tendered − change = amount).

**Days.** A branch has a reporting time zone, `branches.time_zone` (default `Africa/Tunis`, editable in Établissements).

- Local day bounds are compared with `instant AT TIME ZONE branch.time_zone` in SQL. A business with branches in
  different zones adds each branch's local days.
- "Aujourd'hui" is the business's local date, returned by `/status`. The browser's clock is never used for periods.

**Periods (the design's spec).** Each period is compared with a previous period of the same length:

| Period | Compared with | Buckets |
|---|---|---|
| Today | Same weekday last week | Hour |
| Yesterday | Same weekday the week before | Hour |
| 7 days | The 7 days before | Day |
| Month to date | Same days of the previous month (clamped into it) | Day |
| Custom (≤ 90 days on screen, ≤ 366 days server-side) | The same number of days just before | Hour (1 day), day (≤ 35 days), week (beyond) |

**Services** (by moment of the day, single branch):

| Service | Hours |
|---|---|
| Matin | 7–10 |
| Midi | 11–14 |
| Après-midi | 15–18 |
| Soir | 19–23 |

## 3. Cloud API

All routes are under `/v1/organizations/{org}`, have server-side RBAC, are tenant-scoped (row-level security) and return
404 outside the caller's scope.

| Route | Permission | Purpose |
|---|---|---|
| `GET businesses/{b}/status` | organization.read | Branches: connectivity (contact < 2 min), last contact and last event (data freshness), held sync, pending stock commands, open cash sessions, tables, QR, terminals, time zone, local today; alerts (offline, cash differences, stock) |
| `GET businesses/{b}/sales/overview` | sales.read | Totals current / previous, buckets, services, best sellers, payments, branches, recent tickets |
| `GET businesses/{b}/sales/orders` | sales.read | Filtered, sorted, paged list; facets counted per filter; summary and comparison |
| `GET businesses/{b}/sales/orders/{id}` | sales.read | Lines, payments (tendered, change), refunds, discount, cancellation, history from real timestamps |
| `GET businesses/{b}/cash-sessions` | sales.read | Float, movements, expected, counted, difference, reason, approver |
| `GET businesses/{b}/reports/{kind}` | sales.export | CSV: orders, products, payments, discounts, cancellations, refunds, cash-sessions |
| `PUT branches/{id}/settings` | branches.manage | Reporting time zone (versioned, audited) |
| `GET audit` | audit.read | The organization's journal |
| `GET subscription` | organization.read | Usage and features; status `unbilled` until Phase 2.5 |

**Permissions (ADR-110).** New permissions: `sales.read`, `sales.export`, `audit.read`.

| Role | Rights |
|---|---|
| Owner, admin | All |
| Manager | Read and export |
| Viewer | Read only, no export |

A branch-scoped member always sees only their branch: "all branches" means theirs, and another branch is not found.

**CSV format:**

- UTF-8 with BOM, `;` separator, fr-FR decimals ("6,500").
- A cell starting with `= + - @` (not a number) is prefixed with `'` (formula injection).
- Rate-limited.

## 4. Terminals and connectivity

The gateway publishes its tills and waiter phones in a `terminals_published` sync event (ADR-111):

- id, name, kind, status, enrolled and revoked times;
- last seen time, rounded to 10 minutes.

The event is sent only when this list changes: a hash is kept in `terminal_publication` (gateway migration 15). The QR
relay's internal terminal is excluded. The cloud replaces the branch's set in `branch_terminals` (RLS).

**Online** means the gateway contacted the cloud less than 2 minutes ago. The dashboard shows:

- the last contact and the time of the last data received ("chiffres arrêtés à …");
- the sync popover per branch;
- a stale banner on Vue d'ensemble, Ventes and Produits;
- "en attente" on catalog, team and stock changes made after an offline branch's last contact.

## 5. Modules

| Module | What it does |
|---|---|
| Vue d'ensemble | Hero net with count-up and comparison; orders and average ticket; detail (gross, discounts, refunds); chart by hour/day/week with previous period; branches or services; payment split; best sellers by amount or quantity; latest tickets (drawer with lines); alerts (offline branch, cash difference, stock) with drawer and links |
| Ventes | Summary; filters (branch, till, employee, payment incl. split, status); search; sort; server paging; order drawer (detail, history, receipt preview with print); CSV export of orders and payments; real rights in the "Droits" popover |
| Produits | Catalog grouped by category; search; availability switch; QR-menu visibility; editor (name, category, price with "prochaines commandes" note, destination, description, sale options); duplicate; archive and restore; categories (add, rename, reorder, archive, restore); delivery state per offline branch |
| Stocks | Phase 2.4G, unchanged |
| Équipe | Till staff and dashboard accounts in one list; filters and search; add employee (PIN shown once); edit role and branches; reset PIN; deactivate and reactivate. Role matrix: a switch updates every active member of the role, sensitive ones confirmed. Invitations (send, resend, cancel); change a member's role and scope; remove access; last-owner and self protections |
| Établissements | Per branch: connectivity, main till (activation or replacement code), tills and phones, reporting time zone, oversell policy, tables and QR, open cash sessions; create, rename, archive and restore branches. Tabs: Commande QR (Phase 2.4F), Entreprise (rename, currency, other businesses, create a business) |
| Rapports | Period controls shared with Vue d'ensemble; sales summary (gross → net, cancellations, payments); 7 CSV exports; cash sessions with differences |
| Abonnement | Usage (businesses, branches, gateways, tills, phones, accounts, staff, products) and features (QR, stock, floor plans); billing announced for Phase 2.5 |
| Paramètres | Password change; preferences (theme, language); two-step verification status; open sessions (close one or all others); notifications (in-app always, stock-out e-mail opt-in); journal |

## 6. Tests

- **Cloud** (`Pos.Cloud.Tests/DashboardTests`), against real PostgreSQL:
  - exact millimes on local days in two time zones: discount, split payment with change, refund on a later day, an order
    paid 23:30 UTC that belongs to the next local day, cancellation, discarded order;
  - CSV content, BOM and formula neutralization;
  - viewer without export, branch-scoped manager, foreign organization (404);
  - time zone change (versioned, audited), subscription usage;
  - terminals published by a real gateway, once.
- **Also:** RLS list (+ `branch_terminals`), API surface (106 operations).
- **Dashboard unit tests** (Vitest): periods and money arithmetic.
- **E2E:** `E2E_DASHBOARD_SCENARIO=overview|sales|catalog-team|places-settings|layout node tests/e2e/dashboard.mjs`.
  - The QR, stock and staff-dashboard suites follow the new shell.

## 7. Files

| Area | Files |
|---|---|
| Cloud | `Sales/SalesAnalytics.cs`, `Sales/DashboardApi.cs`, `SyncService.cs` (terminals), `CloudDb.cs` (`Branch.TimeZone`, `BranchTerminal`), migration `CloudDashboard` |
| Gateway | `GatewayStore.Sync.cs` (`PublishTerminalsIfChanged`), migration 15, `CloudSyncWorker.cs` |
| Contracts | `SyncContracts.cs` (`terminals_published`, `SyncTerminal`) |
| Dashboard | `src/Shell.tsx`, `src/design/*` |

The old `Products.tsx`, `ProductEditor.tsx`, `Team.tsx`, `Places.tsx` and `Notifications.tsx` are replaced.

## 8. Deviations and limits

| Topic | Deviation or limit |
|---|---|
| VAT | No tax rates are configured, so the design's fixed 7 % VAT lines are removed. Amounts are shown as collected |
| Products | No photos, sizes or extras, or per-branch availability: the catalog is common to the business. The editor's branch list shows the two real sale options (on sale, QR menu) |
| Payments | Cash and card only; no mobile payment, meal vouchers or customer accounts |
| People | A person who needs both till access and a dashboard account has two entries, because till staff and dashboard accounts are separate identities. The member's phone is not stored |
| Role preview | The design's simulated role preview is replaced by the member's real rights |
| Roles | The design's per-role permission switches update every active member of that role. New members get the role's current set |
| Cancelled invitations | Cannot be edited. "Renvoyer" replaces the invitation, and the old link stops working |
| Receipt | A non-fiscal preview built from the recorded order. No business tax id is printed |
| Catalog delivery | Shown as pending only for branches whose gateway is offline (changes after their last contact). Connected gateways pull the catalog within seconds |
| Billing | Phase 2.5. Abonnement shows usage only |
| Language | French only |
| Sidebar | Collapsed by default below 1100 px (the design's 76 px rail), so the drawn tables keep their width on tablets and small laptops; the member's own choice wins |
| Small adjustments found by the layout check | 1100–1320 px: the "par moment de la journée" value columns fit their content; phones: the business selector has a 120 px basis and its name truncates (the design let it overflow); Ventes rows: "Remb. en partie" and French service labels |

**Known pre-existing issue (not changed here).** `CloudSyncTests.Upgrading_a_phase_1_3_gateway_exports_its_existing_orders_once`
has failed since Phase 2.4D. Its schema rollback stops at gateway migration 10, so migrations 11–15 cannot be re-applied.
