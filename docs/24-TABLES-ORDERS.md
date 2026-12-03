# 24 — Tables & Orders (Phase 2.4C)

Phase 2.4C adds rooms and tables, dine-in, takeaway and counter orders, and order history. It also replaces the
remaining prototype sales screen with the approved POS design, which covers:

- the main menu;
- the order view (product grid and ticket);
- "Tables & Salle";
- "Commandes & Historique".

The branch gateway is authoritative for the floor plan, the orders and every rule below. Tills edit a ticket locally and
save it to the gateway, and the cloud receives everything through the existing outbox. Decisions: ADR-070 to ADR-075 in
[DECISIONS.md](DECISIONS.md).

## Rules

| Rule | Enforcement |
|---|---|
| One active order per table | Checked inside the gateway's writer lock. Another order on the table gets `table_occupied`. |
| Service mode | `dine_in` needs a table and covers (1..99). `takeaway` takes an optional customer name. `counter` takes neither. A table cannot be set on an order already on a table; that change must go through a transfer (`transfer_required`). |
| Rounds | "Envoyer" sends only the units not yet sent (`sent_quantity`), which creates the round's print intents. `rounds` counts the sends. With nothing new to send, the gateway returns `nothing_to_send`. |
| Sent units stay | Sent units cannot be reduced or removed (`line_sent`). They go only through a cancellation with a reason. |
| Transfer | Only to a free table (`table_occupied`, `same_table`). An order with payments keeps its table (`order_has_payments`). |
| Merge | The source's lines and covers move to the target, and the target keeps its number. The source becomes `merged` (final, `merged_into_id`). Refused if either order has payments (`merge_has_payments`) or if the same product has different prices (`merge_price_conflict`). |
| Bill requested | `order.bill` toggles `bill_requested_at`. The table then shows "Addition" in the plan. |
| Discard | An order with nothing sent and nothing paid can be discarded (`discarded`, final). Otherwise it must be cancelled (`cancel_required`). |
| Cancellation | Requires branch staff configured in the cloud (`staff_required`; the dialog says so, and an unsent ticket is cleared instead). A reason is required ("Autre" needs a note). This requires `orders.cancel`, or a manager's single-use PIN token (ADR-051). The till also asks for a PIN when items were already sent. |
| Closed orders | Paid, cancelled, merged and discarded orders are final, on both the gateway and the cloud (`app_order_closed_final` trigger). |
| Historical data | Order lines keep their own name and price (ADR-042). Payments, refunds, cancellation, merge and the people who did them (operator, approver) are recorded and synchronized. |
| Concurrency | Every write carries an operation id (idempotent replay) and an expected version, inside the single writer lock. A stale version gets `version_conflict`, and the till rebases its edits and saves again. |
| Floor plan | Saved whole, at `expectedRevision` (a concurrent editor gets `floor_conflict`). Requires the `reports` permission or a manager's PIN token. Ids are 1..40 `[A-Za-z0-9_-]`, room names 1..30 characters, and table numbers are unique. Sizes must be 40..400 and lie inside the 920×550 plan. A table holding an active order cannot be removed (`table_in_use`). Removed rooms and tables are archived, never deleted. |

## Gateway (`OrderService.Tables.cs`, `FloorService.cs`, migration 10)

| Route | Permission |
|---|---|
| `GET /floor` | terminal session |
| `PUT /floor` | `reports`, or a manager's approval token (`reports`, order null) |
| `POST /orders/save` (create or update: mode, table, covers, customer, lines; `send` = round) | `orders` |
| `POST /orders/{id}/transfer`, `/merge`, `/bill`, `/discard` | `orders` |
| `GET /orders/history?q&status&mode&from&to&limit&before` | `orders` |
| `POST /cash-sessions/{id}/report-prints` (copy number of a closing report, branch-wide) | `orders` |

Schema (SQLite migration 10):

- `floor_spaces`, `floor_tables` and `floor_revisions` (the layout JSON per revision, which serves idempotent replay);
- new `shared_orders` columns: `mode`, `table_id`, `table_number`, `space_name`, `covers`, `customer_name`,
  `bill_requested_at`, `merged_into_id`, `merged_at`, `discarded_at`, `rounds`, `last_sent_at`;
