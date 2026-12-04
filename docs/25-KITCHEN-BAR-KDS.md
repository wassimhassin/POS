# 25 — Kitchen, Bar, Counter & KDS (Phase 2.4D)

Phase 2.4D sends each order round to its preparation stations and lets them work on it:

- **Cuisine**, **Bar** and **Comptoir**, chosen from each product's destination;
- a **printer registry** per branch, with printers assigned to stations;
- a **Kitchen Display System** (KDS) served by the branch gateway to any browser on the LAN.

The branch gateway is authoritative for preparation tickets, their statuses, the printer registry and the print queue
for station tickets. Everything works over the LAN without internet access. Decisions: ADR-076 to ADR-083 in
[DECISIONS.md](DECISIONS.md).

## Workflows

A station works in one of three ways, configured only through the printer registry:

| Workflow | Configuration | Result |
|---|---|---|
| Printer only | One or more enabled printers have the station as a destination; no display shows it | Tickets print; statuses are changed from the tills ("Marquer prête" / "Marquer servie") |
| KDS only | No enabled printer for the station | Tickets appear on the displays; Paramètres warns "Aucune imprimante active pour : …" |
| Combined | Printers and displays | Both, from the same ticket (one status) |

Before a branch has any printer in its registry, the Phase 1.2 destination printers keep working unchanged.

## Preparation tickets

| Rule | Enforcement |
|---|---|
| Routing | Each line goes to the station of its product's destination (cloud `cuisine` / `bar` / `comptoir` → `kitchen` / `bar` / `counter`). One ticket per (order, station, kind, round). |
| Only new items | "Envoyer" sends only the units not yet sent (ADR-071). Round 2 onward is marked "suite N". A send with nothing new gets `nothing_to_send` and prints nothing. |
| Ticket content | Order number, table or mode (Sur place / À emporter + customer / Comptoir), station, quantities, line notes, operator (or terminal), time. |
| Notes | One note per product line (80 characters max): chips from the design's "Instructions spéciales" plus free text. A note changed after a send goes out with the next round. |
| Corrections | Sent units can only be removed through a correction: the gateway records it (`order_line_voids`, append-only, operator + approver) and issues a **CORRECTION** ticket for the station. Requires branch staff (`staff_required`) and `orders.cancel` or a manager's single-use PIN token. |
| Cancellations | Cancelling an order (ADR-051) issues an **ANNULATION** ticket to every station that received items, and closes its open tickets as `cancelled`. |
| Statuses | `todo` (À préparer) → `preparing` (En préparation) → `ready` (Prêt) → `served` (Servi). Any step forward, or one step back (a mistaken tap); a cancelled ticket is final (`ticket_cancelled`). Corrections and cancellations are only acknowledged ("Vu") or recalled. Finished tickets stay listed on the displays for 15 minutes. |
| Concurrency | Every status change carries an operation id (replayed, never applied twice) and the ticket's expected version (`version_conflict`). |
| History | `prep_events` records every change: who (staff member, terminal or display), from → to, when, operation id. Append-only. |
| Order view | The till shows the least advanced station of the order (Prête à servir once every station is ready) and the per-station detail in the order drawer. |

## Printing

| Rule | Enforcement |
|---|---|
| Durable queue | Station tickets are print jobs written in the same SQLite transaction as the ticket. A restart resumes pending jobs, so nothing is lost and nothing is printed twice. |
| Who prints | The gateway prints station tickets: network printers in raw ESC/POS over TCP (port 9100 by default), USB / Bluetooth printers attached to the gateway's PC through the Windows spooler (a USB or Bluetooth printer is recorded with the till that declared it). Receipts stay in each till's local queue (Phase 1.2); a registry "Ticket" printer for the till replaces its local receipt destination. |
| Retries | Automatic retries with back-off. A failed job raises an **alert** (24 h window) shown in the tills' print panel: Réessayer, Réimprimer (confirmation, prints "RÉIMPRESSION") or Ignorer. Each action has an operation id: a repeated tap does nothing more. |
| Diagnostics | "Tester" prints a test page and records the printer's health (Connectée / Injoignable / Non vérifiée). The gateway probes enabled network printers every 30 seconds. |
| Provisional bill | "Imprimer l'addition" on an open order prints a provisional bill (not a receipt, no payment) and marks the bill as requested. |
| Configuration | Paramètres → Imprimantes (approved design). Name, destinations (Ticket / Cuisine / Bar / Comptoir), connection (USB / Réseau / Bluetooth), address and port, paper width (58 / 80 mm), copies (1..3), cut, enabled. 24 printers max, unique names. Changes need the `reports` permission or a manager's PIN, and are versioned and audited (`printer_revisions`). |

