# 31 — Final MVP validation, installer and release readiness (Phase 2.6)

Status: **locally validated MVP release candidate (0.4.0, unsigned development build)**. It is **not production-ready**:
see §8 (production blockers) and §7 (physical pilot checklist). Every result below was obtained on one Windows 11 PC
(loopback networking, no physical POS hardware, printers or phones).

## 1. Functional audit (PRD §14 acceptance scenarios)

| # | Scenario | Status | Evidence |
|---|---|---|---|
| 1 | Staff order: variant with extras, kitchen/bar routing | **Partial** — routing ✓; **variants and modifier groups not implemented** (MVP gap, §6) | `prep-corrections`, `kds`, `PrepKdsTests` |
| 2 | QR approval | ✓ | E2E `qr` approval, `WaiterQrTests` |
| 3 | QR direct | ✓ | E2E `qr` auto |
| 4 | Add-on order: only new items ticketed, same session | ✓ | E2E `qr` session, `TablesOrdersTests` |
| 5 | Cancellation after dispatch: change ticket, audit kept | ✓ | E2E `prep-corrections` |
| 6 | Split checkout, cash session reconciles | ✓ | E2E `checkout`, `cash-session`, `PaymentTests`, `CashSessionTests` |
| 7 | Mobile card via certified provider | **Not implemented** — card is recorded manually at the till after the terminal's answer; no provider integration (needs a validated Tunisian provider) | doc 22 §limits |
| 8 | Two registers, one gateway, no double close | ✓ | `SharedOrderTests`, reliability L1 |
| 9 | Offline WAN: POS, waiter, kitchen continue; sync once online | ✓ | E2E `lan-gateway`, `cloud-sync`, `stock` offline, reliability L2/R3 |
| 10 | Gateway failure: persisted work recovers, unsafe actions blocked | ✓ | E2E `restart-persistence`, `GatewayRecoveryTests`, reliability L3/R1 |
| 11 | Multi-branch reports, manager scoped | ✓ | `DashboardTests`, `AccessControlTests`, `RowLevelSecurityTests` |
| 12 | Inventory movement on sale; variant/modifier rules | **Partial** — product-level stock ✓; variant/modifier stock N/A (§6) | E2E `stock`, `WaiterStockTests` |
| 13 | Subscription: unauthorized terminal refused, offline grace, expiry rules | ✓ | `BillingTests`, E2E `subscription` |
| 14 | Onboarding: install signed app, activate, printer, test sale | **Partial** — install, activation, printer detection, wizard ✓; **installer unsigned**; test sale manual | E2E `installation-wizard`, §4 |

Other PRD items: tips (optional, not enabled — not implemented); Arabic RTL and English (not implemented, French
only); secure automatic update mechanism (not implemented: updates are manual Setup.exe major upgrades); fiscal
receipt/VAT obligations (not validated — needs a Tunisian professional); platform administration is CLI-only (ADR-122).

### Defects fixed in this phase
- **Gateway licensing clock wrote to SQLite inside order/enrolment transactions** (Phase 2.5 regression): under load an
  order request waited on its own write lock until the till's timeout ("La passerelle ne répond pas"). Found by
  reliability L5 and R3. The check is now write-free (the high water is raised in memory); the sync worker persists it
  outside any transaction (`LicenseService.PersistClock`). Clock-rollback protection unchanged (BillingTests pass).
- **Waiter PIN screen on a phone held sideways (844×390)** did not fill the screen (outstanding 2.4E check): the
  landscape rule now removes the dialog padding and uses the full dynamic viewport height.
- Tests brought up to date with intended changes (not weakened): reliability L2 counts order events only (the branch
  also publishes its device list since 2.4H); the installation wizard E2E reads the approved design's tiles and
  operator chip (2.4C port); the QR layout and stock offline scenarios wait for the page / the cloud acknowledgment
  instead of racing them.

## 2. Design audit
- POS: `pos-visual` E2E (approved export port, both themes, required sizes) ✓; subscription states ✓ (2.5).
- Owner Dashboard: `dashboard` layout scenario and `subscription` dashboard scenario — 5 desktops, 2 tablets, 3 phones,
  both themes, no horizontal scroll ✓.
- Waiter app: PIN geometry at 360×740, 390×844, 430×932, 844×390, 820×1180, 1366×768 (outstanding 2.4E) — see §3.
- Known, reported deviations (unchanged): waiter phones show a table-card grid instead of the floor plan; in-app
  notifications only (no push); refund sheet built from the sensitive-operation sheet; only cash and card methods;
  fr-FR amounts below 10 000 have no thousands separator.

## 3. Regression results
See the Phase 2.6 report in the commit message and §9 (filled at validation time).

## 4. Installer
`scripts/package.ps1` → `release\PosSaaS-Setup-0.4.0-dev-unsigned.exe` (+ `.sha256`). Contents: POS (self-contained
WPF + WebView2 UI), gateway service (with the KDS and waiter web apps), WebView2 bootstrapper. Firewall: 7443/tcp,
7444/udp, 7445/tcp, 7480/tcp, local subnet only. The Owner Dashboard and the customer QR menu are served by the cloud.
Validation procedure: doc 21 §5; results §9.

