# Feature Brief: Status Detection — rungs 2+3 (v0.3)
_Stage: 04_
_Created: 2026-04-24 via /architector:finalize_
_Updated: 2026-04-27 via /architector:finalize — scope narrowed to rungs 2+3 only; rung-1 (OSC 133) work moved out to new Stage 05 (shell-integration). No re-litigation of Stage 04 leans._
_Arch nodes covered: status-detection_

## Goal
Implement the most product-differentiating layer: answering "what is this session doing right now?" by inferring one of `active | waiting | idle | error | stopped` from the PTY byte stream and exit events, **for any CLI or TUI** — agent CLIs (Claude, codex, aider, gemini-cli), dev servers, build watchers, plain shells. After this stage, the overview-bar tiles (Stage 03) come alive — users can see at a glance which sessions are working, which are waiting for input, and which are silently stuck.

This stage delivers **the correctness floor** — the heuristic two-rung detector (rung 2 idle-timeout + rung 3 byte-delta redraw subtractor) that works for every session regardless of shell or CLI. Rung 1 (deterministic OSC 133 markers from an integrated shell) lands additively in Stage 05 (shell-integration); when both stages are in, OSC 133-emitting sessions get exact transitions while everything else continues to ride this stage's heuristic floor.

## Context
- Stage 01–03 have landed: shell, MVP core, dialog, overview bar. The overview-bar tier escalation logic (Tier 1 at 0–60s waiting, Tier 2 at 60s+, Tier 3 at 300s+) was wired in Stage 03 but dormant because the `status` field never transitioned out of `active`. This stage wakes it up.
- `settings.json` v1 already has the detection fields from Stage 01: `detection.idleTimeoutMs` (default `9000`), `detection.logByteSamples: boolean` (default `false`). _(`detection.spinnerPatterns` was retired during 2026-04-27 generic-CLI repositioning — was Claude-positioning artefact; see §"Key Decisions Already Made" below.)_
- `ansi-parser` npm dep was added in Stage 01 (~15KB) — used here for byte-delta redraw tracking via the OSC handler. Stage 05 (shell-integration) layers OSC 133 + OSC 7 handlers on top of the same parser instances.
- winston + file rotation is already the logging substrate (from electron-shell-packaging mandate in Stage 01); this stage introduces the **classification jsonl** stream.
- PTY byte stream + `exit` event are this detector's sole inputs, already flowing in main from pty-session-manager (Stage 02).
- Status-change envelope `{ sessionId, status, timestamp }` is already defined in IPC (Stage 01); this stage produces the events.
- **shell-integration** node is `decided` (2026-04-27, 5-decision bundle D1–D5) and lands as **Stage 05**. Its rung-1 contract is documented and its OSC 133 + OSC 7 handlers will plug into the parser instances created here, but **no rung-1 code ships in this stage**. Stage 04 ships strictly the rung-2 + rung-3 floor.

## What Needs to Be Built

**Architectural invariant (already established in Stage 01, restated here for implementer)**
- Status detection is a **main-process module** — raw byte firehose NEVER crosses IPC. Renderer sees only `{ sessionId, status, timestamp }`. Any future refactor proposing to move detection to renderer needs to re-justify why IPC should carry the raw stream.

**Two-rung correctness floor (CLI-agnostic)**

The detector ships in this stage as two rungs of decreasing confidence. Rung 1 (deterministic OSC 133) lands additively in Stage 05; the parser instance created here is the host for it.

| Rung | Mechanism | Confidence | Coverage | Stage |
|------|-----------|-----------|----------|-------|
| 1 | OSC 133 markers (shell integration) | Deterministic | Sessions running an integrated shell that emits OSC 133;A/B/C/D | **Stage 05 (out of scope here)** |
| 2 | Idle-timeout | Heuristic | Universal — works for any CLI on any platform | **Stage 04 (this)** |
| 3 | Byte-delta redraw subtractor | Heuristic | CLI-agnostic spinner suppression (no allow-list) | **Stage 04 (this)** |

1. **Rung 2 — Idle-timeout = correctness floor.**
   - After `detection.idleTimeoutMs` of no meaningful output → `waiting` transition fires unconditionally.
   - This is the universal path. Works regardless of shell, CLI, or platform. **The product promise rides on this rung**, not on rung 1 or 3.
   - **`detection.idleTimeoutMs` default `9000`, clamped to `[3000, 60000]` at Store facade read time** (not just documented as guidance). Values above 60s defeat the product promise; below 3s produce false positives. Enforced once, at read time, before any consumer sees the value. This clamp is the one change to `Store.settings` read semantics originating here.
   - **Graceful degradation guarantee.** If shell integration breaks (Stage 05), if byte-delta misclassifies, if any CLI/TUI changes its output format — rung 2 still fires `waiting` after the timeout. Format drift = latency regression, never correctness regression.

