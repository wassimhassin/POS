# 27 — Customer QR Ordering (Phase 2.4F)

> **Status: implemented (targeted validation, 2026-12-04).** Decisions D1–D7 were approved as listed in §1. ADRs:
> ADR-092 to ADR-099.

Customers scan the QR code on their table, read the menu and order from their own phone, with no account and no app.
The order goes to the restaurant's staff, who accept or refuse it, and then into the regular kitchen, bar and KDS
workflow. Payment stays with the waiter or at the till.

## 1. Approved decisions

| # | Decision |
|---|---|
| D1 | The customer page is **hosted by the cloud** on public HTTPS (`https://<cloud>/q/<code>`). The gateway receives orders over its existing signed, outbound-only channel. |
| D2 | **Staff approval** is the default. **Automatic approval** can be enabled per branch. |
| D3 | Only **identified staff holding the `orders` permission** may approve or refuse (till operator or waiter phone, by PIN). |
| D4 | A **mobile-first customer page** built from the existing premium design system (there is no approved customer screen). |
| D5 | The menu shows only products that are **active, available ("En vente") and explicitly QR-enabled**. |
| D6 | A customer session lasts **at most two hours**. It ends when the table's order is closed, or when the table is given to another order. |
| D7 | An **optional first name** and an optional **preparation note per line** (80 characters). |

Out of scope: online payment, customer accounts, loyalty, delivery integrations, fully offline QR ordering.

## 2. Architecture

```
Customer phone ─HTTPS─▶ Cloud /q (page) + /v1/qr (API) ── qr_submissions (inbox, per-branch seq)
                                                                │  GET /v1/sync/qr?after=N&wait=S   (signed long poll)
                                                                ▼
                        Gateway QrRelayWorker ─▶ qr_requests (pending) ─▶ tills (hub "qrChanged") / phones (SSE "qr")
                                   ▲                       │ accept → OrderService.SaveOrder(send) → tickets, printing, KDS
                                   └── POST /v1/sync/qr ◀───┘ versioned status updates + table occupancy (signed)
```

- **The cloud never writes orders.** It stores what the customer asked, priced from the business catalog. It shows a
  status only once the gateway has reported it.
- **The gateway stays the only writer of orders.** Accepting a request is a regular `order.save` with `send`, under
  the reserved terminal **"Commande QR client"**. The request's id is the operation id, so the same request can never be
  dispatched twice.

### Cloud (`apps/cloud-api/Pos.Cloud/Qr/QrOrdering.cs`, migration `CloudQrOrdering`)

**Tables.** Four new tables, all under row-level security (in `Tenancy.TenantTables`):

| Table | Holds |
|---|---|
| `branch_qr_settings` | enabled, mode, version, inbox sequence, gateway presence, table→order map |
| `qr_table_codes` | SHA-256 of the code plus the code itself, sealed with the data keys so it can be printed again; one active code per table |
| `qr_sessions` | hash of the guest token, expiry, ending reason, the bound order |
| `qr_submissions` | priced lines, status, gateway version, reason, order number |

**Lookups.** Scans and guest sessions are resolved before the tenant is known, through SECURITY DEFINER lookups
(`app_qr_code`, `app_qr_session`). They return one row by hash and never the stored values. PUBLIC may not call them.

**Immutable submissions.** A trigger (`app_qr_submission_guard`) prevents any change to what the customer submitted.
Only the status fields may change.

**Customer API** (`/v1/qr`):

| Endpoint | Does |
|---|---|
| `POST /scan` | Opens or resumes the session; sets the `__Host-pos_qr` cookie (HttpOnly, Secure, SameSite=Strict) |
| `GET /session` | Table, availability and **this session's own orders** |
| `GET /menu` | The menu |
| `POST /orders` | Submits an order, idempotent by `operationId` |

