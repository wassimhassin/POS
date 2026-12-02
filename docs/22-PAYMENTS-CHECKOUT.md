# 22 — Payments and checkout (Phase 2.4A)

Phase 2.4A adds payments to shared orders: cash, manual card recording, mixed, partial and split payments, discounts,
refunds, receipts and payment history. The branch gateway is authoritative; tills, the cloud and the UI never decide
amounts on their own. Decisions: ADR-059 to ADR-063 in [DECISIONS.md](DECISIONS.md).

## Model

| Concept | Where | Rule |
|---|---|---|
| Amounts | everywhere | Integer millimes (`long`), bounded by 10⁹. No floating point. |
| Gross | `totalMinor` | Sum of the frozen line totals (prices are snapshots, never re-read from the catalog). |
| Discount | `discount`, `discountMinor` | `pct` (value in thousandths of a percent, 10 % = 10000) or `amount`. Amount = round(gross × value / 100000), half away from zero; must stay below the gross. Changeable only before the first payment. |
| Net | `netMinor` | Gross − discount. |
| Payments | `payments[]` | Append-only: method (`cash`/`card`), amount, tendered, change (cash only), allocation, operator, terminal, time. |
| Refunds | `refunds[]` | Append-only: method, amount (≤ paid − refunded for that method), mandatory reason, operator, approver. |
| Due | `dueMinor` | max(0, net − (paid − refunded)); 0 once paid or cancelled. |
| Paid | `paidAt`, status `paid` | Set when a payment brings the due to 0; final. |

Allocations (optional, checked exactly by the gateway):

- `part`: equal split. The plan (`splitParts`, `splitBaseMinor`) is fixed by the first part paid. Parts differ by at most
  1 millime and the last unpaid part absorbs the remainder. A part can be paid only once.
- `items`: selected units, priced with the discount shared out pro rata. The selection that covers every remaining unit
  pays exactly the rest. Not allowed after a refund (`split_unavailable`).
- `custom`: free amount (labelled "Montant libre").

## Gateway (`OrderService.Payments.cs`, migration 8)

Routes (terminal session; operator session when the branch has staff):

| Route | Permission | Notes |
|---|---|---|
| `POST /orders/{id}/payments` | `payments` | Branch without staff: attributed to the till. |
| `POST /orders/{id}/discount` | staff + `orders` + (`discount` or approval token) | `kind: null` removes the discount. |
| `POST /orders/{id}/refunds` | staff + `orders` + (`refunds` or approval token) | Mandatory reason. |

All three go through the existing `Execute` pipeline: idempotent operation id (`idempotency_key_reused` if the payload
changes), `expectedVersion` (`version_conflict`), `BEGIN IMMEDIATE` writer lock, and an outbox event in the same
transaction (`record_payment`, `set_discount`, `refund`).

Refusals (409):

- payments: `amount_exceeds_due`, `invalid_tendered`, `order_paid`, `empty_order`, `part_already_paid`,
  `part_amount_mismatch`, `split_locked`, `items_exceed_order`, `items_amount_mismatch`, `split_unavailable`;
- discounts: `discount_locked`, `discount_too_large`, `discount_too_small`;
- refunds: `refund_exceeds_paid`;
- lines and cancellation: `order_has_payments` (no line change after a payment), `refund_required` (cancelling with net
  payments), `staff_required`.

SQLite enforces the same invariants: CHECK constraints, `UNIQUE(order_id, seq)`, one row per paid part, triggers that
refuse UPDATE/DELETE of payments and refunds (`financial_record_immutable`), line changes once paid, discount changes
after a payment, and any change to `paid_at`.

The snapshot sent to tills always includes unpaid orders (open or sent to preparation), plus recently settled or
cancelled ones. Backup/restore and recovery import payments and refunds with their original ids (`INSERT OR IGNORE`).

## Cloud (`SyncService`, migration `CloudPayments`)

- `ValidateFinancials` checks every snapshot:
  - discount kind, value and amount (recomputed);
  - contiguous sequences and unique ids;
  - tendered = amount + change, and no change on a card;
  - allocation shapes;
  - refunds ≤ payments per method, and paid − refunded ≤ net;
  - `paid` ⇔ `paidAt` and not cancelled.
