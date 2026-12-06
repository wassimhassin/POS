# 31 — Final MVP validation, installer and release readiness (Phase 2.6)

Status: **locally validated MVP release candidate 0.4.0 (unsigned development build)**. It is **not production-ready**:
see §8 (production blockers) and §7 (physical pilot checklist). Every result below was obtained on Windows 11 PCs with
loopback networking — no physical POS hardware, printers, second PC or phones.

## 1. Functional audit (PRD §14 acceptance scenarios)

| # | Scenario | Status | Evidence |
|---|---|---|---|
| 1 | Staff order: variant with extras, kitchen/bar routing | **Partial** — routing ✓; **variants and modifier groups not implemented** (§6) | E2E `prep-corrections`, `kds`; `PrepKdsTests` |
| 2 | QR approval | ✓ | E2E `qr` approval; `WaiterQrTests` |
| 3 | QR direct | ✓ | E2E `qr` auto |
| 4 | Add-on order: only new items ticketed, same session | ✓ | E2E `qr` session; `TablesOrdersTests` |
| 5 | Cancellation after dispatch: change ticket, audit kept | ✓ | E2E `prep-corrections` |
| 6 | Split checkout, cash session reconciles | ✓ | E2E `checkout`, `cash-session`; `PaymentTests`, `CashSessionTests` |
| 7 | Mobile card via certified provider | **Not implemented** — card recorded manually at the till after the terminal's answer; needs a validated Tunisian provider | doc 22 |
| 8 | Two registers, one gateway, no double close | ✓ | `SharedOrderTests`; reliability L1 |
| 9 | Offline WAN: POS, waiter, kitchen continue; sync once online | ✓ | E2E `lan-gateway`, `cloud-sync`, `stock` offline; reliability L2, R3 |
| 10 | Gateway failure: persisted work recovers, unsafe actions blocked | ✓ | E2E `restart-persistence`; `GatewayRecoveryTests`; reliability L3, R1; installed service restart (§4) |
| 11 | Multi-branch reports, manager scoped | ✓ | `DashboardTests`, `AccessControlTests`, `RowLevelSecurityTests` |
| 12 | Stock movement on sale; variant/modifier rules | **Partial** — product-level stock ✓; variants/modifiers N/A (§6) | E2E `stock`; `WaiterStockTests` |
| 13 | Subscription: unauthorized terminal refused, offline grace, expiry | ✓ | `BillingTests`; E2E `subscription` |
| 14 | Onboarding: install signed app, activate, printer, test sale | **Partial** — install, activation, printer detection, wizard ✓; **unsigned**; test sale manual | E2E `installation-wizard`; §4 |

Other PRD items not implemented: tips (optional); Arabic RTL and English (French only); secure automatic updates
(manual Setup.exe major upgrades); fiscal receipt/VAT validation (needs a Tunisian professional); platform web console
(CLI only, ADR-122).

### Defects found and fixed in this phase
1. **Gateway licensing check wrote to SQLite inside order and enrolment transactions** (2.5 regression). Under load an
   order waited for its own write lock until the till timed out ("La passerelle ne répond pas"). Found by reliability
   L5/R3. The check is now write-free; the sync worker persists the clock's high water outside any transaction
   (`LicenseService.PersistClock`). Clock-rollback protection unchanged (BillingTests).
2. **Gateways older than 2.5 could not be activated by the current cloud** (found by the installer upgrade test).
   Gateways deserialize cloud replies strictly (unknown members refused); the 2.5 registration reply carried
   `licenseKeys`, so a 0.3.x gateway answered "Requête invalide" although the cloud had registered it (one orphaned
   registration per attempt). The reply no longer carries keys (null is never serialized); gateways trust the keys from
   their first `/v1/sync/license` pull over the same pinned, authenticated channel. ADR-123.
3. **Waiter PIN screen on a phone held sideways (844×390)** did not fill the screen (outstanding 2.4E check): the
   landscape rule now removes the dialog padding and uses the full dynamic viewport height.
