# Idea: Build & Dev Toolchain
_Created: 2026-04-18_
_Slug: build-toolchain_

## Description
Development-time toolchain: language, bundler, linter, test runner, and CI
gates. Produces the build artifacts (main bundle, preload bundle, renderer
dist) consumed by `electron-shell-packaging`. Distinct from packaging — this
node owns *how we write and verify code*; packaging owns *how we ship it*.

**Decided stack (2026-04-20):** `electron-vite` meta-framework + TypeScript
project references with `shared/` + `@shared/*` aliases + ESLint
`recommended-type-checked` + Vitest (jsdom renderer / real-command-spawn main
/ byte-fixtures detector) + Husky+lint-staged pre-commit gate. E2E owned by
`e2e-testing` node; GitHub Actions activation owned by `electron-shell-packaging`
release-gate list.

## Decision
_Decided: 2026-04-20_

### What Was Decided

The build & dev toolchain locks as a coherent 8-item bundle. The items are mutually reinforcing — re-opening any one forces a re-review of the set.

1. **Vite-for-Electron flavour — `electron-vite`.** Opinionated meta-framework; scaffolds main/preload/renderer bundling with HMR across all three, first-class sandbox-safe preload, and `externalizeDepsPlugin` for native-module handling. `out/main`, `out/preload`, `out/renderer` feed directly into electron-builder's `files` config.

2. **TypeScript project structure — project references.** Follow electron-vite's default project-references layout: main and preload target Node, renderer targets DOM. `shared/` is added to both tsconfig contexts' path aliases (`@shared/*`).

3. **`shared/` workspace form — plain folder + `@shared/*` path aliases.** Not an npm workspace package. Boundary is enforced by ESLint `no-restricted-imports` (`main/**` cannot import `renderer/**` and vice versa; both can import `shared/**`). `shared/` holds IPC type definitions, `IpcError` envelope, status enums, `APP_VERSION` constant, and anything else consumed by both sides.

4. **ESLint ruleset — `@typescript-eslint/recommended-type-checked` + targeted plugin set.**
   - Base: `@typescript-eslint/recommended-type-checked` (includes `no-floating-promises` and `no-misused-promises` — both non-negotiable given the async surface)
   - `eslint-plugin-import` with `import/order` — grouping: builtin → third-party → `@shared/` → relative
   - `no-restricted-imports` — enforces the main↔renderer boundary that item 3 promises
   - `eslint-plugin-react-hooks` — renderer scope only, activates when React lands
   - `strict-type-checked` is a documented upgrade path; not activated now.

5. **Vitest scope — per-context strategies.**
   - Renderer: Vitest + jsdom. Components, hook logic, state-machine tests.
   - Main (PTY lifecycle): **strategy (b)** — spawn a cheap deterministic real command (`cmd /c echo hi` or equivalent) for spawn/write-input/kill/exit/resize tests. Catches "does node-pty actually work on this Windows build" regressions.
   - Status detector: **byte-fixtures-in-code** — captured ANSI sequences as `Uint8Array` literals in `.ts` test files, fed to the pure detector function.
   - **Strategy (c)** (checked-in fake-shell binary) is a documented upgrade path specifically for status-detection; cross-noted in `status-detection.md`. Activation trigger: inline byte-arrays stop covering edge cases.

6. **E2E — scope-broken to `e2e-testing` node.** E2E runs the packaged binary (not dev output), needs a `windows-latest` CI runner, and has its own fixture-project layout. Native-module ABI / ASAR-unpack / preload-path-in-packaged-mode failures only surface against packaged output; dev-mode Vitest cannot catch them. Not folded, not deferred.

7. **CI gate for this node — pre-commit only (Husky + lint-staged).**
   - `tsc --noEmit` on the project
   - ESLint on staged files
   - Vitest on affected tests
   - GitHub Actions is **not** activated within this node's scope. The packaged-output CI story is owned by `e2e-testing`.

8. **Pre-public-release revisit rule — captured in `electron-shell-packaging`.** "Activate GitHub Actions CI before first public GitHub release" is an explicit pre-release gate alongside unsigned-installer revisit and log-export-vs-Sentry revisit. Not a deferred decision in this node; a release gate in packaging's.

**Runtime dependency rollup** (accumulated from dependent-node explores; all adds are pure-JS with no native build surface):

