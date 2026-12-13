# Cabover UI Redesign & Appearance Studio — Handoff

## Repo & Environment
- Workspace: `c:\Users\z354p\OneDrive\Documentos\GitHub\cabover` (Windows; `git` is not on `PATH` in shell — commit/push externally and deploy on the server with `sudo cabover update`).
- Zero npm/framework dependencies; server-rendered `/theme.css` strictly uses allowlisted `LAYOUT` keys and validated `#rrggbb` tokens (no raw CSS from the browser).
- Never create `./data/` in the repo root; Cabover is a **website** (never a phone app); entry forms never fill in guessed values.
- Full test command:
  ```powershell
  node --test test/theme.test.js test/admin.test.js test/demo.test.js test/downloads.test.js test/feedback.test.js test/prefs.test.js test/reports.test.js test/server.test.js test/calc.test.js test/loads.test.js test/statements.test.js test/core.test.js test/security.test.js test/money.test.js test/people.test.js
  ```
  (All `51/51` tests passing.)

## Completed Changes

### 1. App Shell, Dark Mode & Demo Reset
- **`public/app.css`**:
  - Floating Workspace Sheet shell (`.app`, `.app-body`, `.app-sheet`) using `background: var(--c-bg)` for the sheet canvas and `var(--c-panel)` for cards/panels so surface elevation works in both light and dark mode.
  - `.app-sheet` uses `overflow: clip` so `.demo-bar` and accent stripes follow the rounded top corners while keeping `position: sticky` working; dark mode adds crisp borders (`--s-border`), dark shadows (`--shadow-card`), and a visible floating rim on `.app-sheet`.
  - Dynamic `--side-w` sidebar width (supports compact, regular, wide, and 68px hover-expand rail).
  - Full-width `.settings` inside `.app-main` (removed `max-width: 1100px` cap).
- **`public/js/main.mjs`**:
  - Restored `LEDGER` / `OPERATIONS` labeled desktop sidebar with inline SVG icons, `/` search, alert badges, and Settings / Light-Dark / Help / Year footer (no redundant desktop topbar).
  - Moved PDF upload dropzone into the `+ Log entry` dialog (`openAdd()`), wired to `.queue()` in `public/js/stmtview.mjs` and `public/js/loadview.mjs`.
  - `exitDemo()` clears `sessionStorage`, `localStorage.removeItem('cabover-mode')`, `data-mode`, inline root styles, and `#theme-live` so re-entering the demo always starts clean on the default light Cabover look.

### 2. Home Cockpit & Master-Detail Ledgers
- **`public/js/screens.mjs` & `public/js/dash.mjs`**:
  - Full-width Home layout by default (`DEFAULT_LAYOUT.sidecar = 'top'`):
    - Hero (`keepArc` SVG gauge + dollar split), horizontal **Needs a look** pill strip (hidden when empty), horizontal **This week** ribbon card, and 3-card summary row (`Per mile`, `Dec so far`, `Fuel, after discounts`).
    - Combined 5-tab chart card (`Dash.homeCharts`: **Money in & out**, **Diesel price**, **Expenses**, **Fixed costs**, **Fuel surcharge**) at `200px` SVG height, paired side-by-side (`7fr` / `5fr` at `>= 1080px`) with **Latest activity** spanning 2 rows on the right and **Who gets the load money** (`.split-panel`) slotted directly below the chart on the left.
    - Mobile Home order: Hero → Needs a look → This week → Summary cards → 5-tab Chart → Latest activity.
    - Removed the **Customize look** button from the Home header.
  - Master-detail split views on **Trips**, **Fuel**, and **Expenses**.
  - Added dedicated **Settings → Appearance** tab (`#/settings?s=appearance`).

### 3. Appearance Studio & Theme Engine
- **`src/theme.js`**:
  - Keeps 15 `PRESETS` (required by `test/theme.test.js`), expands `CHART_PALETTES` to **8** WCAG-AA-verified palettes (`own`, `copper`, `accounting`, `ocean`, `okabe`, `cobalt`, `forestplum`, `editorial`), supports integer `0–24px` `radius`, and expands `LAYOUT` / `DEFAULT_LAYOUT` / `LAYOUT_CSS` to 18 allowlisted controls (`density`, `scale`, `sidebar`, `cards`, `mode`, `shell`, `surface`, `stripe`, `bgPattern`, `navWidth`, `navPos`, `navStyle`, `contentWidth`, `sidecar`, `ledgerSplit`, `numStyle`, `chartStyle`, `motion`). Every default maps to `''` so default `themeCss(buildTheme())` stays clean.
- **`src/app.js`**:
  - `POST /api/branding/preview` validates and previews either `{ look, layout }` or `{ theme, layout }`.
- **`public/app.js`**:
  - 5-tab **Appearance Studio** (`brandingCard`: **Recipes & Colors**, **Shape & Surfaces**, **Navigation & Layout**, **Typography & Scale**, **Brand & Advanced**) with sticky reactive Live Studio Preview + WCAG AA badge, 6 Style Recipes (which preserve `navWidth`/`navPos`/`navStyle`), 15 presets, 14 accent swatches + `#hex` input, 8 chart palettes, `0–24px` radius slider, per-token light/dark pickers + `#hex` + live WCAG contrast ratios, Theme JSON export/import, and Reset to defaults.
  - Persists edits via `studioDraft`, full `sessionStorage['cabover-demo-look']` state (`{ css, theme, look, layout, customDirty }`), and `customDirty = !b.theme.look` so adjusting navigation never resets the chosen theme.
- **`test/theme.test.js`**:
  - Tests all 15 presets × 8 chart palettes (`contrastWarnings === []`), fine `0–24px` radius, all new `LAYOUT` allowlists & invalid rejection, and `{ theme, layout }` preview.

### 4. Admin Console & Marketing Site
- **`public/admin/index.html`, `public/admin/admin.css`, `public/admin/admin.js`**:
  - Rebuilt as a Split Triage Console matching the Floating Workspace Sheet theme.
  - Fixed the **Update Cabover** button error toast in `public/admin/admin.js` (captured `btn = e.currentTarget` and `sec = btn.closest('.updates')` synchronously before the async `post('/api/action', { action: 'update-now' })`).
- **`public/site/*`**:
  - All 11 marketing site files restored to committed `HEAD`, with only `public/site/app-desktop.webp` updated to reflect the redesigned Home interface.

## Key Invariants to Preserve
1. `PRESETS` length must stay `15` and every default key in `DEFAULT_LAYOUT` must emit `''` in `LAYOUT_CSS` (verified by `test/theme.test.js`).
2. `LAYOUT_CSS.sidebar.light`, `LAYOUT_CSS.sidebar.accent`, and `LAYOUT_CSS.cards.light` must keep the exact selector patterns asserted by `test/theme.test.js`.
3. Never use the bare `.warn` class for small status badges/lamps — `.warn` in `public/app.css` is a padded alert box.
4. Keep `@media (min-width: 900px)` desktop overrides after base mobile styles in `public/app.css` and `public/admin/admin.css`.

## Ready for Next Steps
- All changes are verified and ready to commit, push, and deploy with `sudo cabover update`, or to continue directly with any follow-up tweaks.