4. **Demo/VS**: the local demo seeded the manager approval before staff reached the gateway and without a signed-in
   operator; a debugging line printed an approval token. Fixed (waits, cashier sign-in, no token output).

### Tests brought up to date (not weakened)
- Reliability L2 counts order events only (the branch also publishes its device list since 2.4H).
- Installation wizard E2E reads the approved design's tiles and operator chip (2.4C port).
- QR layout and stock offline scenarios wait for the page / the cloud acknowledgment instead of racing them.
- Dashboard and subscription layout scenarios wait for web fonts (icon ligatures measured before the font loaded).
- Gateway setup/pairing tests probe the local gateway like the wizard (every 3 s) instead of once, which failed when
  ~20 test gateways start at once on a slower PC. Provisioning test asserts the registration reply carries no keys.

### Known mixed-version behaviour (documented, not a defect)
A gateway older than the cloud keeps selling with its current catalog when it cannot read a newer catalog snapshot
("Catalogue non vérifié (le catalogue en service est conservé)"); it applies the cloud catalog after its upgrade.
Observed with 0.3.1 against the 0.4.0 cloud. Rule for future phases (ADR-123): gateway-facing replies may not gain
members that existing gateways must parse; add endpoints or negotiate instead.

## 2. Design audit
- POS: `pos-visual` E2E (approved export port, both themes, required sizes) ✓; subscription states ✓.
- Owner Dashboard: `dashboard` layout and `subscription` dashboard scenarios — 1024×768, 1280×800, 1366×768,
  1440×900, 1920×1080, tablets 820×1180 / 1180×820, phones 390×844 / 430×932 / 844×390, both themes: no overflow,
  clipping or horizontal scroll ✓.
- Waiter app PIN (outstanding 2.4E): 360×740, 390×844, 430×932, 844×390, 820×1180, 1366×768 ✓ (full screen, keypad
  under the thumb on phones).
- Known deviations (unchanged, reported earlier): waiter phones show table cards instead of the floor plan; in-app
  notifications only; refund sheet built from the sensitive-operation sheet; only cash and card; fr-FR amounts below
  10 000 have no thousands separator.

## 3. Regression results (Phase 2.6, sequential batches)

| Suite | Result |
|---|---|
| Cloud: auth, MFA, hosting, hardening, recovery, sync (incl. Phase 1.3 → migration 16 upgrade), payment sync, provisioning, billing, installation | all pass (2.5 batches reused for unchanged areas; re-run where touched) |
| Cloud reliability L1–L5, R1–R4 (`POS_RELIABILITY=1`) | 9/9 pass after fix 1 |
| Gateway (all classes) | 84/84, twice in a row |
| POS core | 154/154 |
| pos-web unit / dashboard unit / typechecks | 91 / 14 / clean |
| E2E | lan-gateway, cloud-sync, restart-persistence, catalog-sync, checkout, cash-session, tables-orders, prep-corrections, print-queue, kds, staff-dashboard, installation-wizard, pos-visual, qr ×5, stock ×3, waiter (focus), subscription ×2, dashboard ×5, release-no-remote-debugging — all pass |
| Builds | Debug and Release: 0 warnings, 0 errors |
| Dependencies | `npm audit --omit=dev` 0 vulnerabilities (pos-web, owner-dashboard); `dotnet list package --vulnerable --include-transitive`: none |
| Secrets | no keys, certificates, databases or credentials tracked; fault-injection switches compiled only in Debug |

Not run: the waiter E2E full scope (focus scope run; full scope passed in 2.4E), hardware test (needs a printer).

## 4. Installer
`.\scripts\package.ps1` → **`release\PosSaaS-Setup-0.4.0-dev-unsigned.exe`**, 88 035 012 bytes, SHA-256
`A3FC5115F7DE1B30908D2F79E730A04E3C7F3F0B5C3B724AD1F6D18DC55D4BBF` (also in the `.sha256` file), not signed.
Contents: POS (self-contained WPF + WebView2 UI), gateway service with the KDS and waiter web apps, WebView2
bootstrapper. Firewall (local subnet): 7443/tcp, 7444/udp, 7445/tcp, 7480/tcp. The Owner Dashboard and the customer QR
menu are served by the cloud.

