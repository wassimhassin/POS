# PosSaaS — project rules

## Mandatory design fidelity

Approved design sources (read-only):
- Windows POS: `C:\Users\user\Desktop\project\POS-SaaS\Premium Café POS Interface`
- Owner Dashboard: `C:\Users\user\Desktop\project\POS-SaaS\Premium POS Owner Dashboard`

Rules:
- Inspect and reuse the original frontend source code and components.
- Preserve exact layouts, typography, colors, spacing, icons and proportions.
- Preserve navigation, animations, transitions, timing, easing, drawers, dialogs and interactions.
- Preserve light/dark themes and responsive behavior.
- Replace mock data and actions with real backend functionality.
- Never recreate an approximation or independently redesign approved screens.
- New interfaces must reuse the same components, layout patterns, navigation and animations.
- Screens without an approved design (e.g. authentication and onboarding) extend the closest approved screen's composition,
  typography, colors, spacing, icons, motion and both themes: no generic templates and no independent design system.
- Correct existing discrepancies incrementally.
- Verify visual and interaction parity and report unavoidable deviations.
- Never modify the original design folders. They are untracked: commit with explicit paths, never `git add -A`.

## Responsive requirements

- All interfaces must adapt to different POS and PC screen sizes.
- Preserve exact approved design fidelity at the original reference resolution.
- Use responsive layouts, not fixed-size interfaces or global scaling.
- Preserve navigation, animations, transitions and touchscreen usability across resolutions.
- Validate at 1024×768, 1280×800, 1366×768, 1440×900 and 1920×1080.
- Owner Dashboard must also support tablets and smartphones.
- Prevent overlapping, clipped controls and unintended horizontal scrolling.

## Visual testing

- Capture only application windows (CDP screenshots, PrintWindow), never the entire desktop.

## Working rules

- Never push to GitHub unless explicitly asked.
- Targeted tests per phase, full regression only at milestones; label commits as targeted/provisional.
- Never log PINs, codes, tokens or secrets.
- Ask before any elevated (UAC) action or host-level installation.