| Dep | Scope | Purpose | Status |
|-----|-------|---------|--------|
| `tree-kill` | main | Process-tree kill on Windows (`wmic`-based) for `pty-session-manager` | **Added** |
| `ansi-parser` (~15KB) | main | Stateful CSI/OSC/DCS parser for `status-detection` | **Added** |
| `focus-trap` (~8KB) | renderer | Modal focus-trap for `new-session-dialog` and future modals | **Added** |
| Windows Job Objects | main (native) | Kernel-enforced process-tree cleanup | **Upgrade path** — gated on zombie-process / file-lock incident |
| `string-argv` (~1KB) | main | Quoted-argument preservation in command-field split | **Upgrade path** — gated on user report of quoted-arg need |
| `fuse.js` (~15KB) | renderer | Fuzzy search on sidebar name/path filter | **Upgrade path** — gated on typo-pain report |
| `tinykeys` (~1KB) | renderer | Hotkey chord support (VSCode-style `Ctrl+K Ctrl+S`) | **Upgrade path** — gated on chord requirement |
| `xterm.js` in main | main | Headless `Terminal` for tool-use sub-state detection (v0.3+) | **Upgrade path** — gated on sub-state detection need |
| `react-error-boundary` (~5KB) | renderer | Error-boundary hooks / reset-keys | **Upgrade path** — hand-rolled class-component boundaries (~20 LoC × 3) suffice for MVP |

**Coupled decision — `toolchain-meta-framework`:** closed by the `electron-vite` choice. Its `out/` layout feeds electron-builder's `files` config and its `shared/` scaffold convention hosts the typed-contract workspace `ipc-architecture` requires. Mark resolved.

### Alternatives Considered

| Option | Why not chosen |
|--------|---------------|
| `vite-plugin-electron` (plain Vite + Electron plugin) | Every "handled by electron-vite" row (main-process HMR, sandbox-safe preload, `better-sqlite3` externalisation scaffold, TS project-references scaffold) becomes configuration we own. No concrete gain over paying the meta-framework's opinionation tax. |
| Hand-rolled dual Vite config | Maximum control, maximum maintenance. HMR-in-main and renderer-HMR both need wiring; native-module externalisation needs explicit `build.rollupOptions.external`. Zero concrete upside for Windows-first single-product scope. |
| Single `tsconfig.json` (no project references) | Forces one `lib` target across main (Node) and renderer (DOM) — compromises either type safety or scope correctness. Also forfeits the `shared/` workspace boundary that IPC typing depends on. |
| `shared/` as npm workspace package | Harder import boundary but overkill for a single product that never publishes `shared/`. ESLint `no-restricted-imports` enforces the same discipline with less ceremony. |
| `@typescript-eslint/recommended` (no type info) | Misses unsafe-any and unhandled promises. Insufficient given PTY streams / IPC handlers / filesystem async / status-detector timers. |
| `@typescript-eslint/strict-type-checked` | More opinionated, can fight legitimate patterns. Kept as upgrade path — activates if `recommended-type-checked` proves insufficient in practice. |
| Vitest strategy (a) — unit-test pure logic only, leave PTY to manual/e2e | Misses "does node-pty even load on this Windows build" regressions in the CI gate. Detector-only coverage is valuable but does not exercise the PTY lifecycle surface. |
| Vitest strategy (c) — checked-in fake-shell binary, from day one | Overkill for MVP. Byte-fixtures-in-code covers detector with zero fixture-build pipeline. Strategy (c) remains available when inline arrays become unwieldy. |
| E2E folded into `build-toolchain` | Would fuzz both nodes: build-toolchain is about dev-mode bundling + Vitest; E2E is about packaged binaries + Playwright-Electron + Windows CI runner. Separate surfaces, separate failure modes. |
| E2E deferred (no node) | Native-module ABI / ASAR-unpack / packaged-preload-path issues only surface against packaged output. Dev-mode Vitest literally cannot catch them. Leaving E2E un-scoped risks shipping broken packaged builds. |
| GitHub Actions CI from day one | CI-minute cost without proportional gain at current audience (personal scope). Pre-commit hook covers the practical bases. Activation is gated on first public release in `electron-shell-packaging`, not speculative. |

### Rationale

The 8 items are mutually reinforcing — locking them separately would imply they can be reconsidered independently. They cannot without revisiting the set:

- **Items 1, 2, 3 interlock through electron-vite's defaults.** Choosing the meta-framework (1) makes project references (2) and the `shared/`-folder-with-aliases convention (3) natural consequences rather than independent choices.
- **Item 4 enforces what item 3 promises.** `no-restricted-imports` is how the main↔renderer boundary is kept honest; without it, the "plain folder not npm workspace" choice gives up its one concession for free.
- **Item 4's `no-floating-promises` is load-bearing for item 5.** PTY streams, IPC handlers, filesystem async, and status-detector timers make the async surface unusually rich. Vitest catches behavioural regressions; ESLint catches structural ones that never even reach a test.
- **Item 6 scopes item 7 correctly.** Pre-commit only is sufficient only because E2E is not in this node's scope. If E2E were folded here, pre-commit would be under-strength and GitHub Actions would be forced early.
- **Item 8 preserves the discipline.** The "activate CI before public release" gate is owned by packaging (where the release-trigger decisions live), not deferred abstractly — matching the pattern for unsigned-installer revisit and log-export-vs-Sentry revisit.

Upgrade paths are named, not hidden. Each has an explicit activation trigger (a concrete incident or user report), not a speculative timeline. This keeps the MVP small without losing the escape valve.

### Implications

**Enables (`blocks` nodes can now proceed from this side):**
- `electron-shell-packaging` — `out/main`, `out/preload`, `out/renderer` layout is the direct input to electron-builder's `files` config. No remaining build-toolchain-side upstream concerns.
- `e2e-testing` — inherits the `@shared/*` alias, TS project references, and Vitest exclusion globs; owns `windows-latest` CI runner activation and release-gate form.

**Enforced across the codebase:**
- `no-restricted-imports` is the host for the main↔renderer boundary rule and (by extension) for the `resizePane()` single-caller invariant that `layout-engine` and `terminal-rendering` require.
- `shared/ipc-errors.ts` (from `ipc-architecture`) lives in the locked `shared/` folder and hosts the `IpcErrorCode` string-literal union imported by both sides.
- Three-layer React error boundaries (from `ipc-architecture`) are hand-rolled class components (~20 LoC each); `react-error-boundary` named as upgrade path if reset-keys / boundary hooks become required.

**Constrains dependent-node choices:**
- Native-module additions (anything requiring `electron-rebuild` + `asarUnpack`) pay a concrete config + CI-matrix cost. This is the posture that led to JSON over SQLite (`persistence-layer`) and `tree-kill` over Windows Job Objects (`pty-session-manager`) — minimise native surface until the product demands it.
- Pure-JS renderer deps (e.g. `focus-trap`) are free of the native surface and can be added without rebuild/unpack tax.

**Revisit triggers:**
- Any upgrade path activates when its trigger fires. None is speculative.
- "Activate GitHub Actions CI" gate fires before first public GitHub release — owned by `electron-shell-packaging` release-gate list, not here.
- Node reaches `ready` when its remaining `blocks`-side partners (`electron-shell-packaging`, `e2e-testing`) advance to `decided` and there are no cross-pollination concerns requiring re-entry.

## Priority
blocking

## Maturity
ready

## Notes
**Stack committed at project level**
- TypeScript (strict mode, project-wide)
- Vite (renderer bundling; Electron integration flavour TBD)
- ESLint (flat config, v9+)
- Vitest (unit + integration tests)

**Not yet decided** _(resolved in /architector:explore 2026-04-19 — see Exploration Outcomes below)_
- ~~Vite-for-Electron flavour~~ → `electron-vite`
- ~~TypeScript project structure~~ → project references with `shared/` folder + `@shared/*` aliases
- ~~ESLint ruleset depth~~ → `recommended-type-checked` + targeted plugin set
- ~~Vitest scope boundaries~~ → jsdom (renderer) + strategy (b) real-command spawn (main) + byte-fixtures-in-code (status detector)
- ~~E2E strategy~~ → scope-broken to new `e2e-testing` node
- ~~CI gate form~~ → pre-commit only (Husky + lint-staged); GitHub Actions deferred to `e2e-testing`

---

**Exploration outcomes (2026-04-19 /architector:explore)**
These are the leans to carry into `/architector:decide`. Not yet locked.

**1. Vite-for-Electron flavour — `electron-vite`**
Opinionated meta-framework that scaffolds main/preload/renderer bundling
with HMR across all three, first-class sandbox-safe preload support, and
`externalizeDepsPlugin` for native-module handling. Output layout
(`out/main`, `out/preload`, `out/renderer`) is a direct input to
electron-builder's `files` config — removes the "packaging-config drift"
class of bug.