## Kitchen display (KDS)

- **Address:** `https://<gateway>:<port>/kds/` on the LAN, in any recent browser (touch monitor, tablet).
- **Pairing:** `Pos.Gateway kds-pair --name <écran> [--stations kitchen,bar,counter]` prints a single-use code
  (10 minutes). Typing it on the display stores a device cookie: `pos_kds`, HttpOnly, Secure, SameSite=Strict,
  `Path=/kds`, valid 180 days. Devices are revoked with `kds-revoke` and listed with `kds-list`; a revoked display
  returns to pairing at its next request.
- **Request protection:** every change requires the `X-KDS-Request: 1` header and a same-origin `Origin`, so it is
  refused from other sites (CSRF). A display only sees and changes its own stations. The static app carries no data
  and a strict CSP.
- **Live updates:** server-sent events (`/kds/api/events`) announce each preparation revision. A 15-second keep-alive
  keeps the stream open, the browser reconnects by itself, and the display also polls every 20 seconds as a fallback.
  The header shows "En direct" / "Reconnexion…".
- **Screen:**
  - stations filter (Tout / Cuisine / Bar / Comptoir);
  - lanes: En cours / Prêts / Terminés;
  - cards with an elapsed timer, the station, the place, the lines and notes, and one large next-step button;
  - delay indicators: amber from two thirds of the station's threshold, red past it (Cuisine 15 min, Bar and
    Comptoir 6 min);
  - corrections and cancellations are shown first, with banners;
  - the server's clock is used (skew corrected).
- **Design:** built from the approved design system: the POS tokens, typefaces, theme switch, segmented controls,
  radii, shadows and easing. Light and dark themes. Layouts for 1024×768 up to 1920×1080, portrait tablets and phones
  (single column).

## Gateway

| Route | Access |
|---|---|
| `POST /orders/{id}/prep` (order ready / served) | terminal + `orders` |
| `GET /prep/tickets`, `POST /prep/tickets/{id}/status` | terminal + `orders` |
| `GET /printers`, `POST /printers`, `POST /printers/{id}/delete`, `POST /printers/{id}/test` | read: terminal; changes: `reports` or an approval token |
| `POST /print-jobs/{id}/action` (retry / reprint / ack) | terminal + `orders` |
| `/kds/api/pair`, `session`, `logout`, `tickets`, `tickets/{id}/status`, `events` | KDS device cookie (pair: code) |

Error codes include `staff_required`, `version_conflict`, `invalid_transition`, `ticket_cancelled`,
`printer_name_taken`, `too_many_printers`, `duplicate_confirmation_required`, `reprint_not_allowed`, `pairing_invalid`
and `kds_unpaired`.

## Tests

| Level | Coverage |
|---|---|
| Gateway (`PrepKdsTests`) | One ticket per station with notes and operator, and only new items; the versioned and idempotent status workflow; sent units that cannot vanish; display-only stations; printer tests; failures, alerts and retry; duplicate and concurrent sends; crash recovery; KDS pairing, cookie, station scope and revocation. |
| Till (`PrepPrintingTests`) | Ticket layouts (CORRECTION / ANNULATION / RÉIMPRESSION / suite N / notes / provisional bill), printer targets, receipt printer sync, bridge commands. |
| UI (Vitest) | KDS rules (delays, lanes, steps, sorting), notes, corrections, the till's prep status. |
| E2E `kds.mjs` | Fake network printers; printers added in Paramètres; the KDS paired in a headless browser (wrong code, HttpOnly cookie, single-use code, CSRF); per-station tickets and printed content; KDS status flow synced to the till; duplicate and concurrent sends; printer failure, then alert, retry and reprint; gateway restart with a pending job; KDS layout at 7 sizes × 2 themes; revocation. |
| E2E `prep-corrections.mjs` | Cloud staff: printer changes need a manager; correction with a manager's PIN (CORRECTION printed and on the KDS, audited, immutable); cancellation issuing ANNULATION per station. |

## Known limits

- Only the "Imprimantes" section of the design's Paramètres screen is live; the other sections are managed from the
  Owner Dashboard.
- Product modifiers (the design's option groups) are not in the catalog yet; notes cover special instructions.
- Notes and preparation history stay on the gateway; they are not synchronized to the cloud in this phase.
- Station printers must be reachable from the gateway (network, or attached to the gateway's PC).
- Deleting a printer has no undo (it is archived and audited).