Requests that change something must carry `X-QR-Request: 1` and a same-origin `Origin`. Responses are `no-store`.
Rate limits: 600/min per IP (customers share the café's IP), plus 10 order submissions per minute per guest session,
plus at most 10 submissions waiting for the restaurant per session.

**When ordering is available.** A submission is accepted only when all of these hold:

- QR ordering is enabled;
- the table exists on the plan the gateway published;
- the gateway polled within the last 45 s (`QrProtocol.PresenceWindow`).

Otherwise nothing is stored, and the page says ordering is unavailable.

**Expiry.** A submission still undelivered after 10 minutes becomes `expired`. The customer is told the restaurant did
not receive it.

**Gateway endpoints** (signed):

- `GET /v1/sync/qr?after=N&wait≤25`: the long poll. It records presence, confirms delivery up to `N`, and returns
  settings and the next submissions. It holds no tenant transaction while waiting: it uses short transactions plus an
  in-process wake-up signal.
- `POST /v1/sync/qr`: status updates (applied only if newer than the version already held) and table occupancy. Ending
  rules follow D6:
  - a session bound to an order ends when the table no longer holds that order;
  - a session older than two hours ends;
  - a session bound at scan time to the table's current order follows that order.

**Owner API** (`branches.manage`), at `…/branches/{id}/qr`:

| Endpoint | Does |
|---|---|
| `GET` | Settings, gateway presence, tables with their URLs |
| `PUT /settings` | Changes settings (versioned) |
| `POST /codes` | Issues codes for tables that have none |
| `POST /tables/{t}/rotate` | Issues a new code; the old code and its sessions stop at once |
| `POST /tables/{t}/revoke` | Disables the table's code |

All are audited.

**Product flags.** The catalog's products gain `available` ("En vente", default true) and `qrEnabled` (default false).
They reach the gateway in the catalog snapshot as optional `unavailable` / `qr` fields, which are omitted when at their
default, so existing snapshot hashes are unchanged.

**Hosting.** The page is served under `/q` from `POS_CLOUD_QR_DIR` (default `qr/` next to the executable; the build
copies `apps/pos-web/dist-qr`). It has its own CSP: everything `'self'`, fonts bundled, `form-action 'none'`.

### Gateway (`QrService.cs`, `QrRelayWorker.cs`, migration 13)

**Storage.**

- `products.qr_enabled` is new. `products.unavailable` comes with the till schema, in the same file.
- `qr_state` holds the cursor, mode, enabled flag and last poll.
- `qr_requests` holds the request (immutable), its status, version and reported version, the decision and the order.

**Relay worker.** Two loops:

- **Pull:** the long poll. Submissions are stored before the cursor moves, so nothing is lost if the gateway stops
  half-way. In automatic mode, new requests are accepted at once. A request that cannot be applied stays pending for the
  staff.
- **Report:** sends status changes until acknowledged, the occupancy of every table, and the progress of each request's
  own preparation tickets (preparing, ready, served, cancelled).

**Accepting.** The service checks that every product is still active, available and QR-enabled on the branch, and that
the table still exists. It merges the lines into the table's active order (same product: more units, notes joined) or
opens a new order at that table. It sends the round and marks the request accepted in the same transaction. If another
device decided first, the result is `409 qr_already_decided`. Prices are the gateway's catalog prices.

**Refusing** requires a reason (120 characters), which is shown to the customer.

**Endpoints:**

- tills: `GET /v1/branches/{id}/qr/requests`, `POST …/{rid}/accept`, `POST …/{rid}/reject`;
- phones: `/waiter/api/qr/...`.

Decisions require staff with `orders` (D3). Changes are announced to tills by the hub method `qrChanged` and to phones
by the SSE event `qr`.

### Till (`apps/pos-web/src/pos/qrVm.ts`)

The till uses the approved design's own network components, ported verbatim into `pos.design.html`:

- **The notification card (`nwNote`)** shows the oldest pending request: table, first name, items, notes and total.
  Actions: "Accepter et envoyer" and "Refuser". Closing the card hides it for 2 minutes while the request is still
  pending.
- **The alert dialog (`nwBlock`)** is used for refusals, with the cancellation dialog's reason chips (Erreur de saisie,
  Client parti, Commande en double, Produit indisponible, Autre) and the précision field. It is also used to explain an
  acceptance the gateway refused.

