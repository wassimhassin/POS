# 23 — Cash sessions (Phase 2.4B)

Phase 2.4B adds cash sessions to every till: the opening float, deposits and withdrawals, the blind count, the closing,
its discrepancy and report, and the history. The branch gateway is authoritative and computes every amount; the cloud
receives the sessions through the existing outbox, and the till shows them on the approved "Ouverture & Clôture de
caisse" screen. Decisions: ADR-064 to ADR-069 in [DECISIONS.md](DECISIONS.md).

## Rules

| Rule | Enforcement |
|---|---|
| One open session per terminal | Partial unique index `ux_cash_sessions_open (terminal_id) WHERE status = 'open'` on the gateway; concurrent openings → exactly one wins, the other gets `cash_session_open`. |
| No sale outside a session | `POST /orders/{id}/payments` refuses `cash_session_required` when the paying terminal has no open session. Payments and refunds record `cash_session_id`. The till opens the register instead of the checkout. |
| Movements need a reason | `in` / `out`, amount > 0, reason from the design's list or "Autre" + note (`reason_required`). A withdrawal larger than the expected cash is refused (`cash_insufficient`). |
| Expected cash | float + cash payments − cash refunds + deposits − withdrawals, integer millimes, computed by the gateway inside the writer lock. |
| Blind count | The expected amount is masked (`masked: true`, `expectedMinor: null`) for operators without `reports`. Recording a count reveals its own comparison (`lastCount`). Denominations: the design's 13 (`b50`…`p10`), 0..9 999 pieces each; or a manual total. |
| Stale count | A count is valid for closing only if no cash moved since (`count_stale` otherwise); recounts are numbered. |
| Closing | Requires a current count (`count_required`) and, for a difference, a reason. Final: the report (`report_json`) is frozen and the row can no longer change. |
| Manager approval | "Manager" = the `reports` permission. A withdrawal or a closing by an operator without it requires a manager's single-use approval token (ADR-051) bound to the session id; a branch without staff can do everything, attributed to the till. |
| Other terminals | A session is managed only from its own terminal (`cash_session_other_terminal`); history is readable by the branch. |
| Immutability | SQLite and PostgreSQL triggers: movements and counts append-only, a closed session final, identity columns (id, number, terminal, float, opening) immutable, no delete. |

## Gateway (`CashSessionService.cs`, migration 9)

Routes (terminal session; operator session when the branch has staff):

| Route | Permission |
|---|---|
| `GET /cash-sessions/current`, `GET /cash-sessions`, `GET /cash-sessions/{id}` | `orders` |
| `POST /cash-sessions` (open) | `payments` |
| `POST /cash-sessions/{id}/movements` | `payments`; `out` also `reports` or an approval token |
| `POST /cash-sessions/{id}/counts` | `payments` |
| `POST /cash-sessions/{id}/close` | `payments` + (`reports` or an approval token) |

Every mutation uses the order pipeline's guarantees: idempotent operation id (`idempotency_key_reused` if the payload
changes; a replay returns the recorded result), `expectedVersion` (`version_conflict`), `BEGIN IMMEDIATE` writer lock,
and the outbox event in the same transaction: `cash_session_opened`, `cash_movement`, `cash_count`,
`cash_session_closed`, each carrying the full session snapshot. Crash recovery re-imports cloud-confirmed operations
(`GatewayStore.Recovery`) exactly like order operations.

## Cloud (`SyncService`, migration `CloudCashSessions`)

Tables `cash_sessions`, `cash_movements`, `cash_counts` (keys `(branch_id, id)`, unique session number per branch and
`(session, seq)` per child), RLS by organization (children through their session), the same immutability triggers and
`app_cash_session_guard()` (no delete, final once closed, identity immutable). A snapshot is accepted only if:

- the movements and counts already held are present and identical (append-only), sequences are contiguous and
  denomination counts add up to the counted amount;
- closing fields are present exactly when the session is closed, with a reason when there is a difference;
- the version never goes back and a closed session is never reopened or changed.

Payments and refunds store `cash_session_id`. Reports: `GET /v1/reports/branches/{id}/cash-sessions?limit=` (report key).

## Till

`Pos.Core` bridge commands `cash.current`, `cash.list`, `cash.get`, `cash.open`, `cash.movement`, `cash.count`,
`cash.close`, `cash.print` (all sales-gated: refused before setup and while locked). Cash operations are never recorded
offline: without the gateway the register shows the design's "Gateway indisponible" state and refuses.