Elevated validation on a Windows 11 Home PC (2026-12-06), against the local demo cloud:

| Step | Result |
|---|---|
| Clean install 0.3.1 (silent) | service `PosSaaSGateway` running, automatic, `NT SERVICE\PosSaaSGateway`; shortcut; business mode; 2 firewall rules |
| Activation of the installed 0.3.1 gateway (loopback setup endpoint, owner code) | failed before fix 2, ✓ after |
| Upgrade 0.3.1 → 0.4.0 | ✓ same gateway id and TLS certificate, cloud link kept, signed license received (migration 16), cloud catalog applied, KDS/waiter apps, 4 firewall rules |
| Crash recovery | gateway process killed → restarted by the service manager after 12 s |
| Downgrade to 0.3.1 | refused (exit 1638) |
| Uninstall | service, firewall rules, shortcut, registry removed; `ProgramData\PosSaaS` kept |
| Reinstall 0.4.0 | same identity (certificate `636A15C3…`), cloud link, license, catalog; online in the cloud |

These steps ran on the build made just before fix 2's final form (SHA-256 `7E086876…`); the shipped build differs only
by the serialization attribute that omits the null key list (a reply the gateway reads, not writes). A last elevated
install/uninstall of the shipped build was declined at the UAC prompt and is listed in §7.

## 5. Local demo and Visual Studio
Prerequisites: README §Prerequisites (.NET 10 SDK, Node 22+, PostgreSQL binaries, Edge). From the repository root:

```powershell
.\scripts\build.ps1                 # Debug: POS UI, dashboard, cloud, gateway, POS
node scripts/demo.mjs               # first run seeds the demo (~1 min); Ctrl+C stops everything
node scripts/demo.mjs info          # addresses and credentials (staff PINs) again
node scripts/demo.mjs code          # current owner MFA code (asked at dashboard sign-in)
node scripts/demo.mjs waiter-code   # single-use pairing code for the waiter app
node scripts/demo.mjs kds-code      # single-use pairing code for a kitchen display
node scripts/demo.mjs cloud         # PostgreSQL + cloud only, for Visual Studio (below)
node scripts/demo.mjs reset         # deletes the demo (stopped)
```

It runs on 127.0.0.1 only: its own PostgreSQL cluster (port 55433, installed services untouched), the cloud with the
Owner Dashboard `https://127.0.0.1:8643/app/` and customer QR menu, the gateway (7643; waiter app
`https://127.0.0.1:7645/waiter/`, KDS `https://127.0.0.1:7643/kds/`) and the Debug POS, paired. Certificates are
self-signed: accept them once in the browser. Seeded data: business Café Yasmine, branch Dar Yasmine, 11 products in
4 categories, 6 tables in 2 rooms, QR ordering on (staff approval), trial subscription.

**Demo credentials** (throwaway, local only): owner `owner@demo.possaas.local` / `Demo-Caf3-Yasmine!` + MFA code from
`node scripts/demo.mjs code`; staff Nour Haddad (caissier), Sami Trabelsi (manager), Amine Ben Salah (serveur) with
PINs generated at seeding and printed by `info`. Everything is kept in `%LOCALAPPDATA%\PosSaaS-Demo`
(`demo-state.json`); e-mails (verification, reminders) are written as `.eml` files in its `mail` folder.

**Visual Studio 2022 (17.10+):** open `PosSaaS.slnx`.
1. Build once (`.\scripts\build.ps1`) and run `node scripts/demo.mjs` once to seed (then Ctrl+C).
2. Run `node scripts/demo.mjs cloud` in a terminal (PostgreSQL + cloud; the cloud needs the demo's database secrets,
   which are not stored in the repository).