## 5. Local demo (developers)
Prerequisites: README §Prerequisites (incl. PostgreSQL binaries and Edge). Then, from the repository root:

```powershell
.\scripts\build.ps1                 # Debug: UI, dashboard, cloud, gateway, POS
node scripts/demo.mjs               # first run seeds the demo (~1 min); Ctrl+C stops everything
node scripts/demo.mjs code          # current owner MFA code
node scripts/demo.mjs info          # addresses and credentials again
node scripts/demo.mjs waiter-code   # pairing code for the waiter app
node scripts/demo.mjs kds-code      # pairing code for a kitchen display
node scripts/demo.mjs reset         # delete the demo (stopped)
```

It starts its own PostgreSQL cluster (port 55433; the installed service is not used), the cloud API with the Owner
Dashboard (`https://127.0.0.1:8643/app/`), the gateway (7643, waiter 7645) and the Debug POS paired with it. Demo
credentials: owner `owner@demo.possaas.local` / `Demo-Caf3-Yasmine!` + MFA code; staff PINs are generated at seeding
and printed by `info` (Nour Haddad — caissier, Sami Trabelsi — manager, Amine Ben Salah — serveur). All values are
throwaway demo data stored in `%LOCALAPPDATA%\PosSaaS-Demo\demo-state.json`.

**Visual Studio:** open `PosSaaS.slnx`. Run `node scripts/demo.mjs` once (it builds nothing: build first), stop it,
then for debugging set multiple startup projects is *not* needed — attach the debugger (Debug › Attach to Process) to
`Pos.Cloud.exe`, `Pos.Gateway.exe` or `Pos.Desktop.exe` started by the demo, or start a single project with the
environment the demo prints (`demo-state.json`). F5 on `Pos.Desktop` alone opens the standalone POS with sample data.

## 6. Known MVP gaps (decided 2026-12-05: documented, not implemented in 2.6)
Product variants (sizes), reusable modifier groups with priced extras, per-branch price/availability overrides and
tax classes (VAT) — PRD §6 — were deferred in Phase 2.2A and are not implemented. They are a **production blocker**
for the café-restaurant pilot menu and need a dedicated phase (cloud catalog, sync, gateway pricing, POS, waiter, QR,
KDS tickets, receipts).

## 7. Physical pilot checklist (not verifiable on this PC)
- [ ] Install Setup.exe on the target POS hardware (Windows 10/11, touchscreen); SmartScreen/UAC flow.
- [ ] WebView2 rendering, touch targets and on-screen keyboard on the real screen sizes.
- [ ] Thermal receipt and kitchen/bar printers (58/80 mm): print, paper out, offline printer, ambiguous outcome.
- [ ] Second till on another PC over the real LAN (discovery, pairing, two registers on one table).
- [ ] Waiter phones (Android/iOS) on the shop Wi-Fi: CA trust page, pairing, PIN, Wi-Fi loss and return.
- [ ] KDS on a tablet/monitor; routing kitchen/bar/counter.
- [ ] Internet cut for a service period: sales, kitchen, waiter continue; sync after reconnection.
- [ ] Gateway PC reboot and power loss during service; automatic service start; recovery.
- [ ] Cash session open → sales → blind count → close; discrepancy report checked by the owner.
- [ ] Customer QR from real phones on mobile data; approval by staff.
- [ ] Owner Dashboard on the owner's phone and PC.
- [ ] Backup to a USB/network folder and a restore rehearsal (doc 08).
- [ ] Subscription renewal by the platform (manual payment) and reminder e-mails from the production SMTP.

## 8. Production blockers
1. Product variants, modifiers, branch overrides, VAT classes (§6).
2. Tunisian fiscal receipt / invoicing / VAT validation by a professional; no fiscal invoice PDF.
3. Code-signing certificate (EV/OV) for Setup.exe and binaries; secure update channel.
4. Production hosting: managed PostgreSQL (BYPASSRLS roles, doc 17), TLS certificate, SMTP, secrets in a vault,
   monitoring/alerting, off-site cloud backups and a tested restore.
5. Card payments through a certified provider (if required for launch).
6. Physical pilot (§7) passed on target hardware.
7. Platform administration console (CLI only today) and support procedures; legal terms, privacy policy.
8. Penetration test / external security review.

## 9. Operations (pointers)
- Backup, restore, recovery, terminal and gateway replacement: doc 08.
- Cloud deployment order, migrations, managed PostgreSQL requirements, rehearsal: doc 17 §5; configuration: doc 10 §7
  (`POS_CLOUD_*`), `Pos.Cloud check-config` before start.
- Migrations: cloud 19 EF migrations, applied by `Pos.Cloud migrate` (owner role), forward-only; gateway 16 append-only
  SQLite migrations applied at start (upgrade from a Phase 1.3 database tested).
- Subscriptions and platform operations: doc 30 (`Pos.Cloud customers`, `payment-confirm`, …).
- Installer, upgrade, uninstall, complete removal: doc 21.
- Fault-injection switches (`POS_CLOUD_FAULT`, `POS_GATEWAY_FAULT_*`) exist only in Debug builds.
