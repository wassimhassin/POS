# 30 — SaaS Subscriptions, Licensing & Activation (Phase 2.5)

> **Status: implemented (targeted validation, 2026-12-05).** ADR-115 to ADR-122.

Plans with configurable entitlements, monthly and annual subscriptions, trials, manual billing for the first Tunisian
customers, and a signed offline license that the branch gateway enforces. An online payment provider is not integrated:
the billing provider contract is ready for one (§5).

## 1. Plans and entitlements

A **plan** is platform data, the same for every organization. It holds:

- prices per month and per year (annual = 10 months);
- the businesses and branches included, and the maximum of each;
- tills and waiter phones per branch;
- the price of each extra business, extra branch and extra till;
- its **features**: `qr_ordering`, `stock`, `waiter_app`, `kds`, `exports`;
- the trial length, the payment grace, the offline grace and the warning delay.

**Add-ons** are optional, either one-time or monthly: installation and training, priority assistance, the touch-screen
till pack, the receipt printer.

Initial catalog (TND, prices in millimes in the database):

| Plan | Month | Year | Included | Max | Tills / phones per branch | Features |
|---|---|---|---|---|---|---|
| Essai (trial, 30 days) | 0 | 0 | 10 businesses, 25 branches | 10 / 25 | 10 / 10 | all |
| Essentiel | 49,000 | 490,000 | 1 business, 1 branch | 1 / 3 | 2 / 0 | stock, exports |
| Pro | 89,000 | 890,000 | 1 business, 1 branch | 3 / 10 | 3 / 4 | all |
| Multi-sites | 249,000 | 2 490,000 | 3 businesses, 5 branches | 20 / 100 | 5 / 8 | all |

Extra prices per month:

| Plan | Extra business | Extra branch | Extra till per branch |
|---|---|---|---|
| Essentiel | — | 39,000 | 15,000 |
| Pro | 30,000 | 69,000 | 15,000 |
| Multi-sites | 25,000 | 49,000 | 12,000 |

The platform changes the catalog with `plan-set` and `addon-set`. A plan can be retired.

**Per-organization overrides.** A subscription can override:

- the extra businesses, branches and tills it bought;
- the tills and phones per branch;
- the payment grace and the offline grace;
- the features.

## 2. Subscription lifecycle

One subscription per organization (RLS). The trial plan starts by itself the first time an organization is seen, for new
organizations and for those created before 2.5. Its 30 days start at that moment.

| State | When | Sales |
|---|---|---|
| `trial` | trial period running | yes |
| `active` | paid period running | yes |
| `grace` | paid period ended, payment grace running (7–10 days by plan) | yes, with a warning |
| `expired` | after the grace (no grace for a trial) | **new sales stop** |
| `suspended` | by the platform (reason recorded) | **new sales stop** |
| `cancelled` | no renewal: runs to the end of the period, then stops | then stopped |

States are **derived from the dates** at read time. No job has to run for a subscription to expire.

**Renewal and activation are payments.** A confirmed period invoice:

- **renews** a running subscription from its current end, so no days are lost;
- **activates** a trial, grace, expired or suspended subscription from the payment date.

Expiry never deletes or hides data. The dashboard reads (sales, reports, status, catalog, team) and CSV exports (if the
plan includes them) remain. On the branch, see §4.

## 3. Enforcement by the cloud

| Action | Refused when | Code |
|---|---|---|
| New business (API) or restore | expired / suspended, or beyond the plan's businesses | `subscription_expired`, `subscription_suspended`, `plan_limit` |
| New branch (API) or restore | expired / suspended, or beyond the plan's branches (organization-wide) | same |
| Activation code for a main till | expired / suspended | same |
| Gateway registration with a code issued earlier | expired / suspended (the code is not consumed) | same |
| QR ordering enabled | feature `qr_ordering` absent | `feature_unavailable` |
| Stock command (dashboard) | feature `stock` absent | `feature_unavailable` |
| CSV report | feature `exports` absent | `feature_unavailable` |

**Never refused:**

- sync events from a branch (no business data is ever lost);
- reading the dashboard;
- settings;
- changes to staff and the catalog.

**Permissions.** `billing.manage` is new and owners only, as the design's role descriptions say. It covers plan change
requests and the invoices. Every member sees the state and the limits.

## 4. The branch license (offline, signed)

The gateway pulls `GET /v1/sync/license` over its authenticated channel, pinned by TLS. It does so at every sync cycle in
tests and every 10 minutes in production. The license is a JSON payload signed by the cloud (ECDSA P-256, SHA-256). It
contains:

- the gateway and branch ids;
- a serial;
- the state;
- the period end;
- the **valid-until** (period end + payment grace);
- the **verify-by** (issue time + offline grace, 168 h by default);
- tills and phones per branch;
- the features;
- the devices revoked from the dashboard or by the platform.

The **signing keys** are generated by the cloud. Their private parts are encrypted with the data key ring. The public keys
reach the gateway with its registration and with every pull, over the pinned channel, and the gateway keeps them as
trusted.

**Accepting a license.** A license is accepted only if all of these hold:

