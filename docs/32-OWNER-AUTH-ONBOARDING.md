# 32 — Owner Dashboard authentication and onboarding

Status: implemented and validated (targeted): journey E2E and the affected cloud test classes pass (§5).

## 1. Links
Every security e-mail links into the dashboard (`{POS_CLOUD_PUBLIC_ORIGIN}{CloudHost.DashboardPath}/auth/…`;
the public origin stays an origin without a path):

| Mail | Link |
|---|---|
| Address verification (24 h, single use) | `/app/auth/verify-email#token=…` |
| Password reset (1 h, single use) | `/app/auth/reset-password#token=…` |
| "Not you?" / existing address notices | `/app/auth/forgot-password` |
| Owner invitation (CLI `owner-invite`, 72 h) | `/app/auth/accept-invite#token=…` |
| Member invitation (dashboard, 72 h) | `/app/auth/join#token=…` |

The cloud already serves any extension-less path under `/app` as the dashboard (same CSP and headers).

## 2. Screens (`apps/owner-dashboard/src/auth`)
Sign-in (two steps, "Mot de passe oublié ?", "Créer un compte", resend verification when the address is not verified),
registration, "Vérifiez votre boîte", verification result, forgot / reset password, invitation intro, mandatory two-step
verification (QR + key for manual entry), recovery codes (copy, download, confirmation required), invitation accepted /
refused. Routes: `/app/auth/{sign-in,register,verify-email,forgot-password,reset-password,accept-invite,join,two-step}`.

Order after any sign-in: a pending invitation requires enabled two-step verification and is then accepted; a member
without two-step verification must enable it (the API only allows enrolment until then); then the dashboard.

## 3. Security
- Tokens are read once from the fragment and removed from the address bar; never displayed or logged.
- A pending invitation token is kept in `localStorage` (≤ 72 h, cleared on acceptance or refusal) so the invitee can
  register and verify, possibly in another tab, without reopening the mail. It grants nothing alone: the server accepts
  it only from a signed-in, verified account with the invited address and enabled MFA.
- No change to sessions, CSRF/Origin checks, cookies, tenant isolation or MFA rules; no new endpoint. Expired, used,
  revoked, unknown and wrong-address tokens get the same answer (no enumeration); the UI says so in plain French.
- One verification request per token even under React development double effects; the TOTP setup is started once (a
  second start would replace the secret shown).

## 4. Design
No approved auth screens exist in the design export; every screen extends the approved Phase 2.2C sign-in composition
(400 px column, "p" mark, Instrument Serif 40 px title with one italic word, dashboard fields, 46 px solid button, inline
error line, `rise` motion, design tokens for both themes). The theme saved in Paramètres now applies before sign-in.
Deviations: secondary actions are underlined text buttons (40 px touch height); state icons reuse the mark's tile with a
soft tone; the QR card and recovery-code list use the dashboard's surface/line/shadow tokens.

## 5. Validation
- `tests/e2e/auth-onboarding.mjs`: PASS (51 checks) — owner invitation → registration → verification (reuse refused) →
  sign-in → mandatory MFA (wrong code refused) → recovery codes → acceptance → dashboard; reused invitation refused;
  member invitation journey (manager); password reset (mismatch, single use, expiry, sessions closed, MFA still
  required); malformed/missing/unknown tokens; unknown address answer; layouts at 1024×768, 1280×800, 1366×768,
  1440×900, 1920×1080, 820×1180, 1180×820, 390×844, 430×932, 844×390 in both themes; no secret in the cloud log.
- Dashboard unit tests (incl. `auth/route.test.ts`) and typecheck: pass; Release bundle builds.
- Cloud `UserAuthTests`, `UserMfaTests`, `AccessControlTests`, `HardeningTests` (link paths updated): 17/17 pass.