- `sent_quantity` and `sent_at` on lines;
- `cash_report_prints`, which is append-only.

The snapshot pushed to tills over SignalR carries the floor plan, so every till sees table and plan changes live.

History search (`q`) matches:

- `#12` as the order number;
- `T4` as table 4;
- bare digits as the number or a table;
- any other text against the customer, products, operator and room.

`limit` is capped at 100 and paging uses `before`.

## Cloud (`SyncService`, migration `CloudTablesOrders`)

- Orders gain the same service columns, and lines gain `sent_quantity`.
- The `branch_floors` table holds each branch's plan and revision. It is protected by RLS by organization.
- Snapshots are accepted only if the version moves forward, and closed orders stay final (`app_order_closed_final`).
- `SyncOrderLine.SentQuantity` is optional (null when 0), so older gateways and older events keep the same JSON and
  hashes.

## Till

- **Ticket.** The ticket being edited (`till.state`, opaque JSON in the POS SQLite) survives a restart and a gateway
  outage. It is saved to the gateway after 1.2 s of inactivity (`order.save`), with saves serialized.
- **Conflicts.** On `version_conflict`, the till's edits since the last gateway state are re-applied to the newer
  version (`rebase`) and saved again. When the ticket has no local edits, changes from other tills are adopted as they
  arrive.
- **Payments.** "Encaisser" saves first, then opens the existing checkout (Phase 2.4A). A payment, cancellation or
  merge made elsewhere frees the ticket.
- **Switching orders.** Opening another table or order keeps the current ticket on its table. A ticket without a table,
  or a takeaway or counter ticket, must first be paid or cleared, following the design's rules.
- **DUPLICATA.** Closing reports now get their copy number from the gateway for the whole branch, so a reprint on
  another till is a DUPLICATA too (this fixes a doc 23 limit).

## UI (approved design port)

`apps/pos-web/src/pos/` is built as follows:

- `pos.design.html` is extracted from the design export: stage, order view, floor, orders, placeholder, menu and toast.
- `pos.design-replacements.json` holds the variable texts, the responsive `var()` columns and the stable test hooks
  (`data-pos-*`, `data-fl*`, `data-od*`, `data-testid="gateway-status"`).
- `PosView.tsx` is generated by `scripts/design-to-jsx.mjs` with styles verbatim.
- `posVm.ts` ports the design's `renderVals`, `floorVals`, `ordersVals` and `navVals` onto gateway data.
- `posModel.ts` holds the pure ticket and floor logic (unit-tested).
- `PosScreen.tsx` holds state, actions, the add-to-ticket flight, floor drag and resize, the keyboard shortcuts, and the
  PIN, checkout, register and print-settings integration.

| Design element | Implementation |
|---|---|
| Main menu (8 modules, keys 1–8) | Caisse → order view; Tables & Salle → floor; Commandes → history. Clôture de caisse → the Phase 2.4B register; Paramètres → print settings. Produits, Utilisateurs and Rapports → the design's "Module à venir" screen (managed in the Owner Dashboard). A module the operator lacks permission for asks for a manager's PIN, which grants access for 10 min, shown and revocable in the menu. Changer d'opérateur and Verrouiller use the existing staff PIN layer. |
| Header | Business, till, service period, clock. The network indicator shows a gateway outage, sync backlog or prints to check, and opens the gateway or print settings. Also the theme switch and the operator chip. |
| Order view | Category dock, product grid (5/4/3 columns by width), search with on-screen keyboard, ticket with service switch (Sur place, À emporter, Comptoir), table card, covers, customer name, pickup time. Line states show Nouveau, Modifié or Envoyé. "Envoyer" sends a round; "Encaisser" saves, then opens the checkout. The quick floor plan opens from the table card. |
| Tables & Salle | Rooms, plan scaled to the available space. Tables show free, occupied (duration and total) or "Addition". The drawer offers a new order with covers, resuming, bill toggle, transfer and merge, each with confirmation cards. Edit mode: add round, square or rectangular tables; drag and drop and resize on a 20 px grid; places, size, rotation, nudging, moving to another room, duplicating and deleting; rooms (add, rename, reorder, delete). Edits are a draft, saved or discarded explicitly. |
| Commandes & Historique | Tabs En cours, En préparation (live from the gateway), Terminées and Annulées (gateway history). Search, plus date, employee and type filters. The drawer shows facts, lines with their send state, preparation by station, a timeline (rounds, bill, payments, discount, refunds, cancellation with approver), reprint (DUPLICATA), the provisional bill, resume or pay, and cancellation with the design's reasons and a note. |