Rationale: every "handled by electron-vite" row in the evaluation
(main-process HMR, sandbox-safe preload, better-sqlite3 externalisation,
TS project-references scaffold) is configuration we do not want to own.
If a default causes a concrete problem later, it gets solved then —
not a reason to take on `vite-plugin-electron` or hand-rolled boilerplate
now.

**2. TypeScript project structure — project references (default layout + `shared/`)**
Follow `electron-vite`'s default project-references scaffold: main and
preload use a Node target, renderer uses DOM. **Non-default move:**
`shared/` is added to both tsconfig contexts' path aliases (`@shared/*`)
so IPC types, the `IpcError` envelope, status enums, and `APP_VERSION`
constant are imported identically from both sides.

**3. `shared/` workspace — plain folder + path aliases (not a workspace package)**
`@shared/*` path alias, resolved by both build contexts. Not a separate
npm workspace package.

Rationale: single product, `shared/` will never be published. The hard
import boundary a workspace package provides is enforced equally well by
ESLint `no-restricted-imports` — less ceremony, same discipline.
`electron-vite`'s alias convention aligns naturally.

`shared/` holds: IPC type definitions, `IpcError` envelope, status enums,
`APP_VERSION` constant, and any other types consumed by both main and
renderer.

**4. ESLint ruleset — `recommended-type-checked` + targeted plugins**
- Base: `@typescript-eslint/recommended-type-checked`
- `eslint-plugin-import` with `import/order` — grouping: builtin →
  third-party → `@shared/` → relative
- `no-restricted-imports` config — `main/**` cannot import `renderer/**`
  and vice versa; both can import `shared/**`
- `eslint-plugin-react-hooks` — renderer scope only, activates when React
  lands

`no-floating-promises` and `no-misused-promises` are included
automatically in `recommended-type-checked` — both are non-negotiable
given the async surface (PTY streams, IPC handlers, filesystem access,
status-detector timers).

`strict-type-checked` is a documented upgrade path, not activated now.

**5. Vitest scope — jsdom (renderer) + real-command spawn (main) + byte-fixtures (detector)**
Renderer-side: Vitest + jsdom. Components, hook logic, state-machine tests.
Standard.

Main-side: **strategy (b) baseline** — spawn a cheap, deterministic real
command (`cmd /c echo hi` or equivalent) for PTY lifecycle tests (spawn /
write-input / kill / exit event / resize). Catches the "does node-pty
actually work on this Windows build" class of regression.

**Status-detector tests:** byte-fixtures-in-code. Paste captured ANSI
sequences into `.ts` test files as `Uint8Array` literals, feed them to the
pure detector function, assert on emitted status. No real subprocess
needed — detector is a pure function of bytes → state.

**Strategy (c) (checked-in fake-shell binary)** is documented as an
**upgrade path** specifically for status-detection — activates if inline
byte-arrays stop covering edge cases (complex TUI ANSI patterns or
OSC 133 emission timing, multi-sequence scenarios that get unwieldy as
inline literals). Cross-noted in `status-detection.md`.

**6. E2E — scope-break to new `e2e-testing` node**
Not in this node's scope. E2E is structurally different: runs the packaged
binary (not dev output), needs its own CI runner (`windows-latest`
minimum), separate fixture-project layout. Folding it into build-toolchain
would make both fuzzy.

Rationale for not deferring: `node-pty` and probably `better-sqlite3` are
native modules. The failure class — ASAR-unpack wrong, preload path
resolves differently in packaged mode, native-module ABI mismatch — only
surfaces against packaged output. Dev-mode Vitest cannot catch it.

**7. CI gate for this node — pre-commit only (Husky + lint-staged)**
- `tsc --noEmit` on the project
- ESLint on staged files
- Vitest on affected tests

GitHub Actions not activated within this node's scope. The packaged-output
CI story is owned by `e2e-testing` — that node activates `windows-latest`
runners when it lands.

**8. Pre-public-release revisit rule**
The "activate GitHub Actions CI before first public GitHub release" gate is
captured as an explicit pre-release gate in `electron-shell-packaging`
(mirrors existing posture: unsigned installer revisit,
log-export-vs-Sentry revisit).

---

**Dependency additions from pty-session-manager 2026-04-19 explore**