3. In Visual Studio choose the multi-project profile **« Démo (après « node scripts/demo.mjs cloud ») »**
   (`PosSaaS.slnLaunch`) and press F5: it debugs `Pos.Gateway` and `Pos.Desktop` with their **Démo** launch profiles
   (`Properties/launchSettings.json`: demo data folders and ports).
4. `Pos.Desktop` › **Autonome (données d'exemple)** opens the standalone POS with sample data; `Pos.Gateway` ›
   **Statut (démo)** prints the gateway status. To debug the cloud, attach to `Pos.Cloud.exe` (Debug › Attach).

## 6. Known MVP gaps (decided 2026-12-05: documented, not implemented in 2.6)
Product variants (sizes), reusable modifier groups with priced extras, per-branch price/availability overrides and VAT
classes (PRD §6) were deferred in Phase 2.2A and are not implemented. They are a **production blocker** for the
café-restaurant pilot menu and need a dedicated phase (cloud catalog, sync, gateway pricing, POS, waiter, QR, KDS
tickets, receipts).

## 7. Physical pilot checklist (not verifiable here)
- [ ] Elevated install/uninstall of the shipped 0.4.0 build (`A3FC5115…`) on the pilot PC; SmartScreen and UAC flow.
- [ ] WebView2 rendering, touch targets and on-screen keyboard on the target touchscreen sizes.
- [ ] Thermal receipt and kitchen/bar printers (58/80 mm): print, paper out, printer off, ambiguous outcome.
- [ ] Second till on another PC over the real LAN (discovery, pairing, two registers on one table).
- [ ] Waiter phones (Android/iOS) on the shop Wi-Fi: CA trust page, pairing, PIN, Wi-Fi loss and return.
- [ ] KDS on a tablet or monitor; routing kitchen/bar/counter.
- [ ] Internet cut during a service: sales, kitchen and waiter continue; sync after reconnection.
- [ ] Gateway PC reboot and power loss during service; automatic service start; recovery.
- [ ] Cash session open → sales → blind count → close; discrepancy reviewed by the owner.
- [ ] Customer QR from real phones on mobile data; staff approval.
- [ ] Owner Dashboard on the owner's phone and PC.
- [ ] Backup to a USB/network folder and a restore rehearsal (doc 08).
- [ ] Subscription renewal by the platform (manual payment) and reminder e-mails through the production SMTP.

## 8. Production blockers
1. Product variants, modifiers, branch overrides, VAT classes (§6).
2. Tunisian fiscal receipt / invoicing / VAT validation by a professional; no fiscal invoice PDF.
3. Code-signing certificate (EV/OV) for Setup.exe and binaries; secure update channel.
4. Production hosting: managed PostgreSQL (BYPASSRLS roles, doc 17), public TLS certificate, SMTP, secrets in a vault,
   monitoring/alerting, off-site cloud backups with a tested restore.
5. Card payments through a certified provider, if required for launch.
6. Physical pilot (§7) passed on target hardware.
7. Platform administration console and support procedures (CLI only today); terms of service, privacy policy.
8. External security review / penetration test.
9. Version-compatibility policy for gateways in the field (ADR-123) and a supported upgrade window.

## 9. Operations (pointers)
- Backup, restore, recovery, terminal and gateway replacement: doc 08.
- Cloud deployment order, managed PostgreSQL requirements, rehearsal: doc 17 §5; configuration (`POS_CLOUD_*`): doc 10
  §7; `Pos.Cloud check-config` before start.
- Migrations: cloud 19 EF migrations, applied by `Pos.Cloud migrate` (owner role), forward-only; gateway 16 append-only
  SQLite migrations applied at start (upgrade from a Phase 1.3 database and from an installed 0.3.1 tested).
- Subscriptions and platform operations: doc 30 (`Pos.Cloud customers`, `payment-confirm`, …).
- Installer, upgrade, uninstall, complete removal: doc 21.
- Fault-injection switches (`POS_CLOUD_FAULT`, `POS_GATEWAY_FAULT_*`) exist only in Debug builds.