Products that are unavailable show the design's **"Épuisé"** badge at 50 % opacity. Tapping one shakes the tile and
shows "épuisé pour aujourd'hui". The bridge commands are `qr.accept` and `qr.reject`.

### Waiter app

"Suivi" gains a **Commandes clients · QR** section: pending requests first, then the recent decisions. The tab badge
counts ready orders plus requests to validate; it turns accent when a request is waiting. There is a request sheet
(lines, notes, total; Accepter et envoyer / Refuser with the reason list or a free reason), a toast and a vibration for
each new request, and the same "Épuisé" rule on product tiles.

### Customer page (`apps/pos-web/src/qr`, served at `/q/`)

The page is built from the waiter app's primitives, which are reused rather than redrawn: header mark, product tiles,
category chips, search, dock, sheets, pills, stepper, toast, both themes, safe areas and the side cart on tablets.

**Opening.** The code is read from `/q/<code>` and then removed from the address bar.

**Menu and cart.**

- Categories, search, tap to add, long press or tap the cart line for quantity and note, optional first name.
- The cart is kept on the phone.
- Products that leave the menu (sold out, removed from QR) are pruned with a notice.

**Sending.** The submission is saved on the phone with its operation id and resent unchanged until the cloud answers.
A connection cut therefore delays it but never duplicates it.

**"Mes commandes"** shows this phone's orders only. Statuses: Envoyée → Reçue → Acceptée → En préparation → Prête →
Servie, or Refusée (with the reason) or Non reçue. It refreshes every 5 s and on return to the page.

**Messages** cover:

- ordering not open, or the restaurant unreachable (send disabled, "rien ne sera envoyé");
- the session ended (scan again);
- an inactive code.

### Owner Dashboard

- **Produits:** the design's per-row switch ("En vente" / "Indisponible", "remis en vente / indisponible sur toutes les
  caisses"), and a QR mark on the products offered by QR. Rows follow the design's column sets at desktop, tablet
  (< 1100 px) and phone (< 720 px) widths. The editor gains "En vente" and "Commande QR client" switch rows.