- **`tree-kill` (npm, pure JS)** — process-tree kill on Windows. No native build surface, no ABI rebuild, no ASAR-unpack config needed. Walks `wmic` on Windows, `ps`/`pgrep` on Unix. Added as a runtime dependency in `main/`'s package scope.
- **Windows Job Objects (native addon)** — **NOT added**. Documented as a **named upgrade path** in `pty-session-manager.md`, gated on a concrete upgrade trigger (zombie processes or file-lock issues in real use). If ever pursued, the native-build cost category matches `better-sqlite3`:
  - ABI rebuild per Electron version (`electron-rebuild` / `@electron/rebuild` in CI + postinstall).
  - `asarUnpack` entry for the native module path.
  - Potential CI-matrix expansion to catch ABI mismatch at build time.
  The cost is not paid speculatively. This is the same rationale pattern that led to JSON over SQLite in persistence-layer — minimise native surface until the product demands it.

---

**Dependency additions from status-detection 2026-04-19 explore**

- **`ansi-parser` (or `node-ansiparser`) (npm, pure JS, ~15KB)** — stateful ANSI parser. Added as a runtime dependency in `main/`'s package scope. No native build surface; nothing for `electron-rebuild` or `asarUnpack` to handle. Provides CSI / OSC / DCS / printable event emission; status-detection tracks four specific signals from it (alt-buffer toggle, cursor visibility, bottom-line content, spinner-sequence subtractor).
- Not added: `xterm.js` in main. A headless Terminal instance would over-pay for what idle-timeout-primary detection needs; kept as a named upgrade path in `status-detection.md` for potential tool-use sub-state detection (v0.3+).
- Electron `powerMonitor` is consumed by status-detection (for suspend/wake timer reset) — not a new dependency (it's part of Electron's main-process API surface). Noted in the shared-concerns list between status-detection and electron-shell-packaging; no toolchain action required.

---

**Dependency additions from input-focus-management 2026-04-19 explore**

- **`focus-trap` (npm, pure JS, ~8KB)** — modal focus trap library. Added as a runtime dependency in renderer scope. No native build surface; nothing for `electron-rebuild` or `asarUnpack` to handle. Handles disabled-element mid-cycle, dynamically added elements, and inert-ancestor edge cases that are notoriously easy to get wrong in hand-rolled a11y code. Consumed by `new-session-dialog` (primary modal) and any future modal surface.
- Not added: `tinykeys` (~1KB, TS-native, chord-capable). Named as an **upgrade path** in `input-focus-management.md` if chord support (VSCode-style `Ctrl+K Ctrl+S`) ever becomes a real requirement. Current choice is a hand-rolled matcher (~40 LoC) against a central `hotkeys.ts` table — matches the project idiom of "smallest thing that works." Migration = refactor `hotkeys.ts`; not an architectural change.

---

**Dependency additions from new-session-dialog 2026-04-19 explore**

- Not added: `string-argv` (~1KB, pure JS). Named as an **upgrade path** in `new-session-dialog.md` and `pty-session-manager.md` for the command-field argv split. Current choice = naive `command.trim().split(/\s+/)` inside `pty-session-manager.spawn()` — MVP-sufficient for single-word arguments. Known limitation: spaces inside quoted argument values (e.g. `claude --system "You are helpful"`) are not preserved (split into 5 tokens not 3). Activation trigger: concrete user report of a real command where quoted-arg support is needed, not speculative preparation. Migration = drop-in replacement inside `spawn()`; not an architectural change.
- Not added: shell-syntax parser (neither `shell-quote` npm nor similar). Shell operators (`&&`, `||`, `|`, `;`, `>`, backticks) are **deliberately rejected** at the dialog-input level rather than parsed — Terminus spawns via node-pty directly, not via shell, so shell-syntax acceptance would be a user-facing lie. No upgrade path documented for shell-syntax support; this is a product-level "Terminus never spawns via shell" invariant, not a deferred capability.

---

**Dependency additions from session-history-sidebar 2026-04-19 explore**

- Not added: `fuse.js` (~15KB). Named as an **upgrade path** in `session-history-sidebar.md` if fuzzy search on the sidebar's name/path filter becomes a real need (typo-pain reported by users). Current MVP = case-insensitive substring over `name + folderPath` (~20 LoC inline, zero runtime dep). Substring matches the predictable-results idiom (never ambiguous why a row shows up); fuzzy introduces "why is this here?" moments. Migration = swap the substring matcher in the sidebar for a Fuse instance; not an architectural change. Activation trigger: concrete user report, not speculative.
- No other dependencies from this node's explore. The sidebar uses existing primitives (React for rendering, sessions.json reads via Store facade, existing IPC surface for restart/delete/pinOrder writes). `<SessionRow>` / `<SessionTile>` / `<SessionContextMenu>` shared-component opportunities are source-tree organisation decisions, not dep decisions.