- it is signed by a trusted key;
- it is issued for this gateway and this branch;
- its serial is not lower than the current one. The serial grows only when the entitlements change, so an older, more
  generous license cannot be replayed through the channel.

A rejected license keeps the current one and records the reason.

**Licensing clock** (clock manipulation, restarts). It is the higher of:

- the local clock corrected by the skew measured against the server at the last verification;
- the highest time ever seen, persisted in SQLite.

A clock moved back cannot extend an expired period or the offline grace; the status reports `clockRollback`. A clock moved
forward is corrected by the next verification. Restarts keep everything.

**Evaluation**, in order:

| Condition | Till state | Sales |
|---|---|---|
| Suspended | Abonnement suspendu | stopped |
| now ≥ valid-until | **Abonnement expiré** | stopped |
| now ≥ verify-by | **Vérification requise** (offline too long) | stopped |
| server state `grace` | **Période de grâce** (payment awaited) | allowed |
| not verified for 26 h | **Période de grâce** ("Vérification impossible hors ligne · utilisation autorisée jusqu’au …") | allowed |
| within the warning days | **À renouveler** | allowed |
| otherwise | Actif / Essai | allowed |

A license edited on disk fails its signature, which is checked again on every change, and stops sales until the cloud
sends a genuine license. A gateway that has never received a license (not yet linked, or upgraded from 2.4) keeps selling
for 30 days (bootstrap).

**What stops, and what never stops.**

| Stops (`403 subscription_expired`) | Never stops |
|---|---|
| New orders, more items, a round sent to preparation, accepting a customer QR request | Paying the orders already open (the active checkout), discounts, refunds, cancellations, closing the cash session, history, reports |
| New tills or waiter phones beyond the plan (`terminal_limit`) and waiter phones or kitchen displays without the feature (`feature_unavailable`), checked inside the enrolment transaction | Devices already enrolled, within the plan |

A device revoked in the license is revoked on the branch at once.

**The tills.** `license.get` (bridge) every minute. The design's own components are used:

- the status pill: Abonnement expiré, Période de grâce, the renew dot;
- the notification card on each state change: "Renouvellement proche", "Utilisation hors ligne autorisée", "Abonnement
  expiré", "Abonnement actif";
- the alert dialog **"Prise de commande suspendue"** when an item is tapped while sales are stopped, then a short card
  within 20 s.

The gateway enforces the license whatever the UI shows. The setup wizard explains an activation refused for an expired or
suspended subscription.

## 5. Billing (manual) and providers

**Invoices.**

- A period invoice comes from the plan, interval, extras and monthly add-ons.
- An add-on invoice comes from add-on quantities.
- Invoices are numbered per organization and due in 15 days.
- The customer sees the lines and the payment instructions (`POS_BILLING_INSTRUCTIONS`).

**Payments.**

- Payments are confirmed by the platform: transfer, cash, cheque or card terminal, with a reference and the exact amount.
  A different amount is refused (`amount_mismatch`).
- An invoice is paid once.
- An unpaid invoice can be voided.

**Providers.** `IBillingProvider` has three members:

- `Name`;
- `PaymentInstructions(invoice)`;
- `ValidateConfirmation(invoice, method, reference, amount)`.

`ManualBillingProvider` is the only one. An online provider will add a payment link and a verified notification that
calls the same confirmation, so subscriptions, invoices and licenses do not change.

## 6. Owner Dashboard — Abonnement

The design names the module ("Votre formule, les établissements inclus et vos factures"). It is built from the drawn
screens' blocks:

- **Plan card**: state pill, period, and each limit with its usage bar (businesses, branches, tills and phones per branch).
- **Offline note**: what happens offline and at expiry.
- **Features** and **options**.
- **Plan change** (owners): plan cards, monthly or annual, steppers for extra businesses, branches, tills and add-ons, live
  estimate, note, *Envoyer la demande*, then the open request (withdraw).
- **Invoices** (owners): number, period, amount, status, lines, payment instructions.

**Shell.** A banner on every page while the subscription needs attention: renewal close, payment awaited, expired,
suspended. Abonnement gets a nav badge, and `billing` notifications open the module.

**Établissements.** *Révoquer* on each till or phone, applied by the branch with its next license.

**Reminders.**

- When: 14, 7, 3 and 1 day(s) before the period end, at the payment grace, and at expiry.
- Once each per period.
- Dashboard notification (kind `billing`) and an email to the owners.
- Sent:
  - from the service, by gateway license pulls, dashboard visits, and an hourly worker that lists due organizations
    through `app_billing_due()` (security definer, ids only);
  - by the platform command `billing-reminders` (notification only: the platform role never reads users).

## 7. Platform administration

Platform administration is CLI only. It uses the dedicated platform role `POS_CLOUD_ADMIN_DB` (doc 16) and is never
exposed over HTTP. `--operator <name>` is recorded in every subscription event and audit row.

