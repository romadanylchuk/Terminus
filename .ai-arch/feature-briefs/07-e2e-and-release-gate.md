# Feature Brief: E2E Testing + Public Release Gate
_Stage: 07_
_Created: 2026-04-24 via /architector:finalize_
_Renumbered 06 → 07 on 2026-04-27 via /architector:finalize when Stage 05 (shell-integration) was inserted between Status Detection and Session History Sidebar._
_Arch nodes covered: e2e-testing_

## Goal
Add end-to-end smoke tests against the **packaged** Electron binary (not dev-mode output). Catch the packaged-mode breakage class that unit/integration tests structurally cannot — native-module ABI mismatch, ASAR-unpack path wrong, preload path resolves differently in packaged vs dev, `app.getPath('userData')` points somewhere unexpected. This stage also owns the **pre-public-release release-gate list**: when it activates, it is time to cut the first public release.

## Context
- Stage 01–06 have landed: full app functional end-to-end (foundation, MVP core, v0.2 dialog + bar, v0.3 status detection rungs 2+3, v0.3.5 shell integration rung 1, v0.4 history sidebar).
- All 5 `blocking`-priority nodes (build-toolchain, electron-shell-packaging, persistence-layer, ipc-architecture, e2e-testing) have had their decisions locked. This stage consumes every one.
- **`TERMINUS_E2E` umbrella flag** is referenced throughout earlier stages (mainErrorHandler three-mode gating, first-launch UX suppression, etc.). This stage is where the flag's actual test harness consumer lives.
- **Activation timing:** this stage activates **before tagging the first public GitHub release.** Owner of this node is owner of activation. Until activation, no CI minutes are consumed — Stage 01's pre-commit-only hook remains the CI gate.
- **Related parallel decisions** (tracked here, action may be simultaneous or deferred):
  - **Windows code signing** — revisit rule in `project-context.md` Deferred Decisions. Signing-swap is future-action A within this stage.
  - **Update channel beta** — named upgrade path trigger = real external-contributor pre-release request. Not in this stage unless triggered.

## What Needs to Be Built

### Test-data isolation (lean 1)
- **`TERMINUS_USERDATA` env var** → `app.setPath('userData', process.env.TERMINUS_USERDATA)` **before `whenReady`** (same hook as LocalAppData default override from Stage 01 persistence-layer).
- **Tempdir per run:** `test-results/userdata-<runId>/`.
- **`afterEach` cleans only on `testInfo.status === 'passed'`** — failed-test dirs survive for post-mortem.
- Disk growth delegated to CI artifact retention.

### E2E umbrella flag (lean 2)
- **`TERMINUS_E2E=1`** → `isE2E` boolean resolved once at main-process startup, imported by any module that branches.
- **Gated OFF (suppressed):** first-launch welcome UI (if any), `-webkit-app-region: drag` on titlebar (Playwright must click through), electron-updater, crash reporter, file logging (redirected to stderr for Playwright log capture).
- **Kept ACTIVE:** tray icon (quit-from-tray IS smoke-tested; tray brittleness under Playwright is a bug to fix, not hide), `powerMonitor`.
- Single flag covers BOTH subsystem-gating AND `mainErrorHandler` force-crash mode (lean 11 below). Subdividing to `TERMINUS_E2E_SUPPRESS_UI` + `TERMINUS_E2E_FORCE_CRASH` would split a single concept.