---

**Dependency additions from ipc-architecture 2026-04-20 error-handling ownership explore**

_No new dependencies. All error-handling infrastructure is pure app code built on existing primitives and already-locked patterns._

- **`mainErrorHandler.ts`** — pure Node/Electron code using `process.on('uncaughtException')`, `process.on('unhandledRejection')`, `app.exit`, `app.relaunch`, `dialog.showMessageBox`. All already in use or trivially available. No new npm dep.
- **Three-layer React error boundaries** — pure React via `componentDidCatch` / `getDerivedStateFromError`. Standard React API; no `react-error-boundary` npm needed (hand-rolled class-component boundaries are ~20 LoC each, three of them total). Matches project pattern of "smallest thing that works" (tree-kill, JSON, canvas, hand-rolled hotkeys). If a future need for error-boundary hooks or reset-keys materialises, `react-error-boundary` (~5KB) is the named upgrade path.
- **`logRendererError` IPC command** — new IPC surface but no new dep. Uses the existing multiplexed IPC contract locked in ipc-architecture; handler writes via existing winston classification-log infrastructure from status-detection's mirror-note.
- **`isDev` + `isE2E` gates** — both already locked:
  - `isDev` is standard electron-vite env injection (no new dep).
  - `isEE2E` boolean is locked in e2e-testing node (read from `process.env.TERMINUS_E2E === '1'` at startup).
