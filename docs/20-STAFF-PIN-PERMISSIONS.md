# 20 — Staff, PIN authentication and permissions (Phase 2.2C)

Owners manage **staff** (waiters, cashiers, managers) in the cloud. Each staff member gets a role, permissions,
branch assignments and a **4-digit PIN**. The cloud sends each branch gateway the staff of **its** branch. Tills unlock
with a PIN **through the local gateway**, so this works without internet. Orders, submissions and cancellations
record the operator who made them, and a manager's PIN authorizes sensitive actions.

The same phase starts the frontend integration:
- the **Owner Dashboard** (Products module on the real catalog API);
- the **POS** operator screens (lock, PIN, switching, manager authorization);
- the **live refresh of the POS product grid** after a catalog synchronization.

Decisions: ADR-047…052. Builds on doc 12/14 (cloud identity), doc 15 (RLS), doc 19 (gateway sync pattern).

**Strict separation:**
- *Cloud users* (owners, admins) sign in to the dashboard with an e-mail, a password and TOTP (doc 12).
- *Staff* are **not** cloud users. They have no e-mail and no password, and cannot call the cloud API.
- A staff PIN is only accepted by the branch gateway, for a till that gateway has enrolled.
- No credential of either kind is accepted by the other system.

**Not in this phase:**
- payment attribution (there are no payments yet);
- a kitchen ticket for cancellations;
- PIN gating of offline local sales (POS without gateway);
- staff screens in the dashboard (the API is ready).

---

## 1. Model

| Concept | Where | Notes |
|---|---|---|
| Staff member | cloud `staff_members` (RLS) | display name, role, permissions, status (active/deactivated), version |
| Branch assignment | cloud `staff_branch_assignments` (RLS) | a member works only in the branches they are assigned to |
| Roles | `caissier`, `serveur`, `manager` | each role has a standard permission set; an owner may adjust the permissions |
| Permissions | `orders`, `orders.cancel`, `payments`, `refunds`, `discount`, `reports` | only `orders` and `orders.cancel` are enforced in this phase |
| PIN | 4 digits, issued by the cloud | returned **once** at creation or reset; weak PINs (repeated digits, sequences) are never issued; unique per business |
| Staff revision | `businesses.staff_revision` | incremented by PostgreSQL triggers on every staff write (as the catalog revision, ADR-044) |

API (`staff.read` to list and read, `staff.manage` to write): `v1/organizations/{org}/businesses/{biz}/staff`.
- `GET /roles`;
- list (`?includeDeactivated`), `POST` (201: `{ member, pin }`), `GET /{id}`;
- `PATCH` (expected version);
- `/reset-pin`, `/deactivate`, `/reactivate` (each `{ expectedVersion }`).

## 2. PIN storage

- The cloud never stores a PIN. It stores a **keyed verifier**: `HMAC-SHA256(key_business, "pos-staff-pin-v1\n{business}\n{pin}")`.
- `key_business` is a random 32-byte key per business. It is sealed with the cloud data keys (`POS_CLOUD_DATA_KEYS`, purpose `staff-pin-key`).
- With 10⁴ possible PINs, an unkeyed hash would be reversed instantly. The key keeps a database dump useless without the data keys.
- The gateway receives the key with the snapshot and protects it with **DPAPI** (machine scope, entropy `PosSaaS.Gateway.StaffPin.v1`).
- The gateway database therefore holds only verifiers, and a copy of the file alone cannot recover a PIN.
- PINs and verifiers never appear in logs, audit details, error messages or bridge payload logs.

## 3. Synchronization (cloud → gateway)

`GET /v1/sync/staff?known=R` (gateway credential; the branch is derived from it under RLS) returns:
- the active members **assigned to that branch** (id, name, role, permissions, verifier);
- the revision, the business PIN key and a SHA-256 of the canonical content;
- or nothing when the revision is unchanged.

The gateway's handling of a snapshot:
- It polls on the catalog cadence.
- It verifies the schema, hash, business, branch and revision.
- It replaces the whole staff list in **one transaction** (an older revision is ignored; a same-revision different hash is refused).
- It then calls `OperatorAuth.Reload`. This **revokes** the sessions and pending approvals of members who disappeared (deactivated or unassigned) and notifies the tills (`staffChanged`).

The tills of a branch must stay usable during an outage:
- The last valid staff list stays in service through outages and refusals.
- Staff becomes **required** on a gateway as soon as its list has at least one member.
- An empty list (a new business, or before the first synchronization) keeps the pre-2.2C behaviour.

## 4. Operator sessions (gateway)

- **Sign-in** (`POST /operators/login {pin}`) creates a session of at most 12 h for that till. It is held in memory (a gateway restart signs everyone out).
  - The session token comes back to the till.
  - The till sends it in `X-Pos-Operator`. It is never persisted on the till.
- **One operator per till.** Signing in replaces the current operator (*switching*).
- **Lock:** the operator can lock the till; it also locks automatically after 5 min without activity.
  - The till keeps the current order on screen.
  - Locking ends the gateway session.
- **Required permission:**
  - every order mutation needs a signed-in operator with `orders` (`403 operator_required` / `operator_forbidden`);
  - a cancellation needs `orders.cancel`, or a manager's authorization.
- **Attribution:**
  - `shared_orders` records `created_by`, `submitted_by`, `cancelled_by`, `cancel_approved_by` (operator id and name) and `updated_by_operator_name`;
  - each `operations` row records its `operator_id`;
  - each sync event carries its operator to the cloud (`orders.*_operator_*` columns, `sync_events`).

## 5. Rate limiting and lockout