2. **Rung 3 — Byte-delta redraw subtractor (no allow-list).**
   - Tracks `(cursor-back) + (same-column overwrite) + (cursor-back)` patterns producing no net screen change → treated as redraw noise; doesn't reset the idle timer.
   - **CLI-agnostic by design.** No pattern allow-list, no per-CLI tuning, no `// Last updated for claude-code vX.Y` comments. Works for any spinner format because it detects the *mechanic* (cursor-rewind + redraw), not specific bytes.
   - Hysteresis resolved implicitly by the subtractor; no separate debounce layer.
   - **Schema delta vs Stage 01:** `detection.spinnerPatterns: string[]` is **retired** (was Claude-positioning artefact). Persistence-layer schema change required — covered as part of this stage's `/deep-plan`.
   - Rejected: explicit spinner allow-list (Claude-specific defaults; doesn't scale to "any CLI").
   - Rejected: pure byte-cadence detection (cannot distinguish `waiting` from `idle` — collapses core product value).

3. **Per-session parser instances ready for rung-1 in Stage 05.**
   - `ansi-parser` instance created **per `sessionId`** at session start (per-session state isolation; destroyed on session cleanup; cross-session shared state would be catastrophic).
   - Stage 04 uses the instance for rung-3 cursor-tracking events. Stage 05 will register an OSC handler for `OSC 133;X[;N] ST` and `OSC 7 ST` on the same instance.
   - **Implementer constraint:** the parser-creation API in this stage MUST allow Stage 05 to attach additional OSC handlers without modifying Stage 04 code paths. Don't fold rung-3's cursor-tracking into a private/closed parser config.
   - Rejected: xterm.js headless `Terminal` (over-pays for full screen reconstruction; named upgrade path if sub-state detection ever needs screen inspection).
   - Rejected: strip-then-match regex over stripped text — broken for alt-buffer sequences (stripping discards control codes; matters for byte-delta).

**Cold-start default state (mirror-note from shell-integration D5)**
- The 50–500ms window between PTY ready and the first idle-timeout tick **defaults to `active`**, not `waiting` or `idle`. Reflects that the shell IS sourcing rc during cold-start.
- Applies to **all** sessions at spawn regardless of whether OSC 133 will eventually arrive (Stage 05) or not.
- Protects the `waiting` indicator's signal value — pulsing-border + Tier-1/2/3 escalation is the highest-signal UI affordance in `session-overview-bar` (Stage 03); flicker on every spawn would teach users to ignore it.
- Mirror-noted from shell-integration's D5 decision (2026-04-27); landed in Stage 04 because cold-start applies even to sessions with no shell integration.
- **Must be preserved, not "fixed" later.** Defending against a future "the new session shows active before any output, that's a bug, let me change it to waiting" PR is the reason this lean is documented at this depth.

**Suspend/wake robustness = `process.hrtime.bigint()` + Electron `powerMonitor`.**
- `powerMonitor.on('suspend')` pauses timers; `powerMonitor.on('resume')` restarts from current moment (suspend duration NOT carried over).
- Laptop use is primary, not incidental.
- Raw `hrtime.bigint()` alone insufficient — keeps counting during suspend on most OSes; sessions would all appear stale after laptop wake.
- `powerMonitor` consumption is already documented in Stage 01 (electron-shell-packaging mirror-note); any main-process refactor must preserve this wiring.

**Detector versioning + classification logging.**
- `class StatusDetector { readonly version = 1 }`.
- **Winston jsonl with file rotation** (inherits logging substrate from Stage 01). File: `<userData>/logs/status-classification.<YYYY-MM-DD>.jsonl` with rotation.
- **String-enum `reason` field in log records:**
  - `idle-timeout-9000ms` (numeric suffix reflects actual configured timeout at fire time)
  - `meaningful-output-arrived`
  - `exit-event`
  - `error-pattern-matched` (reserved enum value; no patterns ship at MVP — see "Out of Scope")
  - `hint-accelerated` (reserved enum value; populated by Stage 05 OSC 133;C → active transitions when that lands)
- **`detectorVersion` in logs only** — **explicitly excluded from IPC status-change envelope** (debugging concern, not consumer concern; already locked in `ipc-architecture.md` status-change envelope shape).
- **Byte-sample capture gated by `settings.json.detection.logByteSamples: boolean`** (default `false`). When true, recent byte window is captured at transition time for post-mortem.

**Exit-freeze + platform normalisation.**
- PTY `exit` event is a **hard freeze**: status → `stopped`, emitted ONCE, no further transitions for that `sessionId`. Post-exit bytes are forwarded to logger tagged `"post-exit-bytes"` only — suppressed from status emitter.
- `\r\n → \n` **normalised at ingest** — single transformation point; all matchers stay platform-agnostic. Stage 05 OSC 133 parsing rides this same normalisation.
- Same `exit` event is pty-session-manager's `exitReason` trigger (Stage 02); both consumers see the same event.

**Test strategy (inherited from build-toolchain Stage 01 decision)**
- **Byte-fixtures-in-code** (primary, committed for MVP) — captured ANSI sequences as `Uint8Array` literals in `.ts` test files, fed to the pure detector function. No subprocess. Fixtures cover idle-timeout boundary (rung 2) and redraw-only spinner patterns (rung 3). Stage 05 adds OSC 133 marker fixtures to the same test-fixture surface.
- **Strategy (c) checked-in fake-shell binary** = named upgrade path. Activation trigger: inline byte-arrays stop covering edge cases (multi-sequence scenarios, complex TUI ANSI patterns). Same fake-shell binary serves both Vitest and Playwright (Stage 07 smoke check `(f)`).

**Error pattern detection (deferred / scope-reduced)**
- `reason: 'error-pattern-matched'` value is **reserved in the log enum** but no pattern list ships at MVP. With Stage 05 (rung 1) eventually providing deterministic exit-code-based error transitions via OSC 133;D;N≠0, the regex-pattern alternative is significantly less load-bearing than originally scoped. If ever populated, content is user-extensible only (no hard-coded CLI-specific defaults). **Schema delta:** `settings.json.detection.errorPatterns: string[]` is NOT added at MVP (was previously planned as hybrid defaults + extension; the defaults half is dropped; the extension half can be added later if a concrete need surfaces).

## Dependencies
- **Requires:** Stage 01 (Foundation — `ansi-parser` dep, winston + rotation, `Store.settings` facade, `status-change` IPC envelope, `powerMonitor` API access), Stage 02 (MVP Core — PTY byte stream from `pty-session-manager`, `exit` event, `exitReason` derivation shared with this node). Stage 03 overview-bar is a CONSUMER but not a hard prerequisite — this stage can ship before Stage 03 ships the tier-escalation UI, and they will compose correctly when both are in.
- **Enables:** Stage 05 (shell-integration) — rung-1 OSC 133 + OSC 7 handlers attach to the per-session parser instances created here. Stage 06 (history sidebar icons reflect last-known detection state — no new surface on detector side). Stage 07 (e2e smoke test `(f)` verifies status transitions against the fake-shell fixture, including OSC 133 marker scenarios after Stage 05 lands).

## Key Decisions Already Made
- **Graceful degradation as central design principle** — rung 2 (idle-timeout) must work correctly even if rungs 1 (Stage 05) and 3 fail entirely. Eliminates a whole class of failure modes where any CLI/TUI's output format changes could silently break status correctness. The product promise rides on rung 2, not rungs 1 or 3.
- **CLI-agnostic detection** — no Claude-specific (or any other CLI-specific) parsing on the critical path. Spinner allow-list retired; prompt-glyph hint retired; error-phrase regex retired. Rung 2 is timer-based; rung 3 is mechanic-based; rung 1 (Stage 05) is shell-emitted. None depend on bytes specific to one CLI's output.
- **Rung-1 work explicitly out of scope here.** Per shell-integration D1: Stage 04 ships unchanged with rungs 2+3 as the correctness floor; rung-1 lands as additive surface in Stage 05. **No re-litigation of Stage 04 decisions during Stage 05 implementation.**
- **Per-session parser instance MUST be Stage-05-extensible** — Stage 04 owns parser creation; Stage 05 attaches OSC 133 + OSC 7 handlers without re-architecting. Implementer constraint, not just convention.
- **Cold-start default = `active`** — applies to ALL sessions, mirror-noted from shell-integration D5. Must be preserved, not "fixed."
- **`[3000, 60000]` clamp is enforcement, not guidance** — product promise depends on it; Store facade is the only correct place.
- **`detectorVersion` deliberately excluded from IPC** — already decided in Stage 01 ipc-architecture; don't re-litigate.
- **Post-exit bytes logged but suppressed from status emitter** — both the freeze semantic and the logging tag are load-bearing.
- **`\r\n → \n` normalised at ingest** — single transformation point; Stage 05 OSC 133 parsing inherits this.
- **Schema retirement: `detection.spinnerPatterns: string[]`** — was Claude-positioning artefact; removed from Stage 01 schema. Settings.json field count drops correspondingly. Migration: absent field treated as default (empty/no-op) for any pre-existing settings.json files; Zod schema updated.

## Open Technical Questions
- **Classification-log file path** — relative to LocalAppData override (Stage 01) vs explicit `logs/` under userData. Default: `<userData>/logs/status-classification.<YYYY-MM-DD>.jsonl` with rotation.
- **Byte-sample window size for `logByteSamples=true`** — how many bytes to capture around a transition. Proposal: last 512 bytes. Decide during `/deep-plan`.
- **Parser-instance cleanup trigger** — PTY `exit` event? Session deletion (hard-delete from Stage 06)? Both? Clarify. Stage 05 has the same lifecycle question for OSC handlers.
- **Integration with overview-bar Tier timers** (Stage 03) — Tier 2/3 use `setTimeout`-based timers on the waiting state. Do they share the `hrtime.bigint()` + `powerMonitor` substrate built here, or have their own timer pool? Recommend shared substrate OR explicit duplication call-out during `/interview`.
- **Parser API shape for Stage 05 extensibility** — what's the exposed method surface for "register an additional OSC handler"? Default: thin wrapper exposing `parser.on('osc', handler)` filtered by OSC code. Decide during `/deep-plan` so Stage 05 can plug in without surgery.

## Out of Scope for This Stage
- **Rung 1 — OSC 133 / shell integration** — lands in Stage 05. This stage delivers the heuristic floor; the deterministic top rung is additive.
- **OSC 7 CWD capture** — same stage as rung 1; needs the same OSC parser-handler hookup. Stage 05.
- **Error-pattern regex library** — `errorPatterns` settings field is NOT shipped at MVP. With Stage 05's OSC 133;D;N≠0 eventually providing deterministic exit-code error transitions, the regex alternative is not load-bearing. Activation if ever revisited: concrete observed need for a CLI that doesn't emit non-zero exit but produces text-recognisable errors.
- **CLI-specific or agent-specific output parsing** — explicitly out of scope. No spinner allow-list, no prompt-glyph regex, no per-CLI configuration. If a future product need arises (e.g., surfacing tool-use sub-state for agent CLIs), it becomes a separate opt-in node, never on the product-promise critical path.
- **Sub-state detection** (tool-use / message-in-flight / thinking vs running) — named upgrade path gated on product need; requires xterm.js-in-main (also a named upgrade path per build-toolchain). Would necessarily be CLI-specific and therefore separate from this generic-detection node.
- **Settings UI for detection** — settings.json editing is the MVP-level affordance.
- **Log viewer UI** — "Export debug log" action from electron-shell-packaging (Stage 01) is the MVP affordance; no in-app viewer.
- **Historical status timeline** — not persisted per durable/ephemeral split (status is ephemeral).

## Notes for /interview
**Recommend `/deep-plan` directly.** Single node, scope narrowed to rungs 2+3, all leans ratified in `/architector:decide`. The open technical questions above are sized for `/deep-plan` resolution, not a full `/interview` round.

`/interview` is warranted only if:
- The parser-API shape for Stage 05 extensibility surfaces concrete codebase-level questions during planning (e.g., is there an existing event-emitter convention to mirror?).
- The shared-vs-independent timer substrate question with Stage 03's Tier 2/3 logic surfaces an architectural concern that Stage 03's brief left open.
- `detection.spinnerPatterns` schema retirement turns out to need a Zod-discriminated-union version bump (rather than a plain field-removal) once the persistence-layer code is in front of you.

Implementation phases likely:
1. Per-session parser instance lifecycle + extensible OSC-handler API (Stage 05 hook point)
2. Idle-timeout state machine + `[3000, 60000]` clamp at Store facade
3. Byte-delta redraw subtractor (rung 3) integrated with parser
4. `\r\n → \n` ingest normalisation + post-exit byte tagging + exit-freeze
5. Cold-start `active` default + `powerMonitor` suspend/resume + `hrtime.bigint()` substrate
6. Winston jsonl classification log + `reason` enum + `logByteSamples` gating
7. `detection.spinnerPatterns` schema retirement (Zod + migration mechanics)
8. Byte-fixture test pack (rungs 2 + 3 boundary cases)