### Teardown (lean 3)
- **Layered IPC-first with OS-sweep escape hatch:**
  1. `afterEach`: `killAllSessions()` via IPC (no-argument form — waits indefinitely for Playwright's 15s timeout) → wait ≤15s
  2. On timeout, OS-level sweep of node-pty / conpty host processes whose parent PID = Electron PID
  3. **Structured warning log:** `"E2E teardown escaped to OS sweep — sessionId: X, PID: Y, elapsed: Zms"`
- Escape-hatch NEVER silently passes — regular sweeps surface as real bugs to fix.
- 5s risks false-positive escapes on slow ConPTY teardown; 30s makes CI jobs sluggish. **15s = middle ground** justified on observed ConPTY-teardown norm. Self-calibrating via the structured warning log.

### Packaged-binary discovery (lean 4)
- **Deterministic glob `dist/*.exe`.**
- **electron-builder config:** `artifactName=${productName}.${ext}` (unversioned filename).
- E2E globs, asserts exactly one match, feeds to `electron.launch({ executablePath })`.
- **Rejected** (do NOT use): `latest.yml` sidecar read, version interpolation, `package.json` version lookup.

### Binary target during unsigned window (lean 5)
- **Portable-unpacked output (dir, not installer)** until code signing activates.
- SmartScreen on unsigned installer is an automated-run blocker Playwright cannot dismiss; portable-unpacked skips SmartScreen entirely.
- SmartScreen-bypass scripts rejected as fragile.

### Fixture project layout (lean 6)
- **`e2e/` top-level sibling of `src/`** (matches electron-vite convention).
- Own **`playwright.config.ts`**.
- Own **`tsconfig.json` with `references: [{ path: '../shared' }]`** for `@shared/*` alias access.
- **Excluded** from main Vitest glob (different runner).
- **Excluded** from Husky pre-commit (CI-only gate per Stage 01's pre-commit-only policy).
- `@playwright/test` registered as dev-only dep.

### Flakiness policy (lean 7)
- **`retries: 1` globally** — cheap insurance against boot-race flakes (DevTools attach, tray icon registration, renderer ready-state) on a 5-test smoke suite.
- **No flake-rate monitoring infra today.**
- **Quarantine shape when needed:** `.fixme()` with linked issue reference so quarantined tests show up in grep and can't be silently forgotten.

### Tool commitment (lean 8)
- **Playwright Electron mode** (`@playwright/test` + `electron` fixture).
- Maintained, first-class Electron support, handles main-window lookup + IPC access without extra glue.

### CI activation trigger (lean 9)
- **Activate CI before tagging first public GitHub release.**
- Owner of this node = owner of activation.
- **Minimum matrix: `windows-latest` only.** macOS/Linux runners rejected — coverage mirrors Windows-only distribution target, does not compensate for missing platform support.
- **`windows-2019` also rejected** — Win10 1809+ is declared floor; `windows-latest` is representative.

### Smoke scope (lean 10) — 6 total tests within 5-minute boot budget
- **(a)** Launch packaged `.exe` → main window appears
- **(b)** Create new session (Ctrl+T) → dialog opens
- **(c)** Spawn PTY (folder pick + model pick + submit) → terminal renders with expected prompt
- **(d)** Send `exit` → session tears down
- **(e)** Quit from tray → process table is clean (no orphaned node-pty)
- **(f)** **Status-transition wiring against a checked-in fake-shell fixture** — strategy-c upgrade path from build-toolchain; scripted sequence meaningful-output → idle silence > idleTimeoutMs → exit; verifies active → waiting/idle → stopped tile transitions in packaged binary. Catches IPC-wiring-breaks-in-packaged-mode class.
  - **OSC 133 path available post-Stage-05** — the same fake-shell can additionally emit OSC 133;C / OSC 133;D markers to exercise rung-1 wiring in the packaged binary. Decision deferred to `/interview` at activation time: keep `(f)` as rungs 2+3 only (matches the 5-minute smoke budget) OR split into `(f)` rungs-2+3 + `(g)` rung-1 if the budget allows.
- **Same fake-shell binary serves both Vitest (Stage 04 status-detection tests, Stage 05 shell-integration snippet tests) and Playwright.**
- **5-minute budget = governor.** 6 × ~30s + Electron cold-start + ~40s fake-shell scenario ≈ within budget on windows-latest. New tests must justify themselves against it.

### `mainErrorHandler` E2E mode (lean 11, from Stage 01 ipc-architecture)
- In E2E mode, `process.on('uncaughtException')` + `process.on('unhandledRejection')` **force log + rethrow** — NOT the orderly-shutdown dialog path.
- Rationale: Playwright cannot dismiss a native Electron dialog; if the app catches an error and shows Relaunch/Quit dialog, the test hangs until timeout and the failure is hidden behind the UI layer. Force-crash surfaces the stack loudly — process dies, test fails with clear cause, next test starts fresh.
- Handler stays registered (still want to log); behaviour on catch differs.
- `killAllSessions()` e2e teardown continues passing NO argument (waits indefinitely for Playwright 15s timeout) — `mainErrorHandler`'s `3000` is a different caller.

### Future actions (lean 12, 13, 14) — pinned to explicit triggers
- **Future action A — signing swap.** **Trigger:** when electron-shell-packaging activates code signing. **Action:** switch binary target portable-unpacked → signed installer; verify SmartScreen no longer blocks `electron.launch()`. Clean upgrade path for lean #5.
- **Future action B — flake monitoring.** **Trigger:** when smoke suite grows to 15+ tests OR moves to per-PR execution (from CI-gate-only). **Action:** activate retry-rate observability + quarantine-if->5%-over-rolling-week rule. Today's `retries: 1` without monitoring is adequate only for a small CI-gated smoke suite.
- **Future action C — release-tag gate form.** **Trigger:** first-public-release tag time. **Action:** decide release-tag gate form: (i) GitHub branch-protection rule on tag pattern (hard gate, zero discretion, correct for multi-contributor) vs. (ii) convention (soft gate, tagger discretion, defensible for single-dev). Deferred because right answer depends on contributor-model at activation moment.

### Release-gate list (from electron-shell-packaging Stage 01, surfaced here for activation)
When this stage activates, the following pre-public-release revisits MUST be swept:
- **GitHub Actions CI activation** (owned by this node) ✓ handled by lean 9
- **Windows code signing revisit** (owned by electron-shell-packaging; see `project-context.md` Deferred Decisions) — future-action A above
- **Log-export-vs-Sentry revisit** (owned by electron-shell-packaging) — likely stays local log export unless audience grows; named upgrade path

## Dependencies
- **Requires:** Every prior stage (01–06). The smoke suite exercises the full feature stack — PTY lifecycle, terminal rendering, layout engine, input/focus, new-session-dialog, overview-bar, status-detection rungs 2+3, shell-integration rung 1 (OSC 133 path in smoke `(f)`), history sidebar, tray quit. Gaps in any prior stage surface as e2e failures.
- **Enables:** first public GitHub release. After activation + green smoke, tag `v1.0.0`.

## Key Decisions Already Made
- **"Packaged output, not dev mode"** is the central architectural call — every other decision in the bundle exists to make running against packaged output practical.
- **Single `TERMINUS_E2E` flag** — bundled uses (UI suppression AND mainErrorHandler force-crash) are two applications of one concept.
- **`retries: 1` is the sweet spot** at 5-test smoke scale — `retries: 0` produces boot-race flakes; `retries: 2` normalises flakiness.
- **Tray icon NOT gated off under E2E** — would hide the quit-from-tray flow, exactly the integration point most likely to break in packaged mode.
- **`windows-latest` only** — macOS/Linux runners would test a different PTY backend than ships; coverage should mirror distribution, not compensate for missing targets.
- **Unversioned `artifactName` + glob** is simpler and more stable than `latest.yml` read or version interpolation.
- **Escape-hatch never silently passes** — structured warning log makes regular sweeps visible.
- **Testing discipline documented across three tiers:**
  - Tier 1: `build-toolchain` Vitest + fake-shell byte fixtures (Stage 01)
  - Tier 2: `status-detection` classification log jsonl (Stage 04)
  - Tier 3: this node — Playwright + packaged binary + fake-shell wiring

## Open Technical Questions
- **Fake-shell fixture format** — checked-in `.exe` (cross-runner binary), `.bat` script, Node script with shebang, or `.ps1`? Same binary must serve both Vitest (main-process spawn testing from Stage 01) and Playwright. Default: Node script that's spawn-able by node-pty; confirm during `/interview`.
- **Test-run `runId` scheme** — UUID v4, timestamp, Playwright's built-in test-id? Whatever Playwright injects easily.
- **electron-builder `artifactName` scope** — applied to ALL targets or specific to portable? Default: applied globally so the rule is consistent when signing activates.
- **Playwright version pinning** — latest-stable or LTS. Default: latest-stable at activation time; re-pin on green.
- **E2E `.fixme()` issue-link convention** — JSDoc `@see`, inline comment with GitHub issue URL, or test-tag? Default: inline comment with issue URL so grep finds them.
- **Tray-icon click detection in Playwright** — tray icons on Windows are non-trivial to drive programmatically. Confirm Playwright's `electron` fixture can reach tray (may need native window enumeration helper). Potential blocker for lean 10(e); if so, plan a fallback (IPC command that simulates tray quit).
- **`logs/` redirect for `TERMINUS_E2E`** — winston → stderr. Does Playwright's log-capture work on stderr OR do we need a different mechanism? Verify early.
- **`powerMonitor` "kept active" in E2E mode** — decision record says "yes" but is there a Playwright-driven suspend/resume simulator? If not, `powerMonitor` in E2E is effectively inert (fires only on real OS events). Acceptable; document.
- **Release-tag gate form (future action C)** — decide at first-release-tag time, not now. Record the defer.

## Out of Scope for This Stage
- **macOS / Linux runners** — explicitly rejected.
- **`windows-2019` matrix expansion** — explicitly rejected.
- **Full UI regression testing** — covered by Vitest + jsdom (Stage 01 build-toolchain tier); 5-minute boot budget governs smoke scope.
- **Multi-session layout tests** — covered by Vitest integration if at all.
- **Status-detection correctness tests** — covered by byte-fixtures in Stage 04 Vitest; status-transition WIRING (lean 10f) is e2e scope but CORRECTNESS is not.
- **Flake-rate monitoring infra** — future-action B (gated on suite-size trigger).
- **Signed installer as e2e target** — future-action A (gated on signing activation).
- **Beta update channel** — named upgrade path in electron-shell-packaging; not in this stage unless triggered.

## Notes for /interview
**Activation-gated stage.** Until the activation trigger fires ("about to tag first public GitHub release"), this stage sits at `not started` in the todo list but CONSUMES no CI minutes. When triggered:
1. `/interview` FIRST — open technical questions above are implementation-consequential (fake-shell format, tray simulation fallback, stderr log capture).
2. Sweep the release-gate list simultaneously — code signing revisit, log-export revisit, release-tag gate form decision.
3. `/deep-plan` → `/implement` → `/final-check` as usual.
4. On green smoke: tag `v1.0.0`.

The three future actions (A, B, C) are NOT implemented in this stage's first pass. They are captured as activation triggers in-code (comments at the portable-unpacked config, at the `retries: 1` line, at the release-tag documentation) so future implementers see the same triggers.