The PIN space is small, so guessing is bounded at three levels:

| Level | Rule |
|---|---|
| Per till | 5 wrong PINs → till locked for 30 s, doubling on each new lockout, up to 15 min |
| Per branch | 15 wrong PINs within 15 min (all tills) → every till locked for 5 min |
| Per IP | 30 PIN requests per minute (`PinRateLimit`), before any verification |

The lock state lives in SQLite (`pin_guard`), so a restart does not reset it.

Each failure and each lockout is written to `staff_audit` (`pin_failed`, `pin_lockout`, never the PIN). A lock answers
`423 pin_locked` with the remaining time.

## 6. Manager authorization

`POST /operators/authorize { pin, action, orderId }` returns an **approval token**:
- single use, valid for 2 min;
- bound to the till, the action and the order;
- issued only when the PIN belongs to a member with the permission for that action.

The action then sends the token (`/orders/{id}/cancel { reason, approvalToken }`):
- The gateway consumes it within the order transaction.
- A wrong, expired, replayed or mismatched token gives `403 approval_invalid`.
- A PIN without the right gives `403 approval_forbidden`.
- A manager with `orders.cancel` cancels without a token.

The audit is written **after** commit. A write on another SQLite connection inside the order transaction would wait for
the busy timeout.

**Cancellation:**
- requires staff to be configured (`409 staff_required`) and a reason (1–200 characters);
- `cancelled` is a computed status (`cancelled_at` set);
- a cancelled order refuses every later change (`409 order_cancelled`);
- the cancellation is synchronized to the cloud, where report filters accept `status=cancelled`.

## 7. POS screens

These are the approved "Premium Café POS" designs, scoped under `.pos-design`:
- **Lock screen and PIN keypad**: 760×560 sheet, 4 slots, shake on refusal, physical keyboard accepted, input masked.
- **Operator chip** in the header, with lock and switch actions.
- **Cancellation dialog**: reason chips or free text, then the manager authorization keypad.

The till holds the operator only in memory and drops it when the gateway answers `operator_required`. New orders are
blocked while it is locked.

**Live product grid:**
- When the gateway snapshot carries a new `catalogRevision`, the UI reloads its product list.
- The UI shows "Carte mise à jour depuis le cloud."
- Before this fix, the grid only changed after a restart.

## 8. Owner Dashboard (Products module)

`apps/owner-dashboard` (Vite, React, TypeScript) reproduces the approved "Premium POS Owner Dashboard":
- design tokens (light and dark), Geist and Instrument Serif type, the "Votre *carte*" page;
- search, category chips, grouped rows, the editor sheet and its animations;
- it is connected to the real catalog API: list, create, edit (expected version, conflict message), archive and restore;
- prices are entered in DT with a decimal comma and stored in millimes.

Sign-in uses the e-mail and password, then TOTP or a recovery code. Other modules show as "bientôt disponible" and are
not faked.

**Hosting:**
- The cloud API serves the build **under `/app`** from its own origin. The session cookie is `__Host-`, `SameSite=Strict`, with an Origin check, so a different origin cannot sign in.
- `scripts/build.ps1` builds the dashboard, and `Pos.Cloud.csproj` copies `apps/owner-dashboard/dist` to `dashboard/` in the output. `POS_CLOUD_DASHBOARD_DIR` overrides the location.
- The static files are registered before authentication and only under `/app`, so deny-by-default and the JSON errors of every other path are unchanged.
- Responses carry a strict CSP (scripts `'self'`; fonts from Google Fonts only), `X-Frame-Options: DENY`, `nosniff` and `no-referrer`.
- Hashed assets are cached as immutable, and `index.html` is `no-cache`.

## 9. Validation (targeted)

**Cloud** (`Pos.Cloud.Tests`):
- `StaffTests`:
  - API, PIN returned once, verifiers only;
  - end-to-end PIN sign-in, attribution, manager authorization, replay, revocation, no PIN in logs or audit;
  - till and branch lockout surviving a restart.
- `DashboardHostingTests`.
- `CloudSyncTests` (v1→v6 gateway upgrade).
- `CatalogSyncTests`, `CatalogTests`.
- `RowLevelSecurityTests` (new tenant tables).
- `AccessControlTests`.
- `ApiFoundationTests` (OpenAPI snapshot, 74 operations).

**Gateway and POS:** `Pos.Gateway.Tests`, `Pos.Core.Tests`, Vitest (POS 27, dashboard 4).

**E2E** `tests/e2e/staff-dashboard.mjs`:
- owner account with TOTP; staff created in the cloud; gateway synchronization;
- POS pairing, then the lock screen;
- wrong PIN refused, then the waiter's PIN accepted;
- the owner signs in to the dashboard **in Edge** with MFA and changes a price;
- the **POS grid shows it live**;
- an order is attributed to the waiter;
- her cancellation is refused with her own PIN and authorized with the manager's;
- the cancellation is synchronized to PostgreSQL with both ids;
- lock and unlock; deactivation in the cloud re-locks the till and the PIN is refused;
- no PIN in the POS logs.

Also run: `catalog-sync.mjs`, `cloud-sync.mjs`.

## 10. Known limits

- A 4-digit PIN relies on the lockout above; longer PINs are a configuration change (`StaffPins.Length`) plus a re-issue.
- Operator sessions are in memory: a gateway restart signs everyone out (the tills show the lock screen).
- A till that has never had a gateway (direct local sales) is not PIN-gated.
- Cancellation produces no kitchen ticket yet (printer routing phase).
- Payments, refunds and discounts are declared permissions without screens yet.