- **Commande QR** (new navigation entry):
  - open or close QR ordering;
  - the mode (Validation par l'équipe / Acceptation automatique);
  - the main till's presence;
  - one card per table with its QR code, "Nouveau code" and "Désactiver";
  - "Créer les QR codes manquants";
  - "Imprimer les QR codes": an A4 sheet, three cards per row, printed alone.

  QR matrices come from `qrcode-generator` (MIT). They are drawn as one SVG path with no HTML injection, and checked by
  decoding them with `jsqr` (Apache-2.0, dev only).

## 3. Security

| Threat | Control |
|---|---|
| Guessing a table code | 128-bit random codes; format checked before any lookup; only hashes searched; rotation/revoke |
| Stealing a session | Token in an HttpOnly, Secure, SameSite=Strict `__Host-` cookie; only its hash stored; 2 h maximum; ends with the table |
| Cross-site requests | `X-QR-Request` header + Origin check + SameSite=Strict |
| Price tampering | The request has no price field (unknown members refused); prices from the catalog; gateway re-prices from its own catalog |
| Ordering hidden/sold-out products | Menu and submission filter on active + available + QR; the gateway re-checks at acceptance |
| Duplicates and replays | Operation id unique per session (same content = same submission, different content = 409); gateway inserts by submission id; acceptance = one operation with the submission's id; concurrent decisions → one wins (409) |
| Seeing other customers' orders | Every customer read is scoped to the session; tests check another phone at the same table sees nothing |
| Cross-tenant access | RLS on every QR table; SECURITY DEFINER lookups return one row by hash; owner endpoints check scope; gateway endpoints derive the branch from the credential; reports for another branch's id are ignored |
| Abuse from outside the café | Staff approval by default; rate limits; pending cap; refusal with reason; code rotation |
| Secrets in logs | Codes, tokens and cookies are never logged (checked by the cloud test) |

## 4. Reliability

- **Gateway unreachable.** The cloud refuses new submissions after 45 s without a poll. The page says so and its send
  button is disabled.
- **Interrupted delivery.** Submissions already stored are delivered when the gateway is back. They are stored on the
  gateway before the cursor moves, and resent until confirmed. After 10 minutes undelivered they expire, and the
  customer is told the order was not received.
- **Customer offline.** The pending submission is kept on the phone and resent with the same operation id until the
  cloud answers. It is delivered once.
- **Lost reports.** Status reports are versioned and repeated until acknowledged. The cloud ignores older or repeated
  updates.

## 5. Tests

| Suite | What it covers |
|---|---|
| `Pos.Cloud.Tests/QrOrderingTests` | Real cloud and gateway processes: scan, menu filtering, server prices, unknown members refused, CSRF/Origin, idempotency, staff approval ("received" only), automatic mode, privacy between customers, session ended with the table, rotation, outage refusal and redelivery, tenant isolation, no secret in logs |
| `Pos.Gateway.Tests/WaiterQrTests` (in `WaiterTests`) | D3 permissions, merge into the table's order, one round under the request id with only the new units, concurrent phones (one wins), refusal reasons, availability/QR/table re-checked, immutability |
| `RowLevelSecurityTests`, `ApiFoundationTests` | The four QR tables under RLS, the new SECURITY DEFINER lookups, the OpenAPI contract (88 operations; `/v1/qr/*` anonymous) |
| `qrModel.test.ts`, `qrcode.test.ts` | Cart, statuses (never "accepted" early), request building; QR codes decoded back by an independent reader |
| `tests/e2e/qr.mjs` | Five independent scenarios (`E2E_QR_SCENARIO=approval\|auto\|outage\|session\|layout`), each starting and releasing its own processes |

## 6. Deviations and limits (reported)

- **No approved customer screen exists (D4).** The page is built from the design system and the waiter app's
  components. Its screenshots are part of the validation.
- **The Owner Dashboard design has no QR screen.** "Commande QR" is built from the dashboard's own patterns (page
  heading, cards, switch rows, segmented control, toasts).
- **Till QR refusal.** The till's refusal uses the design's alert dialog, with the cancellation dialog's reason chips
  added inside it. These are existing components, combined.
- **Price differences (resolved in Phase 2.4G, ADR-106).** If the gateway's price differs from the price the customer
  confirmed, the request is refused (staff: "Prix modifié"; automatic mode: refused by the gateway with the reason shown
  to the customer), never repriced silently.
- **Unbound sessions.** A session that never placed an accepted order and was opened while its table was free ends
  only after two hours. Staff approval and rotation mitigate this.
- **Dashboard product rows.** The "more actions" menu of the design's product rows is not ported (unchanged from 2.2).
- **Dashboard on phones.** The dashboard shell's sidebar is still fixed-width on phones. This predates this phase. The
  QR screen itself adapts (one card per row under 720 px).
- **No push notifications.** Requests notify in-app only on tills and phones, by sound-free toast and vibration on
  phones.

## 7. Validation record (2026-12-04, targeted)

Run one at a time under a free-memory guard (stop below 1 GB), each step releasing its processes before the next.
Free memory never fell below 4.3 GB during the final runs.