- Apply is append-only: every payment or refund the cloud holds must be present and identical, otherwise the event is
  rejected. New ones are inserted with the event's sequence. A paid order never goes back to open or submitted.
- Tables `order_payments` and `order_refunds` have RLS through their order, as `order_lines` do. The
  `app_financial_record_immutable()` trigger refuses UPDATE and DELETE for every role. `orders` gains the discount
  columns, `net_minor` (backfilled), `paid_minor`, `refunded_minor`, `paid_at`, `split_base_minor`, and the
  `ck_orders_*` checks.
- Reports: `GET /v1/reports/branches/{id}/orders?status=paid` returns the discount, payments and refunds.

## Till

- Bridge commands:
  - `checkout.pay`, `checkout.discount`, `checkout.refund`: forwarded to the gateway;
  - `checkout.receipt`: fetches the order from the gateway (cached copy if offline), requires `paidAt`, and queues the
    receipt in the local print queue (`confirmDuplicate` for copies).
- The receipt prints the place, sub-total and discount, each payment ("Espèces · reçu 20,000", "Carte bancaire · Part 1
  sur 3"), the change given, refunds and "Servi par".
- A printer failure only affects the print job. The checkout shows the design's message ("« X » ne répond pas. Le
  paiement reste validé…") and offers "Réessayer l'impression", or "Réimprimer · duplicata" after a sent copy.

## UI (approved design port)

`apps/pos-web/src/checkout/Checkout.tsx` ports the design's checkout (`pos-markup.html` lines 3921–4269, logic
`pos-0.jsx` 3224–3660):

- dialog 1320×728, left column (lines, sub-total, discount, net, recorded payments), amount due, method segment, entry,
  quick amounts, keypad, validate button;
- split/discount side panel (500 px), done screen with the customer receipt;
- the same animations: FLIP from the pay button (420 ms open, 300 ms close), panel slide 420/280 ms with the
  `[data-cps]` stagger, amount, change, payment row, card, success and paper animations, segmented indicator;
- touch, mouse and keyboard: digits, `,`/`.`, Backspace, Delete, Enter (validate / confirm), Escape (close).

`checkoutMath.ts` holds the design's arithmetic (`payCalc`, `payParts`, `payEqual`, `payTarget`, `payEdit`, items amount,
discount checks, cash quick amounts). Discounts always ask for a PIN, as in the design (`co.disc`: confirm mode with the
permission, manager authorization otherwise). The shared-orders panel gains "Encaisser", a payment history with
operator attribution, "Réimprimer le reçu" and "Rembourser" (refund sheet, then a PIN).

### Deviations from the approved design

1. Only **cash and card** are offered. The design's restaurant voucher, cheque and mobile methods are out of scope.
2. **No payment terminal (TPE) integration.** The design's "Simulation TPE" segment is replaced by manual confirmation
   ("Paiement accepté" / "Carte refusée" / "Interrompre") after the terminal's answer.
3. **No "dont TVA" line.** The catalog has no tax data yet.
4. **Refund sheet.** The design has no refund screen. It is built from the approved sensitive-operation sheet
   (CancelOrderDialog) and the checkout's segment and keypad.
5. The main POS screen around the checkout is still the earlier prototype. Only the checkout dialog is the design port.
6. **Offline.** The checkout refuses to collect payments without the gateway, as the design's network guard does.
7. Fonts fall back to system fonts on offline tills (Geist and Newsreader are not bundled).

## Tests

- Gateway `PaymentTests`:
  - cash with change, mixed and partial payments, overpayment refused;
  - concurrent payments from two tills, idempotent replay;
  - equal parts, items pricing, frozen lines, immutability triggers, payable after submit;
  - `staff_required`, and the outbox payload.
- Core `CheckoutMathTests`: rounding, parts, items, and the settled receipt layout. The bridge command list is updated.
- Cloud `PaymentSyncTests`: real gateway → cloud sync of payments, reports, PostgreSQL immutability, rejection of
  inconsistent or altered settlements.
- Web `checkoutMath.test.ts` and `shared.test.ts`.
- E2E `tests/e2e/checkout.mjs`.
