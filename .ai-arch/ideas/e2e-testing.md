# Idea: E2E Testing
_Created: 2026-04-19_
_Slug: e2e-testing_

## Description
End-to-end smoke tests against the **packaged** Electron binary. Not against
dev-mode output, not against unit-tested logic — against the `.exe` that
will actually ship. Purpose: catch the packaged-mode breakage class
(native-module ABI mismatch, ASAR-unpack path wrong, preload path resolves
differently in packaged vs dev, `app.getPath('userData')` points somewhere
unexpected) that unit and integration tests structurally cannot catch.

Scoped intentionally small: not full UI coverage. Minimal happy-path smoke —
launch app, spawn session, verify terminal renders, kill session, quit.
Grows only when a real bug escapes.

## Priority
blocking

_Note: blocking for the public-release milestone, not for day-one MVP. The
gate this node activates — GitHub Actions on `windows-latest` — is the
same gate `electron-shell-packaging`'s signing-revisit rule references._

## Maturity
ready

## Decision
_Decided: 2026-04-20_

### What Was Decided
Lock the 14-part bundle — 7 core leans + 3 scope commitments (tool / activation trigger / smoke scope) + 3 named future actions pinned to explicit triggers + 1 mirror-note integration from ipc-architecture's error-handling ownership. Bundle is coherent because all 3 upstream dependencies (electron-shell-packaging, build-toolchain) and all 3 shared-concern targets (pty-session-manager, persistence-layer, ipc-architecture) are already `decided` — no upstream risk, no pending contracts to resolve.