- **`shared/ipc-errors.ts`** — new source file in the already-locked `shared/` folder (this node's lock) hosting the `IpcErrorCode` string-literal-union. No new dep; pure TypeScript type code.

The error-handling strategy is almost entirely architectural — code organisation and invariants — with zero npm impact. Strong signal that the locked patterns from this node (shared/ + TS project references + ESLint import-boundary) compose cleanly with cross-cutting ownership additions.

## Triage
_Seeded: 2026-04-18 via /architector:explore (scope-break surfaced during electron-shell-packaging exploration)_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Vite-for-Electron flavour** — Three realistic options.
  _Context: (a) `electron-vite` — opinionated meta-framework with first-class main+preload+renderer bundling, HMR across all three, and sensible defaults. Less control, but the paved path for exactly this stack. Output layout (`out/main`, `out/preload`, `out/renderer`) is a natural input to electron-builder. (b) `vite-plugin-electron` — plain Vite project with an Electron plugin. More control, more boilerplate, explicit main-process entry config. (c) Hand-rolled dual Vite config — maximum control, maximum maintenance. Recommendation bias: given electron-builder is already locked, `electron-vite` is the cleanest pairing; deviation should require a real reason._

- **TypeScript project structure** — Single tsconfig vs project references.
  _Context: Single `tsconfig.json` is simplest — one compile pass, minimal config. Project references (`tsconfig.main.json`, `tsconfig.renderer.json`, `tsconfig.preload.json`, `tsconfig.shared.json`) enable per-workspace `lib` targets (main: `node`; renderer: `dom`), independent builds, and a clean shared-types boundary. Payoff is largest when IPC types are shared across main↔renderer — which this project does heavily. Downside: more config files, slower cold-start, occasional editor quirks. `electron-vite` scaffolds a project-references layout by default._

- **ESLint ruleset depth** — How strict, and how custom.
  _Context: Three rungs: (a) `@typescript-eslint/recommended` — light and fast, misses real bugs. (b) `@typescript-eslint/recommended-type-checked` — uses type info, catches unsafe `any`, unhandled promises, most projects land here. (c) `@typescript-eslint/strict-type-checked` — more opinionated, can fight you on legitimate patterns. Plus plugins to consider: `eslint-plugin-import` (import ordering), `eslint-plugin-react-hooks`, `eslint-plugin-no-floating-promises` (or equivalent rule)._

- **Vitest scope boundaries** — What is unit, what is integration, what is e2e?
  _Context: Renderer-side: Vitest + jsdom, easy. Main-process: Vitest with node env; but `app`, `BrowserWindow`, `ipcMain` only exist inside the Electron runtime — you either stub them or skip. Status-detection logic (pure function of bytes → state) is prime unit-test territory. IPC contracts are prime integration-test territory (spawn real main + renderer, exchange messages). E2E (launch the packaged app, drive the UI) is a separate concern — Playwright has an Electron mode. Question: is e2e in scope here, a separate node, or deferred?_

- **Main-process testing strategy** — The hardest testing corner.
  _Context: `node-pty` in tests needs a real subprocess — can't mock the ANSI stream believably. Options: (a) unit-test pure logic only, leave PTY interaction to manual/e2e; (b) spawn a cheap always-exit-0 command (`cmd /c echo hi`) and assert on stream shape; (c) test against a scripted fake-shell binary checked into `test/fixtures/`. Each has tradeoffs. Worth deciding before Vitest config solidifies._

- **CI gate matrix** — What must pass for a PR to merge?
  _Context: Standard: typecheck → lint → test, fail-fast. On a Windows-first project, CI must run on `windows-latest` (node-pty behaves differently on Linux even when it compiles). Adds CI-minute cost. For current personal-scope audience, a pre-commit hook (Husky + lint-staged) may be sufficient initially; GitHub Actions can wait until the public-release threshold._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Editor TypeScript version drift** — VSCode's bundled TypeScript version vs. the project's `node_modules/typescript` version mismatch causes "why do I see different errors than CI" forever. Pin via `.vscode/settings.json` (`typescript.tsdk: "node_modules/typescript/lib"`).

- **Shared IPC types location** — main↔renderer will share IPC message types. Those types must live in a workspace both build contexts can import. `electron-vite` has a `shared/` convention; without it, duplicated type files emerge. This is the single largest practical win of TS project references in this project.

- **better-sqlite3 in Vite dev-server** — If `persistence-layer` chooses better-sqlite3, Vite must externalise it (not bundle), and `electron-rebuild` must run post-install. `electron-vite` handles this via `externalizeDepsPlugin`; hand-rolled setups need explicit `build.rollupOptions.external` config.

### Gotchas
Common mistakes or misconceptions in this area:

- **ESLint flat config editor lag** — ESLint 9 flat config is the default, but some editor integrations still expect `.eslintrc.*`. Expect to troubleshoot VSCode ESLint extension version at least once.

- **Vitest + native modules** — Vitest runs in a Vite context; native modules (`node-pty`, `better-sqlite3`) fail to load unless excluded from transforms or isolated to integration tests that run out-of-process.

- **Windows path quoting in CI** — ESLint / Vitest globs behave differently on Windows CI vs Linux CI (glob escaping, backslash handling). Use `--` separator and quote patterns explicitly in `package.json` scripts.

- **Vite HMR in Electron** — `electron-vite` wires renderer HMR cleanly; hand-rolled setups often half-work (HMR yes, but main-process restart-on-change no). Know what you're getting before you pick (c).

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Vite-for-Electron flavour (`electron-vite` / `vite-plugin-electron` / hand-rolled)?
2. TypeScript project references — yes/no, and if yes, what workspaces?
3. ESLint ruleset depth (`recommended` / `recommended-type-checked` / `strict-type-checked`) and plugin set?
4. Vitest scope — what's in, what's out, how is main-process code tested?
5. E2E — in scope here, new node, or deferred?
6. CI gate form (pre-commit hook / GitHub Actions / none initially)?

## Connections
_Mapped: 2026-04-19 via /architector:map re-pass and /architector:explore_

**Depends on** (must be decided/ready before this can resolve):
- _(none — this node is a dependency root)_

**Blocks** (depends on this):
- `electron-shell-packaging` — main bundle, preload bundle, renderer dist are the packaging input consumed by electron-builder's `files` config
- `e2e-testing` — provides the project scaffold, test runner, and TS build output that the e2e fixture project imports; also defers the GitHub Actions story to that node

**Shared concerns**:
- `ipc-architecture` — shared IPC message types live in the `shared/` folder both build contexts import via the `@shared/*` alias (`electron-vite` scaffold convention)
- `terminal-rendering` — xterm.js bundling choices (addons, worker files) cross the Vite config; renderer-side Vitest + jsdom is the testing seam for rendering components
- `status-detection` — pure-function status parser is prime Vitest unit-test territory; byte-fixtures-in-code is the committed detector test strategy
- `persistence-layer` — `better-sqlite3` native module (if chosen over JSON) requires `externalizeDepsPlugin` treatment in the electron-vite config; this is where the Vite-externalisation discussion lands
- `input-focus-management` _(added 2026-04-19 via input-focus-management explore)_ — `focus-trap` npm (~8KB, pure JS) added as renderer-scope runtime dep for modal focus-trap (primary consumer: `new-session-dialog`); no native surface, no `electron-rebuild` or ASAR-unpack concern. `tinykeys` explicitly NOT added — hand-rolled hotkey matcher (~40 LoC) fits project idiom; tinykeys remains a documented upgrade path if chord support ever lands.
- `new-session-dialog` _(added 2026-04-19 via new-session-dialog explore)_ — `string-argv` npm (~1KB, pure JS) named as an upgrade path for command-field quoted-argument support; NOT a MVP dep. Naive `split(/\s+/)` inside `pty-session-manager.spawn()` is MVP-sufficient with documented limitation. Activation trigger: concrete user report, not speculative. Also: shell-syntax parsing explicitly NOT supported (product-level invariant — Terminus spawns via node-pty directly, not shell).

**Coupled decisions**:
- `toolchain-meta-framework` (with `electron-shell-packaging`, `ipc-architecture`) — effectively resolved by the `electron-vite` choice: its `out/` layout feeds electron-builder's `files` config, and its `shared/` scaffold hosts the typed-contract workspace ipc-architecture requires

## History
- 2026-04-26 /architector:decide — promoted `decided` → `ready`. All sub-decisions resolved, no unresolved open questions, all implications propagated to connected nodes (electron-shell-packaging, ipc-architecture, persistence-layer, terminal-rendering, status-detection, pty-session-manager, input-focus-management, new-session-dialog, session-history-sidebar, e2e-testing). Status promotion only — no substance change. Triggered by /architector:finalize gate-check requiring all blocking nodes at `ready`.
- 2026-04-18 /architector:explore — created as scope-break during electron-shell-packaging exploration; seeded with stack commitment (TS + Vite + ESLint + Vitest) and six open decisions; full explore+decide deferred to next session
- 2026-04-19 /architector:explore — resolved all 6 triage questions plus 2 emergent ones: (1) flavour = electron-vite (defaults are features); (2) TS project references with shared/ folder + @shared/* aliases in both contexts; (3) shared/ = plain folder not workspace package — boundary enforced by ESLint no-restricted-imports; (4) ESLint = recommended-type-checked + import-order + no-restricted-imports + react-hooks (renderer); (5) Vitest = jsdom (renderer), strategy (b) real-command spawn (main), byte-fixtures-in-code (status detector); strategy (c) fake-shell fixture documented as upgrade path, cross-noted in status-detection.md; (6) E2E scope-broken to new e2e-testing node (not folded, not deferred — native-module ABI / ASAR-unpack risk is real); (7) CI gate = pre-commit only (Husky + lint-staged: tsc --noEmit + ESLint staged + Vitest affected); (8) pre-public-release revisit rule captured as release gate in electron-shell-packaging. Promoted 3 shared-concerns (terminal-rendering, status-detection, persistence-layer) from self-noted to first-class. Maturity raw-idea → explored. Coupled-decision toolchain-meta-framework effectively resolved by the electron-vite choice.
- 2026-04-20 /architector:decide — locked all 8 leans as a single bundled decision record (electron-vite + TS project references + `@shared/*` aliases + ESLint `recommended-type-checked` with `no-restricted-imports` boundary + Vitest jsdom/strategy-b/byte-fixtures + E2E scope-broken + pre-commit-only CI + GitHub Actions gate owned by packaging). Bundled because the 8 are mutually reinforcing: electron-vite's defaults make items 2–3 natural consequences, item 4's ESLint rules enforce item 3's boundary, `no-floating-promises` is load-bearing for item 5's async test surface, item 7's pre-commit-only scope depends on item 6's E2E scope-break, and item 8's release-gate ownership preserves discipline — locking separately would imply they can be reconsidered independently (they cannot). Dep rollup: `tree-kill` + `ansi-parser` + `focus-trap` locked in; Job Objects / `string-argv` / `fuse.js` / `tinykeys` / xterm-in-main / `react-error-boundary` named as upgrade paths with concrete activation triggers (no speculative timelines). Coupled decision `toolchain-meta-framework` closed by the electron-vite choice. Maturity explored → decided.
