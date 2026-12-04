# 26 — Waiter Mobile Application (Phase 2.4E)

Phase 2.4E lets waiters take orders at the table from a phone or a tablet. This is a mobile-first web app served by
the branch gateway on the LAN, not a native app.

- It works with the branch's staff PINs and permissions.
- The tills, the stations (Cuisine, Bar, Comptoir), the printers and the KDS see the same orders, live.
- It works without internet. It also survives Wi-Fi and gateway interruptions without losing or duplicating an order.

The gateway stays authoritative for orders, rounds, tables, preparation and permissions. Decisions: ADR-084 to ADR-091
in [DECISIONS.md](DECISIONS.md).

## Setting up a phone (once)

1. **Pairing code.** On the gateway's PC, run `Pos.Gateway waiter-pair --name "Téléphone Amine"`. It prints a single-use
   code valid 10 minutes, the authority's fingerprint and the addresses to open.
2. **Trust (first time only).** On the phone, open `http://<PC address>:7480/`. This page only hands out the gateway's
   local authority. Check that its fingerprint matches the printed one, then install it:
   - **Android:** "Télécharger le certificat", then Paramètres › Sécurité › Chiffrement et identifiants › Installer un
     certificat › Certificat CA.
   - **iPhone / iPad:** "Télécharger le profil", then Réglages › Profil téléchargé › Installer, then Réglages › Général
     › Informations › Réglages des certificats › enable full trust.
3. **Open the app.** Open `https://<PC address>:7445/waiter/`, type the code, then add the app to the home screen. It
   then opens full screen with the café's icon.
4. **Sign in.** Each waiter signs in with their own PIN. The phone stays paired for 180 days, until it is revoked.

Other commands: `waiter-list` (phones and their last activity) and `waiter-revoke --device <id>`. A phone can also
forget itself from its menu ("Dissocier ce téléphone").

## Using it