| # | Area | Locked Choice |
|---|---|---|
| 1 | **Test-data isolation** | `TERMINUS_USERDATA` env var → `app.setPath('userData', process.env.TERMINUS_USERDATA)` **before `whenReady`** (same hook as LocalAppData default). Tempdir `test-results/userdata-<runId>/` per run. `afterEach` cleans only on `testInfo.status === 'passed'`; failed dirs survive for post-mortem. Disk growth delegated to CI artifact retention |
| 2 | **E2E umbrella flag** | `TERMINUS_E2E=1` → `isE2E` boolean resolved once at main-process startup, imported by any module that branches. **Gates OFF** (suppressed): first-launch welcome UI, `-webkit-app-region: drag` on titlebar (Playwright must click through), electron-updater, crash reporter, file logging (redirected to stderr for Playwright log capture). **Kept ACTIVE**: tray icon (quit-from-tray is smoke-tested; tray brittleness under Playwright is a bug to fix, not hide), powerMonitor |
| 3 | **Teardown** | Layered IPC-first with OS-sweep escape hatch. `afterEach`: `killAllSessions()` via IPC → wait ≤15s → on timeout, OS-level sweep of node-pty / conpty host processes whose parent PID = Electron PID → **structured warning log** `"E2E teardown escaped to OS sweep — sessionId: X, PID: Y, elapsed: Zms"`. Escape-hatch never silently passes — regular sweeps surface as a real bug to fix |
| 4 | **Packaged-binary discovery** | Deterministic glob `dist/*.exe`. electron-builder config: `artifactName=${productName}.${ext}` (unversioned filename). E2E globs, asserts exactly one match, feeds to `electron.launch({ executablePath })`. Rejected on record: `latest.yml` sidecar read, version interpolation, `package.json` version lookup |
| 5 | **Binary target (unsigned window)** | Portable-unpacked output (dir, not installer) until code signing activates. SmartScreen on unsigned installer is an automated-run blocker Playwright cannot dismiss; portable-unpacked skips SmartScreen entirely. SmartScreen-bypass script rejected as fragile (policy drift) |
| 6 | **Fixture project layout** | `e2e/` top-level sibling of `src/` (matches electron-vite convention). Own `playwright.config.ts`; own `tsconfig.json` with `references: [{ path: '../shared' }]` for `@shared/*` alias access. **Excluded** from main Vitest glob (different runner) AND from Husky pre-commit (CI-only gate per build-toolchain's pre-commit-only policy). Playwright registered as dev-only dep |
| 7 | **Flakiness policy** | `retries: 1` globally — cheap insurance against boot-race flakes (DevTools attach, tray icon registration, renderer ready-state) on a 5-test smoke suite. No flake-rate monitoring infra today. Quarantine shape when needed: `.fixme()` with linked issue reference so quarantined tests show up in grep and can't be silently forgotten |
| 8 | **Tool commitment** | Playwright Electron mode (`@playwright/test` + `electron` fixture). Maintained, first-class Electron support, handles main-window lookup + IPC access without extra glue |
| 9 | **CI activation trigger** | Activates **before tagging first public GitHub release** (same gate electron-shell-packaging's signing-revisit rule references). Owner of this node = owner of activation. Minimum matrix: `windows-latest` only. macOS/Linux runners rejected — coverage mirrors Windows-only distribution target, does not compensate for missing platform support |
| 10 | **Smoke scope** | 6 total smoke tests within 5-minute boot budget on windows-latest. (a) Launch packaged `.exe` → main window appears; (b) Create new session (Ctrl+T) → dialog opens; (c) Spawn PTY (folder pick + model pick + submit) → terminal renders with expected prompt; (d) Send `exit` → session tears down; (e) Quit from tray → process table is clean (no orphaned node-pty); (f) **Status-transition wiring against a checked-in fake-shell fixture** (strategy-c upgrade path from build-toolchain; scripted sequence meaningful-output → idle silence > idleTimeoutMs → exit; verifies active → waiting/idle → stopped tile transitions in packaged binary, catches IPC-wiring-breaks-in-packaged-mode class). Same fake-shell binary serves both Vitest (build-toolchain) and Playwright (this node) |
| 11 | **mainErrorHandler E2E mode** (from ipc-architecture) | In E2E mode, `process.on('uncaughtException')` + `process.on('unhandledRejection')` **force log + rethrow** — NOT the orderly-shutdown dialog path. Rationale: Playwright cannot dismiss a native Electron dialog; if the app catches an error and shows Relaunch/Quit dialog, the test hangs until timeout and the failure is hidden behind the UI layer. Force-crash surfaces the stack loudly — process dies, test fails with clear cause, next test starts fresh. Handler stays registered (still want to log); behaviour on catch differs. `killAllSessions()` e2e teardown continues passing NO argument (waits indefinitely for Playwright 15s timeout) — `mainErrorHandler`'s `3000` is a different caller |
| 12 | **Future action A — signing swap** | **Trigger:** when electron-shell-packaging activates code signing. **Action:** switch binary target portable-unpacked → signed installer; verify SmartScreen no longer blocks `electron.launch()`. Clean upgrade path for lean #5 |
| 13 | **Future action B — flake monitoring** | **Trigger:** when smoke suite grows to 15+ tests OR moves to per-PR execution (from CI-gate-only). **Action:** activate retry-rate observability + quarantine-if->5%-over-rolling-week rule. Today's `retries: 1` without monitoring is adequate only for a small CI-gated smoke suite. Explicit flakiness backstop for lean #7 |
| 14 | **Future action C — release-tag gate form** | **Trigger:** first-public-release tag time. **Action:** decide release-tag gate form — (i) GitHub branch-protection rule on tag pattern (hard gate, zero discretion, correct for multi-contributor) vs. (ii) convention (soft gate, tagger discretion, defensible for single-dev). Deferred because the right answer depends on contributor-model at the activation moment, not the current moment |

### Alternatives Considered
| Option | Why not chosen |
|--------|---------------|
| **`fs.rm` real userData between specs** | Parallel CI jobs would race on a shared path; forgetting cleanup pollutes the dev machine. Tempdir-per-run via env-var override is structurally safer |
| **Serial test execution with shared state** | Masks order-dependent bugs; CI-minute cost grows linearly with no upside at current suite size |
| **Disable tray icon under E2E** | Would hide quit-from-tray flow from smoke coverage — exactly the integration point most likely to break in packaged mode. Tray brittleness under Playwright is a bug to fix, not a gate-off |
| **Single-step kill (no escape hatch)** | A test that crashes mid-spawn would leak node-pty subprocesses across subsequent tests on the same runner. Escape hatch is mandatory; structured warning prevents silent normalisation |
| **5s or 30s teardown timeout** | 5s risks false-positive escapes on slow ConPTY teardown; 30s makes CI jobs sluggish. 15s = middle ground justified on observed ConPTY-teardown norm. **Self-calibrating:** structured warning log makes regular sweeps visible — tighten timeout or fix real bug when observed, not a set-and-forget number |
| **Read `latest.yml` for binary path** | Couples e2e harness to auto-updater metadata shape; changes in electron-builder's publish config would silently break binary discovery. Unversioned `artifactName` + glob is simpler and more stable |
| **Read `package.json` version for binary path** | Version string interpolation is a drift source — missed bumps produce not-found errors or test-the-wrong-binary silently |
| **Run e2e against signed installer during unsigned window** | SmartScreen "run anyway" prompt is not Playwright-dismissible. SmartScreen-bypass scripts are fragile and drift with Defender policy updates — would add ongoing maintenance tax for no coverage gain |
| **Run e2e in dev mode** (`electron.launch({ args: ['.'] })`) | Defeats the whole point of this node — the bug class "works in dev, fails in installer" is exactly what packaged-binary e2e exists to catch. Named explicitly in gotchas |
| **`retries: 0`** | Boot-race flakes (DevTools attach, tray icon registration) are real and transient; manual quarantine treadmill at 5-test scale is not worth it |
| **`retries: 2` on CI, `0` locally** | Higher retry budget normalises flakiness; 1 retry is cheap insurance, more invites hiding real races |
| **Add `macOS-latest` / `ubuntu-latest` runners** | node-pty/ConPTY behaviour is Windows-specific — non-Windows runners would test a different PTY backend than ships. Coverage should mirror distribution target, not compensate for missing targets. `windows-latest` + clean userData is representative |
| **Add `windows-2019` to matrix** | Win10 1809+ is declared floor (pty-session-manager lock). `windows-latest` on GitHub Actions is representative of active install base; extra runner adds CI cost without covering a real divergence |
| **Bigger smoke scope** (multi-session layout, IPC contract shape, full UI regression) | Most verification belongs in build-toolchain's Vitest integration tier or byte-fixture tier. The 5-minute boot budget + named-upgrade-paths discipline (15+ tests triggers flake monitoring, new tests must justify themselves) governs scope creep |
| **Fold e2e into build-toolchain** | Different runner, different lifecycle, different CI minutes profile. Folding would make both fuzzy — scope-break was the original reason this node exists as a separate blocker |
| **Soft-gate release tag today** (convention only) | Would lock in a single-dev assumption before the contributor model is known. Deferring to first-release-tag time (future-action C) keeps both doors open |

### Rationale
**The central architectural call is "packaged output, not dev mode"** (lean #4 + #5 + #10). Every other decision in the bundle exists to make running against packaged output practical:

- Portable-unpacked target (#5) exists because SmartScreen blocks unsigned-installer automation
- Deterministic glob (#4) exists because version-stamped paths drift
- `TERMINUS_USERDATA` override (#1) exists because packaged mode resolves userData differently than dev
- `TERMINUS_E2E` umbrella flag (#2) exists because first-run UX + titlebar drag + file logging + auto-updater all make sense in real use but break automation against a packaged binary

**The ipc-architecture integration (#11)** is the reason this decision is landing in its natural shape: `isE2E` was originally specified here as a subsystem-gating flag; ipc-architecture's error-handling ownership explore realised `mainErrorHandler` needs the same boolean for a different branch (force-crash vs. orderly-shutdown). Bundling both uses under one flag is correct — subdividing to `TERMINUS_E2E_SUPPRESS_UI` + `TERMINUS_E2E_FORCE_CRASH` would split a single concept.

**The three future actions (#12, #13, #14)** are trigger-gated by explicit conditions, not dates or vague reminders. This is the same pattern established across the project for upgrade paths (Windows Job Objects, string-argv, Umzug, fuse.js, tinykeys, etc.). Named + triggered + not pre-paid is the discipline.

**The 5-minute boot budget + 6-test smoke scope** is calibrated, not arbitrary: 6 × ~30s + Electron cold-start + ~40s fake-shell scenario ≈ within budget on windows-latest. The budget is the governor — new tests justify themselves against it.

### Implications
**For already-decided upstreams:**
- `electron-shell-packaging` — consumed: portable-unpacked output during unsigned window; unversioned `artifactName`; whenReady hook order for `app.setPath('userData', ...)`
- `build-toolchain` — consumed: Vitest glob exclusion; Husky pre-commit exclusion; `@shared/*` alias via `tsconfig.json references`; strategy-c fake-shell fixture path serves both Vitest and Playwright
- `ipc-architecture` — consumed: `killAllSessions()` IPC command; `isE2E` gate-point for `mainErrorHandler` force-crash mode
- `pty-session-manager` — consumed: `killAllSessions(timeoutMs?)` MUST-RESOLVE contract; tree-kill dogfood path for e2e afterEach teardown
- `persistence-layer` — consumed: userData path override works correctly with Zod startup validation against fresh tempdir

**For the broader project:**
- **All 5 `blocking`-priority nodes are now `decided`.** The architectural foundation is locked. Remaining 8 `explored` nodes (7 `core` + 1 `extension`) are UX/feature-level decides that consume the locked foundation
- **Release-gate ownership unified** here (this node owns GitHub Actions CI activation + windows-latest runner + pre-public-release tag gate form); electron-shell-packaging owns the signing/updating side; no overlap
- **Testing discipline** documented across build-toolchain (Vitest + fake-shell byte fixtures), status-detection (classification log jsonl), and this node (Playwright + packaged binary + fake-shell wiring) — three tiers with clear boundaries

**Ready-criteria check:** decision documented; all open questions resolved; all cross-node implications propagated. Node promoted to `decided` per user scope for this session.

---

## Notes
**Created as a scope-break from `build-toolchain` explore (2026-04-19).**
E2E is structurally different from dev-loop testing: runs packaged output,
separate CI runner, separate fixture project, separate ownership. Folding
it into build-toolchain would make both fuzzy.

**Committed scope (minimal smoke)**
- Launch packaged `.exe` — verify main window appears
- Create new session (Ctrl+T flow) — verify dialog opens
- Spawn PTY (folder pick + model pick + submit) — verify terminal renders
  with expected prompt
- Send `exit` or equivalent — verify session tears down
- Quit from tray — verify process table is clean (no orphaned node-pty
  subprocesses)

**What is NOT in scope for MVP e2e**
- Multi-session layout tests (covered by Vitest integration if at all)
- Status-detection **correctness** (covered by byte-fixtures in
  build-toolchain Vitest — pure-function detector, no subprocess needed).
  **Status-transition wiring** IS in scope for smoke — see below.
- IPC contract shape (covered by build-toolchain Vitest integration tier)
- Full UI regression (out of scope at current audience size)

---

**Smoke-scope addition from status-detection 2026-04-19 explore**

One additional smoke scenario lands in the committed scope to verify the detector-to-UI wiring end-to-end against the packaged binary:

- **Status transition against a scripted fake-shell fixture.** Spawn a session pointing at a checked-in fake-shell binary (strategy (c) from build-toolchain's Vitest-scope discussion — the named upgrade path). The fake-shell emits a scripted sequence: some meaningful output → idle silence longer than `detection.idleTimeoutMs` → an `exit` event. Smoke test verifies:
  1. Overview-bar tile first renders as `active` (meaningful output flowing).
  2. Tile transitions to `waiting` or `idle` after the configured idle timeout (acceptable either — the prompt-glyph hint allow-list may be empty, so `waiting` is optional; `idle` is sufficient for the smoke).
  3. Tile transitions to `stopped` when the fake-shell exits.
- Rationale: catches the class of bug where the detector works in Vitest (pure function) but the IPC wiring between main-side emitter and renderer-side consumer fails in packaged mode — exactly the kind of breakage this node exists to surface. Aligns with build-toolchain's documented upgrade path for checked-in fake-shell fixtures; same fixture binary serves both Vitest (build-toolchain) and Playwright (this node).
- Boot-time budget impact: one additional smoke test × ~30s + idle-timeout wait (~9s) = ~40s. Still within the under-5-minutes-total target.

**Committed tool**
- Playwright Electron mode (`@playwright/test` + `electron` fixture)
- Rationale: maintained, first-class Electron support, handles main-window
  lookup and IPC access patterns without extra glue

**Committed CI gate trigger**
- Activates **before tagging first public GitHub release**
- Owner of this node is also owner of activation
- Minimum matrix: `windows-latest`
- Gate shape: e2e must pass before the public-release tag is created — not
  after

---

**Explored 2026-04-19 — locked leans**

*Test-data isolation*
- Env var: `TERMINUS_USERDATA` (app-specific prefix avoids CI-environment
  collision with other tools)
- Wire-up: `app.setPath('userData', process.env.TERMINUS_USERDATA)` before
  `whenReady`; same hook pattern as the locked LocalAppData default
  override from electron-shell-packaging + persistence-layer
- Tempdir location: `test-results/userdata-<runId>/` per run
- Cleanup: Playwright `afterEach` cleans **only** on
  `testInfo.status === 'passed'`. Failed-test dirs survive for
  post-mortem inspection.
- Disk growth: managed by CI artifact retention policy, not our concern

*E2E umbrella flag*
- `TERMINUS_E2E=1` — resolved once at main-process startup as an
  `isE2E` boolean, imported by any module that needs to branch. Not
  re-evaluated after startup.
- **Gated (suppressed/disabled when `isE2E`):** first-launch
  welcome/toasts/onboarding UI; `-webkit-app-region: drag` on titlebar
  (Playwright must click through); electron-updater; crash reporter;
  file logging (redirected to stderr for Playwright log capture).
- **Kept active (not gated):** tray icon (smoke suite tests
  quit-from-tray — tray brittleness under Playwright is a bug to fix,
  not hide); powerMonitor handlers (no interference with tests).

*Teardown — layered (IPC-first, OS-sweep escape hatch)*
- `afterEach` sequence:
  1. Call `killAllSessions()` via IPC — dogfoods the tree-kill path
     locked in pty-session-manager.
  2. Wait up to **15s** for confirmation.
  3. On timeout: OS-level sweep kills any node-pty / conpty host
     processes whose parent PID = our Electron PID.
  4. Log structured warning on escape-hatch trigger:
     `"E2E teardown escaped to OS sweep — sessionId: X, PID: Y, elapsed: Zms"`.
- 15s rationale: covers normal ConPTY teardown with margin; short
  enough to keep CI jobs responsive.
- Escape-hatch normalisation prevention: the structured warning makes
  "got swept" visible in CI logs. Any test that regularly triggers the
  sweep has a real bug to fix — "got swept" never silently passes.
- Requires new IPC command `killAllSessions()` in the
  pty-session-manager surface; joins the command taxonomy in
  ipc-architecture.

*Packaged-binary discovery*
- Deterministic glob. electron-builder config:
  `artifactName=${productName}.${ext}` (unversioned filename).
- E2E reads: glob `dist/*.exe`, assert exactly one match, feed to
  `electron.launch({ executablePath })`.
- No `latest.yml` sidecar read, no version interpolation, no
  `package.json` version lookup — all three were rejected as sources
  of drift or indirection.

*Binary target during the unsigned window*
- Portable-unpacked output (dir, not installer) until code signing
  activates.
- Rationale: Windows Defender SmartScreen on an unsigned installer is
  an automated-run blocker, not a mere inconvenience; portable-unpacked
  skips SmartScreen entirely.

*Fixture project layout*
- `e2e/` top-level sibling of `src/` — matches electron-vite's
  implicit "src is app code, everything else is tooling" convention
  and Playwright-Electron template defaults.
- Own `e2e/playwright.config.ts`.
- Own `e2e/tsconfig.json` with `references: [{ path: '../shared' }]`
  for `@shared/*` alias access (IPC types needed for assertions).
- Excluded from the main Vitest glob (different runner, different
  lifecycle) **and** from Husky pre-commit (CI-only gate per
  build-toolchain's pre-commit policy).
- Playwright registered as a dev-only dependency.

*Flakiness / retry policy (MVP)*
- `retries: 1` globally — cheap insurance against boot-race flakes
  (DevTools attach, tray icon registration, renderer ready-state) on a
  5-test smoke suite running only on `windows-latest`.
- No flake-rate monitoring infrastructure today.
- Quarantine shape when needed: `.fixme()` with linked issue reference
  in the comment, so quarantined tests show up in grep and can't be
  silently forgotten.

*Smoke-suite boot-time budget*
- 5 minutes total on `windows-latest`.
- 5 smoke tests × ~30s per test + Electron cold-start + ~40s
  status-wiring scenario ≈ within budget.
- If a new smoke test would push past 5 minutes, it has to justify
  itself — most verification belongs in build-toolchain's Vitest
  integration tier, not here.

**Named future actions** (not locked today; each pinned to an explicit
trigger so they don't rot as vague reminders):

1. **When electron-shell-packaging activates code signing:** switch
   e2e binary target from portable-unpacked to signed installer.
   Verify SmartScreen no longer blocks `electron.launch()`.
2. **When smoke suite grows to 15+ tests OR moves to per-PR
   execution:** activate flake-rate monitoring policy — retry-rate
   observability + quarantine-if->5%-over-rolling-week rule. Today's
   `retries: 1` sans monitoring is adequate only for a small
   CI-gated smoke suite.
3. **At first-public-release tag time:** decide release-tag gate
   form — GitHub branch-protection rule on tag pattern (hard gate,
   correct for multi-contributor) vs convention (soft gate, tagger
   discretion, defensible for single-dev). Deferred to the activation
   moment, not locked now.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_`isE2E` mode locked here becomes a formal gate-point for the `mainErrorHandler` shutdown path._

- **`mainErrorHandler` three-mode gating** (prod/dev/E2E) explicitly consumes the `isE2E` boolean locked in this node. In E2E mode:
  - `process.on('uncaughtException')` and `process.on('unhandledRejection')` **force log + rethrow** — NOT the orderly-shutdown dialog path.
  - Rationale: Playwright cannot dismiss a native Electron dialog. If the app catches an error and shows a Relaunch/Quit dialog, the test hangs until timeout; worse, the failure is hidden behind a UI layer.
  - Force-crash surfaces the stack loudly — Playwright sees the process die, test fails with clear cause, next test starts fresh.
- **Existing subsystem-gating list for `isE2E` is EXTENDED by one:**
  - Previously locked gates (suppress): welcome UI, `-webkit-app-region: drag` on titlebar, electron-updater init, crash reporter init, file-logging (redirect to stderr).
  - Previously locked NOT gated (kept active): tray icon, powerMonitor.
  - **NEW (added 2026-04-20):** `mainErrorHandler.ts` branches on `isE2E` to force-crash mode. Not a "gate off" (the handler stays registered — we still want to log the error); the BEHAVIOUR on catch differs.
- **Smoke-test implication:** the existing 5min windows-latest boot budget is unchanged. No new smoke scenarios required specifically for error-handling (the infrastructure either works transparently or crashes visibly; Playwright naturally catches both via normal test assertions).
- **`killAllSessions()` `timeoutMs?` parameter** — existing e2e `afterEach` teardown continues to pass NO argument (waits indefinitely for normal 15s Playwright-level timeout). The `mainErrorHandler`'s passing of `3000` is a different caller and doesn't affect the e2e teardown contract.

**Surface rules for IPC errors: see ipc-architecture's consumption matrix.** E2E tests that need to assert error-UI behaviour (e.g. dialog field-error on folder-missing) reference the matrix for which surface to assert against.

## Triage
_Seeded: 2026-04-19 at node creation via /architector:explore (build-toolchain)_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Fixture project layout** — Playwright-Electron expects its own project file with `testDir`, plus a way to point at the packaged binary.
  _Context: Standard layout is `e2e/` at repo root with its own `playwright.config.ts`, `testDir: 'e2e/specs'`, and `electron.launch({ executablePath: '...' })` pointing at `dist/*.exe` (or wherever electron-builder emits). Keeping e2e out of the main Vitest workspace is intentional — different runner, different lifecycle, different CI minutes profile._

- **Test-data isolation strategy** — How is `userData` reset between test runs?
  _Context: Options: (a) override `app.setPath('userData', ...)` via an env var read at startup, point it at a tempdir per run. (b) clear the real userData dir before/after each spec with `fs`. (c) run tests serially and accept shared state. (a) is the safest — a tempdir per run means parallel CI jobs don't race, and forgetting cleanup doesn't pollute the dev machine. Needs main-process to honour the env var — wire from day one._

- **Flakiness budget and retry policy** — Electron-Playwright boot flakes (renderer ready-state, DevTools attach race, tray icon registration) are real.
  _Context: Playwright supports per-test retries. Options: (a) `retries: 1` globally, cheap and hides most transient flakes. (b) `retries: 0` with manual quarantine of flaky tests. (c) `retries: 2` for CI only, `0` locally. For a 5-test smoke suite, (a) is sane. If retry rate exceeds ~5%, investigate the underlying race; don't normalise flakiness._

- **Windows-latest CI runner commitment** — node-pty behaves differently on Linux even when it compiles. conpty on Windows has specific boot ordering.
  _Context: `windows-latest` is 2x the Linux-minute cost on GitHub Actions. For a 5-test smoke suite at ~30s per test plus Electron cold-start, budget ~5 minutes per CI run. Acceptable. Do NOT add macOS / Linux runners for MVP — the packaging target is Windows; e2e coverage should mirror the distribution target, not compensate for missing targets._

- **Boot-time budget** — Electron cold-start is slow; smoke-suite minute cost grows linearly.
  _Context: Target: full smoke in under 5 minutes on windows-latest. If a new smoke test would push past that, the test has to justify itself — not every verified scenario needs to live in e2e. Most things can go to build-toolchain's Vitest integration tier._

- **Packaged-binary path resolution** — Where does electron-builder emit the binary, and how does Playwright find it?
  _Context: electron-builder emits to `dist/` by default with a version-stamped filename (`Terminus-0.1.0-x64.exe`). Playwright config reads this via a `glob` or a `package.json` version lookup. Hard-coding the version is a trap. Emit via deterministic flag (`--publish=never`) and read the filename from electron-builder's emitted `latest.yml` metadata, not from hardcoded paths._

- **What does "pass" mean for the release-tag gate** — Hard gate (CI must go green before tag) or soft gate (review CI output, tag anyway if justified)?
  _Context: This is a workflow question, not a tooling question. Options: (a) Branch protection rule on the release tag pattern — enforced by GitHub, zero discretion. (b) Convention — CI status visible but tagger decides. For a single-dev project, (b) is defensible; for a multi-contributor project, (a) is correct. Decide at activation time, not now._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Orphaned node-pty subprocesses in CI** — If a smoke test crashes mid-spawn, node-pty subprocesses may outlive the test. GitHub Actions runners are ephemeral, so this is mostly self-healing, but a local test run can leak processes. Teardown must be defensive: `afterEach` kills any running PTY, `afterAll` quits the Electron app with a timeout escape-hatch.

- **First-run UX interferes with smoke tests** — Tray toasts, first-launch tips, "welcome" dialogs — these appear on a clean userData and can block the smoke-test flow. Either: disable them under an `E2E=1` env var, or have the tests dismiss them explicitly. Decide early so the smoke suite doesn't grow dismissal noise as UX is polished.

- **CI secrets for signing (future)** — When code signing activates (post-MVP per electron-shell deferred decision), the CI job that runs e2e will need the signing cert available. That's a credential-management discussion separate from this node's current scope but worth noting the dependency link.

### Gotchas
Common mistakes or misconceptions in this area:

- **Testing against dev mode instead of packaged output defeats the whole point** — The bug class this node exists to catch is "works in dev, fails in installer." Playwright-Electron supports `electron.launch({ args: ['.'] })` for dev-mode launch; that's the wrong path. Always point at the packaged binary.

- **Playwright `page.click()` works oddly in Electron main window** — Custom titlebar drag regions (`-webkit-app-region: drag`) block pointer events in Playwright. Either test elements inside non-drag regions, or explicitly clear the `-webkit-app-region` CSS under an `E2E=1` mode.

- **Windows Defender SmartScreen on unsigned binary** — Unsigned installer + first-run on a fresh CI runner = SmartScreen "run anyway" prompt that Playwright can't dismiss. Mitigation during MVP unsigned window: run e2e on portable-unpacked output, not the installer. When signing activates, switch to the signed installer.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Fixture project layout (recommended: `e2e/` sibling of renderer source with own `playwright.config.ts`)?
2. Test-data isolation mechanism (recommended: userData tempdir per run via env-var override)?
3. Flakiness policy (retries: N, quarantine rule)?
4. Packaged-binary path resolution (read from electron-builder's `latest.yml` vs hardcoded)?
5. Release-tag gate form (branch protection rule vs convention)?
6. E2E-mode UX gates (disable first-run toasts under `E2E=1`)?
7. Smoke-test boot-time budget and growth policy?

## Connections
_Mapped: 2026-04-19 at creation via /architector:explore (build-toolchain)_

**Depends on** (must be decided/ready before this can resolve):
- `electron-shell-packaging` — consumes the packaged binary; this node cannot exist before electron-builder emits a runnable artifact
- `build-toolchain` — consumes the project scaffold, ESLint config, and TS build output; owns the Husky pre-commit story that e2e opts out of

**Shared concerns**:
- `pty-session-manager` — smoke suite must exercise real node-pty spawn on Windows; regressions in PTY integration are exactly the class of bug this node is designed to catch. **Additionally (2026-04-19 explore): new IPC surface `killAllSessions()` required for bulk teardown — exposed for e2e afterEach dogfooding, uses the same tree-kill path as single-session kill.**
- `persistence-layer` — userData path must resolve correctly in packaged mode; startup Zod validation must survive a fresh userData tempdir per test run (`TERMINUS_USERDATA` override read before `whenReady`)
- `ipc-architecture` — `killAllSessions()` IPC command joins the contract specifically for e2e teardown (dogfoods tree-kill path); 15s timeout before OS-sweep escape hatch. Added 2026-04-19 via e2e-testing explore.

**Owns** (this node's exclusive responsibilities):
- GitHub Actions CI configuration (activated before first public GitHub release; minimum matrix: `windows-latest`)
- Playwright-Electron fixture and test harness
- Release-tag gate shape (hard branch-protection rule vs convention)

## History
- 2026-04-26 /architector:decide — promoted `decided` → `ready`. All sub-decisions resolved (14-part bundle), no unresolved open questions, all implications propagated to connected nodes (electron-shell-packaging, build-toolchain, pty-session-manager, ipc-architecture, persistence-layer, status-detection). Status promotion only — no substance change. Triggered by /architector:finalize gate-check requiring all blocking nodes at `ready`.
- 2026-04-19 /architector:explore — created as scope-break during build-toolchain exploration; seeded with minimal smoke scope (launch / spawn / render / kill / quit), Playwright Electron mode commitment, and pre-public-release CI activation rule (windows-latest minimum matrix); triage points captured for 7 open questions; explore+decide deferred to next session
- 2026-04-19 /architector:explore — resolved all 7 suggested-reading questions + 1 hidden concern (orphan subprocess teardown) into decide-ready leans. Locked 7 directions: (1) `TERMINUS_USERDATA` env var + `test-results/userdata-<runId>/` with cleanup-on-pass-only; (2) `TERMINUS_E2E=1` umbrella `isE2E` boolean gating 5 subsystems (welcome UI, `-webkit-app-region: drag`, electron-updater, crash reporter, file logging) while keeping tray + powerMonitor active; (3) layered teardown — IPC `killAllSessions()` → 15s wait → OS-sweep escape hatch with structured warning log; (4) deterministic `dist/*.exe` glob for binary discovery (no `latest.yml` coupling, no version interpolation); (5) portable-unpacked binary target during unsigned window (SmartScreen blocker avoidance); (6) `e2e/` top-level sibling of `src/` with own `playwright.config.ts` + `tsconfig.json references` for `@shared/*`, excluded from Vitest glob + Husky pre-commit; (7) `retries: 1` globally without flake-rate monitoring for MVP. Pinned 3 named future actions with explicit triggers: code-signing swap to signed installer, flake-rate monitoring activation at 15+ tests / per-PR, release-tag gate form decided at first-release-tag time. New cross-node concern: `killAllSessions()` IPC command must be added to pty-session-manager surface + ipc-architecture contract. Maturity raw-idea → explored. Awaits formal /architector:decide to lock.
- 2026-04-20 /architector:decide — locked 14-part bundle covering (a) 7 core leans (TERMINUS_USERDATA env var + tempdir-per-run + cleanup-on-pass; TERMINUS_E2E=1 umbrella gating 5 subsystems while keeping tray + powerMonitor active; layered IPC-first teardown + 15s + OS-sweep escape hatch + structured warning log; deterministic dist/*.exe glob with unversioned artifactName; portable-unpacked binary target during unsigned window; e2e/ sibling project layout with own playwright.config + tsconfig references + Vitest and Husky exclusion; retries: 1 without flake-rate monitoring for MVP), (b) 3 scope commitments (Playwright Electron mode as locked tool; pre-public-release tag activation trigger with windows-latest minimum matrix; 6-test smoke scope — 5 committed + 1 status-wiring fake-shell fixture — within 5-minute boot budget), (c) integration of ipc-architecture mirror-note — isE2E becomes formal gate-point for mainErrorHandler force-log-and-rethrow mode (Playwright cannot dismiss native Electron dialogs; force-crash surfaces stack loudly rather than hanging behind UI layer); killAllSessions afterEach teardown continues passing NO argument (different caller than mainErrorHandler's 3000), and (d) 3 named future actions pinned to explicit triggers not dates (signing swap to signed installer when electron-shell-packaging activates signing; flake-rate monitoring at 15+ tests or per-PR execution; release-tag gate form at first-public-release tag time — contributor-model-dependent answer). Alternatives rejected on record (condensed): TERMINUS_* prefix confirmed no-collision (#1); 15s timeout justified on ConPTY-teardown norm + structured warning is self-calibrating mechanism not set-and-forget (#3); portable-unpacked chosen over fragile SmartScreen-bypass script (#5); retries:1 correct for 5-test suite with future-action B as flakiness backstop (#7); windows-latest only — macOS/Linux runners test different PTY backend, windows-2019 adds cost without coverage gain (#9); 5-minute budget + named-upgrade-paths discipline governs scope creep (#10). Central architectural call: "packaged output, not dev mode" — every other lean in the bundle exists to make running against packaged binary practical. All 5 blocking-priority nodes now decided; architectural foundation is locked. Remaining 8 explored nodes are UX/feature-level decides consuming this foundation. Maturity explored → decided.