### Responsive behaviour

The view is exact at 1366×768 and wider. Below 1200 px, the ticket column, the orders table columns, the search field
and the menu offset narrow (`pos.css`), with no global scaling. The floor plan and the quick plan scale only the plan
itself (`k`), as the design does.

Further narrow-width rules (`pos.css`, no scaling):

- Below 1200 px, the orders toolbar's filter chips wrap under the tabs.
- Below 1100 px, the order drawer's footer buttons tighten their padding.

The design export itself is a fixed stage and overflows at 1024 px, so these narrow layouts are adaptations, not copies.

The theme now defines every design token the view uses. `--seat`, `--dockInk2`, `--shRaised`, `--shTicket`, `--tL`
and `--tC` were missing, which had left free tables without chairs, inactive dock categories unreadable and product
tiles without their tint.

## Deviations from the design (reported)

- **Not implemented** (left out of scope, or no backend for them):
  - the modifier sheet ("Personnaliser" shows a toast);
  - decor items on the plan;
  - reservations;
  - preparation tracking ("Marquer prête/servie" is not offered).
- **Behaves differently:**
  - The provisional bill only marks the bill as requested; nothing is printed.
  - The pickup time is local to the ticket.
  - With no tax configured, the tax line shows "taxes 0,000", as the design does.
  - Products have no description line.
- **Added to the design:** a refund button on paid orders in the history drawer. It uses the drawer's square-action
  style and replaces the prototype panel's refund entry, opening the Phase 2.4A refund dialog.
- **Prototype removed:** the local "vente directe" cart (orders without a gateway) is replaced by the gateway ticket. The
  ticket still works offline: it is kept locally and saved when the gateway is back. Local draft printing stays
  available through the bridge (`print.tickets`).

## Tests (targeted)

| Suite | Coverage |
|---|---|
| `Pos.Gateway.Tests/TablesOrdersTests` | Floor versioning, validation and push. One order per table, rounds and bill. Transfer to free tables only, and no move or merge for paid orders. Merge and price conflicts. Takeaway, discard, history filters, and cross-till report copies. |
| `Pos.Cloud.Tests` | Sync of the new columns and floors (`CloudSyncTests`, `PaymentSyncTests`), RLS function inventory, and the OpenAPI document. |
| `Pos.Core.Tests` | Bridge allowlist (new commands), till state persistence, and the cash report copy from the gateway. |
| `pos-web` (vitest) | `posModel`: ticket editing, sent units, rebase, save request, persisted-state parsing, floor conversion, snapping, occupancy, search. |
| E2E `tables-orders.mjs` | Two tills and one gateway. A configures the plan (three shapes, drag, save) and B receives it live. A stale floor save is refused. A opens table 1 and sends a round. B sees the duration and total, then transfers the order, and A's ticket follows. B merges table 3. Takeaway with a customer. Live list, search and filters. Cancellation needs a reason ("Autre" needs a note). The ticket survives a gateway outage. |
| E2E `pos-visual.mjs` | Menu, order view, quick plan, search keyboard, floor with drawer, floor edit, and orders with drawer, at 1024×768, 1280×800, 1366×768, 1440×900 and 1920×1080 in both themes. Each is checked for horizontal scroll, off-screen controls, clipped labels and controls overflowing their panel. With `E2E_SHOTS=<dir>`, it writes page-only CDP screenshots. |
| E2E (updated) | `checkout`, `cash-session`, `staff-dashboard`, `catalog-sync`, `cloud-sync`, `lan-gateway`, `restart-persistence`, `print-queue` now drive the approved screens (`lib.mjs` POS helpers). |

## Remaining limits

- No reservations, modifiers, preparation tracking or kitchen display. Bills are not printed.
- The floor plan and order history are not shown in the Owner Dashboard yet (data synchronized).
- Merging is refused when the same product has two prices. The lines are not split.