| Need | Command |
|---|---|
| Customers | `customers` (state, period, branches, open requests, unpaid invoices) |
| Plans, add-ons | `plans`, `plan-set --code … [--monthly-minor --annual-minor --businesses --branches --tills --phones --max-* --extra-*-minor --features --trial-days --grace-days --offline-hours --warn-days --public --retire]`, `addons`, `addon-set` |
| A subscription | `subscription --org`, `subscription-set --org [--plan --interval --extra-* --tills-per-branch --phones-per-branch --grace-days --offline-hours --features a,b\|plan --period-end]` |
| A customer's request | `request-apply --org --request` (applies, issues the invoice(s)) |
| Invoices and payments | `invoice-create --org [--kind period\|addons --addons code=qty]`, `payment-confirm --org --invoice N --method … --reference … --amount-minor …`, `invoice-void` |
| Suspension | `subscription-suspend --org --reason`, `subscription-resume`, `subscription-cancel` |
| Devices | `gateways`, `gateway-revoke` (2.3), `terminal-revoke --org --branch --terminal` |
| Reminders | `billing-reminders` |

## 8. Data and security

- **Tenant tables (RLS):**
  - `subscriptions`, `subscription_addons`, `subscription_events`, `subscription_requests`;
  - `billing_invoices`, `billing_invoice_lines`, `billing_payments`;
  - `terminal_revocations`, `license_issues`.
- **Platform tables (no customer data):** `plans`, `plan_addons`, `license_signing_keys`. They are classified in
  `Tenancy.PlatformTables`.
- **Audit:**
  - every subscription change, invoice, payment, suspension and revocation is a `subscription_events` row plus an
    `auth_audit_events` row;
  - customer requests, cancellations and revocations are audited with the member's session.
- **Gateway migration 16:** `license_keys` and `license_state` (payload, signature, serial, skew, high water, bootstrap).
- **Cloud migration `CloudBilling`.**

## 9. Tests

**Cloud: `BillingTests`.**

| Area | What is checked |
|---|---|
| Plan change | trial; request; invoices; wrong amount refused; payment activates; renewal from the current end; owner-only invoices |
| Limits and states | plan limits; missing features; reminders once each; expiry (activation refused, data readable); suspension and resumption; tenant isolation |
| Signatures | tampered payload or foreign key refused |
| Gateway enforcement | till limit; an open order paid after expiry while new sales are refused; renewal; revocation |
| Tampering and clock | license edited on disk refused; offline beyond the grace (clock +30 h, cloud unreachable): "Vérification requise"; clock moved back (−60 h): still blocked, rollback detected |

**Upgrade.** `CloudSyncTests.Upgrading_a_phase_1_3_gateway…` was fixed: its schema rollback now undoes migrations 11–16.
It proves a Phase 1.3 database migrates through all migrations and exports its orders once.

**E2E.** `E2E_SUBSCRIPTION_SCENARIO=dashboard|pos node tests/e2e/subscription.mjs`.

### Validation results (targeted, 2026-12-05)

Every batch ran sequentially under the memory guard, and test resources were released between batches.

| Area | Result |
|---|---|
| Cloud · billing and entitlements (`BillingTests`, 5) | pass |
| Cloud · sync with the 1.3 → 16 upgrade, API surface (14) | pass, OpenAPI contract regenerated (110 operations) |
| Cloud · dashboard, access control, row-level security (20) | pass |
| Cloud · protocol, multi-tenant, gateway provisioning (15) | pass |
| Cloud · stock, QR, staff (7); payments, installation, cloud security (11) | pass |
| Cloud · structure, lifecycle, catalog (16) | pass |
| Gateway · all classes, 3 batches (83) | pass |
| POS core · bridge (47); pos-web unit tests (91); dashboard unit tests (14) | pass |
| E2E · `subscription` dashboard and pos | pass (Abonnement checked at the 10 required sizes in both themes) |
| Builds · Debug and Release | 0 warnings, 0 errors |

**Fixed during validation:**

- the platform role must never read users or memberships: reminder emails moved to the service (`app_billing_due()`);
- the platform tables are classified for `check-config`;
- change requests bind optional fields before the permission check;
- a platform date correction into the past moves the whole period;
- tests updated for intended changes: function counts, bridge allowlist, registration reply compared by value, plan limits on API-created structure.

**Expiry and existing data.**

- An order opened before expiry is paid after it (gateway test).
- The dashboard's sales, status and reports stay readable after expiry (cloud test).
- On the till, nothing is created while sales are suspended, and sales resume after renewal (E2E).

## 10. Limits and deviations

| Topic | Limit or deviation |
|---|---|
| Payments | No online payment provider (by request). Activation follows a manual confirmation |
| Customer-owned hardware | A local administrator who edits both the trusted keys and the license in the gateway database, or restores an older copy of the database, can extend sales offline. This is bounded by the offline grace, because the high-water clock and the next verification restore the server's decision. The cloud's own checks (activation, structure, features) do not depend on the gateway |
| Platform console | No web console for the platform: administration is the audited CLI on the platform host (least privilege, no internet-exposed cross-tenant surface) |
| Dashboard design | The design draws no Abonnement screen and no expiry banner. They use the drawn screens' blocks and the POS design's wording |
| Invoices | Invoice numbering is per organization; no fiscal invoice document (PDF) is produced |