`cash.print` prints the closing report ("RAPPORT DE CLOTURE", receipt-kind job, the receipt destination) from the
gateway's closed session, never from UI data. A cashier's copy is blind (no expected amount or difference), a
manager's carries both; a second print is a numbered DUPLICATA. A printer failure leaves the closing untouched.

## UI (approved design port)

The register is the design's `register` view, converted from the export's markup by `scripts/design-to-jsx.mjs`
(`register/register.design.html` → `RegisterView.tsx`): inline styles kept verbatim, `sc-if`/`sc-for` turned into JSX,
`style-active` into generated classes. Sample data is replaced by bindings through
`register.design-replacements.json`. Behaviour (`registerVm.ts`, `Register.tsx`) reproduces the design's `rg*` methods:
opening keypad and quick floats, movement drawer, review → blind count → comparison → confirmation → report, history
with filters and read-only drawer, toasts, keyboard, and the animations (`didUpdateRegister`, drawer slide-ins,
count-up, report ticket drop).

Also restored in this phase:

- the approved Light/Dark switch (`lib/theme.ts`, `html[data-pos-theme]`, remembered per till), in the register header
  and the main header;
- the design's typefaces, bundled locally: Newsreader and Geist (SIL OFL 1.1, `@fontsource-variable/*` 5.3.0, pinned),
  registered under the design's family names in `fonts.css`; no web font is fetched;
- the design's hidden scrollbars, scoped to migrated screens.

### Responsive behaviour

The design scales its whole frame below its reference size; CLAUDE.md forbids global scaling. The view keeps every
fixed column of the design as a `var()` fallback (exact at 1366×768 and wider) and `register/register.css` narrows the
side columns below 1200 px (active view 292/318 px, count keypad 300 px, report ticket 360 px, opening keypad 380 px,
3-column denomination grid). The prototype header compresses below 1280 px (icon-only "Caisse", avatar-only operator).

Validated by `tests/e2e/cash-session.mjs` at 1024×768, 1280×800, 1366×768, 1440×900 and 1920×1080 for the opening,
active, count, report and history views: no horizontal scroll, no control outside the window, no clipped button.

### Design preview

`scripts/design-preview.mjs` serves an export read-only on loopback and drives headless Edge over CDP (the exports
cannot run from `file://`). `shoot <outDir> pos steps.json` captures named states at the five sizes for comparison.

## Fixed along the way

- **SignalR keep-alive race (since Phase 1.3).** Tills drop the hub after 15 s without a message, while the gateway
  pinged only every 15 s (default), so idle tills flickered offline and refused operations for a moment. The gateway now
  pings every 5 s.
- **Printing outcome of the closing report** follows the job like the checkout receipt (`waitForPrintJob`, shared).

## Tests (targeted)

| Suite | Coverage |
|---|---|
| `Pos.Gateway.Tests` `CashSessionTests` (7) + `PaymentTests` | No sale outside a session; concurrent openings; exact expected cash (179 672 millimes); reasons; over-withdrawal; idempotent replay and concurrent withdrawals; blind count, stale count, recount; balanced close; immutability triggers; outbox payloads. |
| `Pos.Cloud.Tests` `PaymentSyncTests`, `RowLevelSecurityTests`, `ApiFoundationTests`, `CloudSyncTests` | Session, movements, counts and frozen report synchronized; RLS on the three tables; API surface; upgrade path. |
| `Pos.Core.Tests` | Bridge allowlist; closing report layout (32 columns, DUPLICATA); `PrintService` manager and blind reports. |
| `pos-web` vitest | Count totals and requests, keypad, expected-cash breakdown = gateway figure, blind report, history filters, view model masking, `css()`. |
| `tests/e2e/cash-session.mjs` | Full flow on a real till, gateway and cloud (see the file header), five resolutions. |
| `tests/e2e/checkout.mjs` | Updated: opens a session before paying. |

## Remaining limits

- The main sale screen is still the prototype shell (pre-existing); only the register, checkout and PIN screens follow
  the design. The register opens from the header ("Caisse") rather than the design's main menu, which is not ported.
- Denominations are fixed to the design's TND list; no per-business configuration.
- The duplicate state of a report is known to the till that printed it (local print queue); another till reprinting
  the same session prints an original.
- Cash sessions are not shown in the Owner Dashboard yet (API available).