| Screen | What it does |
|---|---|
| Salle | Tables of the selected space, with live states. Free tables are raised, occupied ones show the elapsed time and amount, ready orders are green, and "Addition" (bill requested) is dark. A dot marks a table with an unsent draft. |
| À emporter | Starts a takeaway order (customer name optional) and lists takeaway orders in progress and their drafts. |
| Suivi | Orders being prepared, ready ones first, with each station's state. "Marquer servie" is offered once an order is ready. |
| Commande | The order screen: categories, search and the POS product tiles. A tap adds an item; a long press opens quantity and "Instructions spéciales" (the design's chips plus free text, 80 characters). Phones show the order in the dock and in a sheet; tablets from 900 px wide keep it beside the products. "Envoyer" sends only new items as a new round; "Addition" requests the provisional bill, and prints it when asked. |

Other behavior:

- **Ready notifications.** When a station marks an order ready, the phone shows a notice, vibrates where supported and
  badges the Suivi tab.
- **Operator switching.** The operator menu offers "Changer de serveur", "Verrouiller" and "Dissocier ce téléphone".
  The screen locks after 5 minutes without a touch.
- **Drafts.** Drafts belong to the waiter who wrote them: they reappear at that waiter's next sign-in on this phone.

## Reliability rules

| Rule | Enforcement |
|---|---|
| Nothing lost | Every change to a ticket is written to the phone's storage (per waiter) before anything is sent. A small offline shell lets the app reopen while the gateway or the Wi-Fi is down; data never comes from that cache. |
| Never shown as sent too early | A submission is frozen with its operation id and stays "En attente de la caisse" until the gateway answers; only then do "Envoyé" and the order number appear. |
| No duplicates | The frozen submission is resent unchanged (same operation id) until it is confirmed, after a timeout, a reconnection or a reopened app. The gateway replays the recorded result instead of applying it twice. While frozen, the ticket cannot be edited. |
| No lost updates | Saves carry the order's version. If another till or waiter changed it (`version_conflict`), or opened the same table first (`table_occupied`), the phone puts its own additions on top of the current order and asks the waiter to check, then resend. |
| Live | Server-sent events (`/waiter/api/events`) wake the phone on order, floor, preparation, catalog and staff changes; it also polls every 20 seconds. The header shows "En direct", "N en attente" or "Hors ligne". |
| Internet | Not needed: everything goes through the gateway on the LAN. |

## Security

- **HTTPS that phones trust (ADR-085).** The gateway keeps a local certification authority:
  - P-256, 10 years, one level only.
  - Name-constrained to private IPv4 ranges, `localhost`, `.local` and the PC's name, so it cannot vouch for a public
    site.
  - Its key is DPAPI-protected.

  The authority issues the waiter port's certificate for the PC's current LAN addresses, valid 397 days. It is kept
  across restarts, and re-issued when the addresses change or 30 days before expiry. The tills' port (7443) and its
  pinned certificate are unchanged. The trust port (7480, plain HTTP) serves only `/`, `/ca.crt` and
  `/ca.mobileconfig`: no app, no API, no cookie.
- **Device (ADR-084).** A paired phone is a terminal of kind `waiter`. It has no key pair, so it can never sign in as a
  till. It does not count toward the till limit. Its secret is a random 256-bit value in the `pos_waiter` cookie
  (HttpOnly, Secure, SameSite=Strict, Path=/waiter, 180 days); only hashes are stored. Revocation (CLI or "Dissocier")
  cuts it off at its next request, including on the PIN screen.
- **Staff (ADR-086).** The app requires branch staff (`staff_required` otherwise).
  - The PIN session travels only in the `pos_waiter_op` cookie: HttpOnly, and a session cookie. Any operator header the
    page sends is discarded.
  - A session is bound to its phone; PIN lockouts are per phone and per branch, as on the tills.
  - The gateway locks a phone left idle for 15 minutes; the screen locks after 5.
- **Permissions (ADR-087).** Every operation goes through the tills' services and checks:
  - `orders` to see or change orders;
  - `orders.cancel`, or a manager's approval, to take back sent items.

  The phone's API is a whitelist: no payments, cash, refunds, discounts, printers or floor-plan changes. A gateway
  serves one branch, and the phone only sees that branch.
- **Requests.** Every change requires `X-Waiter-Request: 1` and a same-origin `Origin` (CSRF). There is a strict CSP
  (`default-src 'none'`, self only), rate limits on pairing and the API, and no codes, PINs or secrets in logs.

## Gateway

| Route (`/waiter/api/…`) | Access |
|---|---|
| `pair` | single-use code (rate-limited) |
| `session`, `unpair`, `events` | device cookie |
| `operator/login`, `operator/authorize` | device cookie + PIN (PIN rate limit) |
| `operator/lock` | device cookie |
| `state` (active orders + floor + server time), `catalog`, `orders/{id}` | device + staff with `orders` |
| `orders/save` | device + `orders` (same rules as `/orders/save` on the tills) |
| `orders/{id}/bill` (`print`: provisional bill on the registry's enabled network "Ticket" printer, else flagged for the tills) | device + `orders` |
| `orders/{id}/served` | device + `orders` |

Options for `run`:

- `--waiter-listen https://<ip>:7445|none`: defaults to the address of `--listen`.
- `--trust-port 7480|0`: `0` turns the trust port off.

The installer opens TCP 7445 and 7480 to the local subnet. Error codes include `waiter_unpaired`, `pairing_invalid`,
`csrf`, `https_required`, `operator_required`, `operator_forbidden`, `staff_required`, `table_occupied`,
`version_conflict` and `bill_not_available`.

## Design

The app is built from the approved POS design system:

- tokens, light and dark themes, Newsreader and Geist;
- the product tile (20 px radius, category tint, two-line name, price + DT, accent count badge, press scale);
- table states (raised, accent soft, ink for "Addition");
- segmented controls with the sliding thumb, the dock, the sheets with scrim and easing;
- the staff PIN dialog itself (the till's component; on phones its side panel folds away).

The bottom navigation is the Owner Dashboard's mobile tab bar. Layouts:

- phones in portrait (≥ 360 px) and landscape;
- tablets in both orientations (side cart from 900 px);
- the required desktop sizes.

All screens respect safe areas, keep touch targets of at least 40 px, and avoid horizontal scrolling and global
scaling.

## Tests

| Level | Coverage |
|---|---|
| Gateway (`WaiterTests`) | Trust port and authority (constraints, chain, address, served files only); pairing (wrong and single-use code, CSRF, Origin, cookie flags, hashes only); PIN sessions (forged header ignored, bound to the phone, lock); permissions (`operator_forbidden`); orders shared with tills (attribution, stations, replay, concurrent table, version conflict, ready → served, no payments); bills (flagged, then printed once on the network printer); revocation and unpairing; secrets absent from the log. |
| UI (Vitest) | Drafts (keys, frozen submissions, storage round trip, malformed storage), conflict merge, table states, preparation summary, ready notifications, follow-up ordering, places, pairing code format. |
| E2E `waiter.mjs` | Covers the steps below, with headless Edge phones and tablets and the cloud stopped. |

The E2E steps:

1. Cloud staff, then the internet cut.
2. Trust page fingerprint and certificate chain.
3. Pairing (wrong code, HttpOnly, CSRF) and PIN (wrong, then right).
4. Table order with a note: per-station tickets, printed, on the KDS and the till.
5. A second waiter adds a round, seen live.
6. Two waiters on one free table.
7. Till change during an edit (no lost update).
8. KDS ready, then a notification and "served".
9. Gateway killed during a send, then the app reopened offline, the gateway restarted, and the order applied once.
10. Provisional bill printed once.
11. Operator switch with per-waiter drafts.
12. Layouts at 12 sizes in both themes, plus the PIN screen.
13. Revocation.

### Validation record (2026-12-04, targeted)

| Run | Result |
|---|---|
| Gateway targeted suites: Waiter, PrepKds, TablesOrders, GatewaySecurity, SharedOrder, Payment | 50/50 passed |
| Vitest (pos-web) | 83/83 passed |
| `waiter.mjs`, full scope | **Passed: 115 checks, 0 failures**, covering all 13 steps above at 12 sizes × 2 themes. |
| Two layout fixes made after that run | The order sheet's total and actions became a fixed footer, so they no longer scroll away on short or landscape phones. The phone PIN screen now fills the screen, so the keypad sits under the thumb. |
| `waiter.mjs`, `E2E_WAITER_SCOPE=focus`: re-checks only what those fixes touch | **80 checks passed, 0 failures, before Claude Code stopped the run for low system memory.** See below. |
| Debug and Release builds (`scripts/build.ps1`) | Succeeded (Release: 0 warnings, 0 errors) |

What the focused run confirmed:

- **Order sheet:** at 360×740, 390×844, 430×932, 844×390, 768×1024 and 820×1180, in light and dark, the total and the
  send button stay on screen, with no overlap, clipping or horizontal scrolling.
- **Send:** sending from the sheet still works (confirmed by the gateway, a ticket per station).
- **PIN workflows:** wrong PIN refused, sign-in, operator switch, lock (refused server-side: 403), sign-in with drafts
  kept per waiter.
- **PIN layout:** full screen, keypad 18 px from the bottom edge, at 360×740.

**Outstanding (not run, due to memory):**

- the PIN layout geometry at 390×844, 430×932, 844×390, 820×1180 and 1366×768;
- signing in again after the final lock.

The rest of the focused scope is identical code to the full run, and PIN sign-in itself passed under the new CSS at
390×844. The PIN dialog's class names are styled only by the waiter app (`.wt-pin`, `waiter.css`), so the till's PIN
screen is unchanged, and the POS E2Es were not rerun.

Not run, by design (unaffected by this phase's last changes, or beyond targeted validation):

- the full regression;
- the other screens' E2Es (kds, prep-corrections, pos-visual, tables-orders, checkout, print-queue);
- tests on real Android or iOS devices, which need the CA installed by hand.

**Tracked for the MVP regression milestone** (still outstanding after Phase 2.4F; see doc 27 §7). To finish them once
memory allows:

```
E2E_WAITER_SCOPE=focus node tests/e2e/waiter.mjs
```

It takes about 8 minutes; close memory-heavy apps first.

## Known limits

- **Trust.** Each phone must install the local authority once; Android and iOS require it for any private HTTPS site.
  If the authority is replaced, for example after moving the gateway to another Windows account, phones must install
  the new one. On a network where the PC's address changes often, use a DHCP reservation.
- **Notifications.** Ready notices appear while the app is open and in the foreground. There are
  no system push notifications when the phone is locked, because that would need a push service on the internet.
- **Bills.** Provisional bills are printed by the gateway only on a network printer registered with the "Ticket"
  destination; otherwise the bill is flagged and printed from a till. Payment stays on the tills.
- **Corrections.** Sent items can be taken back from a phone only by a waiter with `orders.cancel`. Otherwise a manager
  does it on a till.
- **Floor plan.** Phones show the tables as a grid of cards by space, not the till's free-form plan. The plan is edited
  on the tills.
- **Untested.**
  - Not tested on real devices: the E2E uses headless Edge, which trusts the waiter certificate's key directly instead
    of an installed authority. Real Android and iOS trust, safe areas, vibration and the home-screen install should be
    checked during the pilot.
  - The gateway's 15-minute idle lock has no automated test; the client's 5-minute lock and the explicit lock do.