| Run | Result |
|---|---|
| Gateway QR tests (`WaiterTests.Qr_*`) | 3/3 passed |
| Cloud QR tests (`QrOrderingTests`) | 2/2 passed (real cloud + gateway) |
| `RowLevelSecurityTests` + `CatalogTests` | 13/13 passed |
| `ApiFoundationTests` + `DashboardHostingTests` | 6/6 passed (OpenAPI regenerated: `docs/api/cloud-v1.openapi.json`) |
| Till host (`BridgeDispatcherTests`, `PosDatabaseTests`, `PrintQueueRecoveryTests`, `TerminalStore*`) | 54/54 passed |
| Vitest | pos-web 88/88, owner-dashboard 6/6 |
| E2E `auto` | Passed, 19 checks: automatic acceptance, routing once to bar and kitchen, server prices and a price change, client prices refused, idempotent operation ids, two customers at one table (own orders only, one table order) |
| E2E `session` | Passed, 15 checks: isolation between tables and sessions, anonymous / unknown / forged / cross-origin requests refused, rotation and revocation end codes and sessions (page messages "Session terminée", "QR code inactif"), no code or cookie in the cloud log |
| E2E `outage` | Passed, 12 checks: a submission made while the gateway was down (within the window) delivered after the restart; past the window ordering refused (409) and nothing stored; the customer offline while sending: kept, delivered exactly once after reload |
| E2E `layout` | Passed, 53 checks: customer menu and cart at 390×844, 430×932, 844×390, 820×1180, 1180×820, 1024×768, 1280×800, 1366×768, 1440×900, 1920×1080 in light and dark (no overflow, clipping or small controls; send button on screen); dashboard QR screen at the five desktop sizes in both themes; printed sheet; the design's availability switch and toast on Produits |
| E2E `approval` | Passed, 28 checks: "received" never "accepted" before a decision; the waiter's phone accepts (note kept, tickets "Commande QR client"); KDS ready → customer "Prête"; the till's notification card on screen at 1024×768, 1366×768, 1920×1080; refusal with a reason chip, shown to the customer; acceptance from the card merged into the table's order with only the new round sent; a product switched off: "Épuisé" on the till, off the customer menu |
| Debug and Release builds (`scripts/build.ps1`) | Succeeded; Release 0 warnings, 0 errors; `/q` bundle packaged with the cloud |

Defects found and fixed during validation:

- A second, simultaneous acceptance returned success, by replaying the first operation (nothing was dispatched
  twice). It now answers 409 `qr_already_decided`.
- The CSRF header check ran after the body was bound, so a malformed body answered 400. It now runs in the request
  guard, before the body is read, and answers 403.
- The gateway migration duplicated `products.unavailable`, which the till schema adds to the same file.
- The cloud QR tests did not dispose their gateway processes.
- The per-session order limit (6 per minute) was too tight for normal use. It is now 10.
- After the E2E: the waiter request sheet's heading no longer repeats the elapsed time, which wrapped on phones. This
  was a text-only change; it was typechecked and Vitest passed, but the E2E was not rerun.

Reused from earlier runs (unchanged functionality, not rerun):

- the Phase 2.4C–2.4E E2Es: tables-orders, kds, prep-corrections, pos-visual, checkout, print-queue, waiter;
- the other cloud and gateway suites.

The full regression was not run, by design (milestone only).

Not covered:

- real Android and iOS phones;
- the dashboard QR screen at phone width: the dashboard shell's sidebar is fixed-width, which predates this phase.
  The screen is responsive below 1024 px only inside that shell.
- printing on a physical printer: the print stylesheet was checked in emulation.

Outstanding from Phase 2.4E, carried to the MVP regression milestone:

- the waiter PIN layout geometry at 390×844, 430×932, 844×390, 820×1180 and 1366×768;
- signing in again after the final lock (`E2E_WAITER_SCOPE=focus node tests/e2e/waiter.mjs`).

This phase touched the waiter app (QR section, sold-out tiles, exported primitives) but not its PIN or locking code.
