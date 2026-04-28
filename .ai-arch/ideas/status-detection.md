# Idea: Status Detection
_Created: 2026-04-18_
_Slug: status-detection_

## Description
The most product-differentiating layer. Answers the question "what is this session
doing right now?" by inferring one of five statuses from the PTY output stream
and process state. Intentionally isolated in its own module so that the detection
logic can be swapped as agent / CLI / TUI output formats evolve.

**Re-scoped 2026-04-27** following project repositioning to generic agent/CLI session
manager: detection is now CLI-agnostic. Top rung is OSC 133 semantic shell integration
(see new `shell-integration` node); idle-timeout remains the universal correctness
floor; byte-delta redraw subtractor handles spinner suppression without an allow-list.
The original 6-lean bundle (decided 2026-04-22) carried Claude-specific assumptions
in lean 1 (prompt-glyph hint via alt-buffer + cursor + bottom-line) and lean 3
(spinner allow-list); both are superseded — see "Re-scope notice" below the Decision
header.

## Priority
core

## Maturity
decided

## Decision
_Decided: 2026-04-22; re-scoped 2026-04-27_

### Re-scope notice (2026-04-27)
Following project repositioning from "Claude Code Terminal Manager" to generic
agent/CLI session manager, detection went from CLI-flavoured to CLI-agnostic.
Bundle reorganised as **three rungs of decreasing confidence** (rung 1 OSC 133
markers via shell-integration; rung 2 idle-timeout; rung 3 byte-delta redraw
subtractor) plus the four supporting leans on suspend/wake, versioning,
exit-freeze, and platform normalisation. Specifics:

- **Lean 1 reduced** — `ansi-parser` now tracks (i) OSC 133 markers and
  (ii) byte-delta redraw state. The prompt-glyph hint signals (alt-buffer
  toggle, cursor visibility, bottom-line non-whitespace) are **retired** —
  they were Claude-positioning artefacts; rung 1 (OSC 133) replaces them
  for fast-path latency, and without it the timeout floor (rung 2) is
  always the truth source.
- **Lean 3 simplified** — spinner allow-list is **retired**. Byte-delta
  fallback (lean 3's "Layer 2") is now the entire spinner-suppression
  mechanism. CLI-agnostic by design; works because it detects the
  *mechanic* (cursor-rewind + redraw) not specific bytes. Settings field
  `detection.spinnerPatterns: string[]` retired.
- **`error-pattern-matched` log-reason value** retained in the enum but
  the previously-planned `detection.errorPatterns: string[]` settings
  field is **not added at MVP**. OSC 133;D;N≠0 provides deterministic
  exit-code-based error transitions for integrated shells; CLIs with no
  shell integration use PTY exit-code via the existing freeze semantic.
- **Leans 4–6 unchanged** (suspend/wake, versioning + classification log,
  exit-freeze + line-ending normalisation).
- **Cross-node delta**: new dependency on `shell-integration` node
  (raw-idea, 2026-04-27); persistence-layer schema delta on retiring
  `detection.spinnerPatterns`.

The original 6-lean bundle text below remains as the historical decision
record — superseded items are marked. Read this notice as the current
authoritative summary.

### What Was Decided
Six-lean bundle locked in full _(2026-04-22; leans 1 and 3 superseded
2026-04-27 per re-scope notice above)_:

1. **ANSI parser = dedicated `ansi-parser` (~15KB, rung b)** — stateful parser tracks exactly 4 signals per session: alt-buffer toggle, cursor visibility, bottom-line content, spinner-subtractor state. Per-session state isolation: a separate parser instance is instantiated per `sessionId` and destroyed on session cleanup. A single shared parser state across sessions would cause cross-session contamination (rare but catastrophic when it happens).

2. **Waiting-detection trigger = idle-timeout is the correctness path; ANSI hint is the latency path** — after `detection.idleTimeoutMs` of no meaningful output, the `waiting` transition fires unconditionally. ANSI hint (alt-buffer active + cursor visible + bottom-line non-whitespace) can accelerate the transition but never prevent it. A detector that fires `waiting` only via ANSI hints — never via timeout — is broken by definition: format drift would silently eliminate waiting detection entirely. `detection.idleTimeoutMs` default `9000`, **clamped to [3000, 60000] at Store facade read time** (not just documented as guidance). Values above 60s defeat the product promise; below 3s produce false positives.

3. **Meaningful-output subtractor = combined (allow-list + byte-delta fallback)** — Layer 1: explicit spinner-pattern allow-list (fast path). Layer 2: byte-delta fallback for novel spinner formats. Hard-coded defaults merged with `settings.json.detection.spinnerPatterns: string[]` extension. Hysteresis resolved implicitly by the subtractor; no separate debounce layer.

4. **Suspend/wake robustness = `process.hrtime.bigint()` + Electron `powerMonitor`** — `powerMonitor.on('suspend')` pauses timers; `powerMonitor.on('resume')` restarts from current moment (suspend duration not carried over). Laptop use is primary, not incidental.

5. **Detector versioning + classification logging** — `class StatusDetector { readonly version = 1 }`. Winston jsonl with file rotation. String-enum `reason` field: `idle-timeout-9000ms | meaningful-output-arrived | exit-event | error-pattern-matched | hint-accelerated`. `detectorVersion` in logs only — **explicitly excluded from IPC status-change envelope** (debugging concern, not consumer concern; locked in `ipc-architecture.md`). Byte-sample capture gated by `settings.json.detection.logByteSamples: boolean` (default `false`).

6. **Exit-freeze + platform normalisation** — PTY `exit` event is a hard freeze: status → `stopped`, emitted once, no further transitions for that `sessionId`. Post-exit bytes forwarded to logger tagged `"post-exit-bytes"` only. `\r\n → \n` normalised at ingest (single transformation point; all matchers stay platform-agnostic).

### Alternatives Considered
| Option | Why not chosen |
|--------|----------------|
| xterm.js headless `Terminal` as ANSI parser | Over-pays for full screen reconstruction when idle-timeout is already primary; named upgrade path if sub-state detection ever needs screen inspection |
| strip-then-match (regex over stripped text) | Broken for alt-buffer sequences — stripping discards control codes; matters for byte-delta tracking |
| Pure byte-cadence detection | Cannot distinguish `waiting` from `idle` — collapses the core product value |
| ANSI-hints-only detection (no idle timeout) | Silently broken by any CLI/TUI format drift; timeout is the graceful-degradation guarantee |
| Raw `hrtime.bigint()` without `powerMonitor` | `hrtime` keeps counting during suspend on most OSes — sessions would all appear stale after laptop wake |
| Single shared `ansi-parser` state across sessions | Cross-session state contamination: one session's OSC marker stream would affect another session's detection |
| `detection.idleTimeoutMs` unclamped (documentation-only guidance) | User could set value above 60s, silently defeating the product promise; Store-level clamp enforces the contract at read time |
| **CLI-specific spinner allow-list** _(2026-04-27 retirement)_ | Cannot scale to "any CLI the user runs"; was Claude-positioning artefact. Byte-delta mechanic-detection works for any spinner format. |
| **Prompt-glyph hint (alt-buffer + cursor + bottom-line)** _(2026-04-27 retirement)_ | Was Claude-CLI-shaped fast path; OSC 133 (rung 1, deterministic) replaces it without CLI-specific assumptions. |
| **`detection.errorPatterns: string[]` hybrid defaults+extension** _(2026-04-27 retirement)_ | Defaults half is CLI-specific; extension half is unproven need. OSC 133;D;N≠0 covers integrated-shell case deterministically; PTY exit-code covers everything else. |

### Rationale
The central design principle is **graceful degradation**: the idle-timeout path (rung 2) must work correctly even if rungs 1 and 3 fail entirely. This eliminates a whole class of failure modes where any CLI/TUI's output format changes could silently break status correctness. Rung 1 (OSC 133, post-2026-04-27 re-scope) is a deterministic latency optimisation when shell integration is active — it reduces latency to ~immediately on the fast path, but contributes zero to correctness. Rung 3 (byte-delta) is mechanic-based spinner suppression, also additive to rung 2's truth.

The `[3000, 60000]` clamp is enforcement, not guidance. `detection.idleTimeoutMs` is user-configurable but the product promise depends on it being set sanely. The Store facade is the only correct place to enforce this (once, at read time, before any consumer sees the value).

Per-session parser state isolation is an implementation invariant, not a design choice — but its failure mode (cross-session contamination) is silent and hard to reproduce, so it is documented here to prevent it from being introduced as an "optimisation."

**CLI-agnostic by construction (post-2026-04-27).** None of rung 1, rung 2, or rung 3 depends on bytes specific to any one CLI's output. Rung 1 is a shell-emitted protocol; rung 2 is a timer; rung 3 detects the cursor-rewind + redraw mechanic that any spinner uses. This is the architectural property that makes detection scalable to "any CLI the user runs in Terminus" — Claude is one tenant, codex/aider/gemini-cli are others, plain shells and dev servers also work.

### Implications
| Target node | Constraint |
|-------------|-----------|
| `persistence-layer` | `settings.json` v1: `detection.idleTimeoutMs` (default `9000`, clamped `[3000, 60000]` at Store read), `detection.logByteSamples: boolean` (default `false`). **`detection.spinnerPatterns: string[]` retired 2026-04-27** — settings count drops by 1. |
| `shell-integration` _(added 2026-04-27)_ | New idea node owning the OSC 133 emission/injection contract. This node consumes the markers; that node defines how they get emitted. |
| `ipc-architecture` | Status-change envelope stays `{ sessionId, status, timestamp }` — `detectorVersion` deliberately excluded. Mirror-note already in `ipc-architecture.md`. |
| `build-toolchain` | `ansi-parser` npm dep added (~15KB, pure JS, no native surface). |
| `electron-shell-packaging` | `powerMonitor` (Electron main-process API) consumed. API surface dependency documented; no new packaging concern. |
| `pty-session-manager` | Exit event is the detector's hard-freeze trigger; byte stream + exit events are detector's sole inputs. |
| `e2e-testing` | Smoke check: verify status transition fires against scripted fake-shell fixture (now including OSC 133 marker scenarios). |

## Notes
**Statuses**
- 🟢 `active` — fresh output arriving; agent is working
- 🟡 `waiting` — no output for N seconds, process alive, characteristic prompt
  line detected → waiting for user input
- ⚪ `idle` — no output for a long time, no prompt marker → running but doing nothing
- 🔴 `error` — error pattern in output, or non-zero exit code
- ⬛ `stopped` — PTY terminated (natural or killed)

**Detection mechanisms** _(post-2026-04-27 re-scope; historical text below in Triage)_
- **Rung 1 — OSC 133 marker stream** — shell-emitted semantic prompt protocol; deterministic when active. See shell-integration node.
- **Rung 2 — Idle timeout** — if no meaningful output for > N seconds (default 9s, configurable, clamped) and process alive → waiting.
- **Rung 3 — Byte-delta redraw subtractor** — CLI-agnostic spinner suppression; mechanic-based, no allow-list.
- Exit-code monitoring (PTY exit event) — hard-freeze terminal status.
- (Historical: ANSI stream parsing of CLI-specific prompt/confirmation/error markers — superseded by rung 1 + rung 2 fallback.)

**Design rule** _(post-2026-04-27 re-scope)_
- **Three rungs of decreasing confidence**: OSC 133 (deterministic) → idle-timeout (universal heuristic) → byte-delta (CLI-agnostic redraw subtraction).
- Pure ANSI parsing of any CLI's specific output format is brittle by definition; OSC 133 is a shell-level protocol and timeout is mechanic-level — both stable across CLI versions.
- Detector version isolated in one module — swap without touching callers.

**Cold-start initial state** _(mirror-note from shell-integration explore, 2026-04-27)_
- Cold-start initial state = `active` (from shell-integration explore,
  2026-04-27). Applies to ALL sessions at spawn, regardless of OSC 133
  emission. Rationale: protect the `waiting` indicator's signal value.
  Do not change to `waiting` without revisiting this decision explicitly.
- This is a back-edge text update from a node that was raw-idea at the
  time, not a re-decide of status-detection. Status-detection's
  decided architecture (rungs 2+3 as correctness floor) is unchanged.

**Explicit requirement: structured logging**
- Status transitions, detection inputs, and timer events logged via winston (or
  similar) with file rotation. This is where debugging pain will concentrate —
  logs are not optional here.

**Open questions** _(resolved 2026-04-19, partially superseded 2026-04-27 — see re-scope notice)_
- ~~What's the waiting-prompt marker exactly?~~ → **superseded 2026-04-27.** Original answer was "alt-buffer active + cursor visible + bottom-line has non-whitespace = prompt-glyph-matched hint" — Claude-positioning artefact, retired. New answer: **OSC 133;B is the waiting marker** (when shell integration is active); when not active, idle-timeout fires unconditionally as the universal floor.
- ~~How to distinguish "agent thinking silently" (active) from "idle" — both lack output?~~ → **partially superseded.** Original observation that "thinking still produces spinner / cursor movement" is true for many CLIs but is no longer a CLI-specific assumption — rung 3 (byte-delta) detects the redraw mechanic regardless of which CLI emits the spinner. Pure silence for N seconds = waiting OR stuck; both warrant user attention; UI distinction is not required for MVP.
- ~~Error pattern regexes: maintained where?~~ → **superseded 2026-04-27.** Hybrid hard-coded defaults + extension shape was CLI-specific; both halves retired. `reason: 'error-pattern-matched'` value remains reserved in the log enum but no list ships at MVP. OSC 133;D;N≠0 covers the integrated-shell case deterministically.

---

**Process boundary — main, not renderer** _(inherited from ipc-architecture explore, 2026-04-19)_
Status Detection is a **main-process module**, not renderer UI code. Rationale:
- Main owns the raw PTY byte stream; in-process detection is zero-latency and
  needs no coalescing — detection reacts immediately to OSC 133 markers and
  byte-delta state
- Keeping the raw byte firehose off IPC; renderer receives only
  `{ sessionId, status, timestamp }` events on a `status-change` channel
- Isolates ANSI-parsing from the UI layer entirely (post-2026-04-27 re-scope:
  this is now CLI-agnostic parsing, not CLI-specific parsing)

This boundary is architectural — any future refactor proposing to move
detection to renderer needs to re-justify why IPC should carry the raw
stream. See `ipc-architecture.md` for the full fan-out model.

---

**Primary test strategy: byte-fixtures-in-code** _(inherited from build-toolchain explore, 2026-04-19)_
Detector tests feed captured ANSI sequences as `Uint8Array` literals in
`.ts` test files to the pure detector function. No subprocess needed —
detector is a pure function of bytes → state. This is the committed test
strategy for MVP.

**Upgrade path:** checked-in fake-shell binary (strategy (c) in
build-toolchain's Vitest-scope discussion) activates specifically if
inline byte-arrays stop covering edge cases — multi-sequence scenarios
that become unwieldy as literals, or Claude ANSI format evolution
requiring versioned fixtures. Not activated now.

---

**Exploration outcomes (2026-04-19 /architector:explore)**

_Leans below are decide-ready; not yet locked via /architector:decide._

**1. ANSI parsing depth = dedicated parser (`ansi-parser` / `node-ansiparser`, ~15KB)**
- Rung (b) — stateful ANSI parser fires events for CSI / OSC / DCS / printable text.
- Exactly four signals tracked per session (no more):
  - **Alt-buffer active** — `ESC[?1049h` / `ESC[?1049l` toggle.
  - **Cursor visibility** — `ESC[?25h` (visible) / `ESC[?25l` (hidden).
  - **Bottom-line content** — last printable row's text, for prompt-glyph inspection.
  - **Spinner-sequence subtractor** — known spinner byte patterns subtracted from "meaningful output" accounting.
- (a) xterm.js headless Terminal rejected: over-pays for screen reconstruction when idle-timeout is already primary. Named upgrade path if tool-use sub-states ever need screen inspection.
- (c) strip-then-match rejected: broken for alt-buffer (Gotcha already documented).
- (d) pure byte-cadence rejected: cannot distinguish waiting from idle — collapses core product value.

**2. Waiting-detection trigger = idle-timeout always produces the transition; ANSI hint accelerates**
- After N seconds of no meaningful output → check ANSI hints.
- If prompt-glyph hint present (alt-buffer active + cursor visible + bottom-line has non-whitespace) → emit `waiting` immediately (fast path, ~1s).
- If no hint → continue waiting for full timeout → emit `waiting` anyway.
- ANSI hint can accelerate but never prevent the waiting transition.
- **"Always reach waiting on timeout" is not too aggressive:**
  - Claude thinking silently still produces observable activity (spinner, cursor movement, token streaming).
  - Pure silence for N seconds = waiting OR stuck; both warrant user attention.
  - UI distinction between waiting and stuck is not required for MVP.
- **Timeout calibration:** `detection.idleTimeoutMs` default `9000` (8–10s range, not 3–5s — avoids false positives during inter-tool-call pauses). User-calibratable via `settings.json`.
- **Architectural property: graceful degradation guarantee.** If Claude Code changes output format and ANSI hints stop firing, detection continues via timeout alone — latency regresses, correctness does not. Format drift cannot produce a stale `active` status.

**3. Meaningful-output definition = combined subtractor (allow-list + byte-delta fallback)**
- **Layer 1 — explicit spinner-pattern allow-list (fast path).** Known spinner `Uint8Array` patterns matched against the byte stream; matches don't count as meaningful output; timer continues uninterrupted.
- **Layer 2 — byte-delta fallback.** `(cursor-back) + (same-column overwrite) + (cursor-back)` patterns producing no net screen change treated as redraw noise. Catches novel spinner formats not in the allow-list.
- **Allow-list location = hard-coded defaults + settings extension.** `spinnerPatterns.ts` carries defaults with a version comment (`// Last updated for claude-code vX.Y`). User extends via `settings.json.detection.spinnerPatterns: string[]` — **merged** with defaults, not replaced. If the key is absent, defaults used alone. Matches the established hybrid pattern (`models[]` in settings.json uses the same contract).
- **Hysteresis resolved implicitly by the subtractor.** Spinner bytes don't count as meaningful output → the idle timer walks straight through spinner pulses → `active → idle/waiting` fires once, cleanly, after N seconds of true silence. No separate debounce layer; no N-consecutive-ticks logic needed.

**4. Suspend/wake robustness = monotonic clock + Electron `powerMonitor`**
- **Timer source:** `process.hrtime.bigint()` — immune to NTP corrections and timezone shifts.
- **Suspend/resume hooks** via Electron's `powerMonitor`:
  - `powerMonitor.on('suspend', …)` — mark all active session timers as paused; record suspend timestamp.
  - `powerMonitor.on('resume', …)` — restart timers from current moment. Suspend duration is **not** carried over. Sessions appear as if no time passed during sleep.
- Rationale: devs use laptops — suspend/wake is a primary use pattern, not an edge case. Destroying status-signal trust after every lid-open is not an acceptable known limitation for this product.
- (a) `hrtime.bigint()` alone rejected: `hrtime` keeps counting during suspend on most OSes — correct for clock-skew, wrong for suspend.
- (d) "accept the bug and document" rejected: laptop use is primary, not incidental.
- Consumes Electron main-process `powerMonitor` API surface — mirror-noted in `electron-shell-packaging.md`.

**5. Detector versioning + classification logging**

_Versioning = instance-field detector class._

```ts
class StatusDetector { readonly version = 1 /* … */ }
```

Single source of truth; runtime-inspectable (debug UI, support bundle); no file proliferation from `statusDetectorV1.ts` / `statusDetectorV2.ts` path naming. `detectorVersion` stamped on every classification log entry.

_Classification log shape_ (jsonl via winston with file rotation — per project-context mandate):

```jsonc
{
  "t": "<ISO8601>",
  "sessionId": "...",
  "from": "active",
  "to": "waiting",
  "reason": "idle-timeout-9000ms",
  "hint": "prompt-glyph-matched",   // present only when fast path fired
  "detectorVersion": 1,
  "byteSample": null                 // null unless logByteSamples enabled
}
```

_`reason` values_ (string enum, machine-queryable for grep/jq over rotated logs):

`idle-timeout-9000ms | meaningful-output-arrived | exit-event | error-pattern-matched | hint-accelerated`

_Byte-sample capture — dev-flag gated._
- `settings.json.detection.logByteSamples: boolean` (default `false`).
- Doc string: _"Enables detailed log output; may include terminal content and should be disabled on shared machines."_
- Matches the opt-in pattern established by `overview.tier3NotificationsEnabled` (default `false`).
- `redactStream()` alternative rejected: noise filter false positives degrade the debug signal; users who need bytes will disable the redactor anyway — dev-flag-gated raw is the honest option.

_Explicit exclusion from the IPC contract (design decision)._
- `detectorVersion` travels in **winston logs only**, **NOT** in the status-change IPC envelope. Envelope stays `{ sessionId, status, timestamp }`.
- Rationale: version info is a debugging concern, not a consumer concern. Consumers (overview-bar, sidebar) have no use for it and it would grow the contract unnecessarily.
- **Do not add it to the envelope for "completeness"** — captured explicitly in `ipc-architecture.md` mirror-note to prevent future well-meaning expansion of the contract.

**6. Exit-freeze + platform-normalisation semantics**

_Exit event is a hard freeze._
- On PTY `exit` event for sessionId (from `pty-session-manager`): status → `stopped`, status-change event emitted **once**. No further status transitions for that sessionId regardless of subsequent byte stream arrivals. Deterministic.

_Post-exit byte handling — logger only._
- Stream processing halts for status emission on exit. Post-exit bytes continue to the logger tagged `"post-exit-bytes"` + byte count + sample (subject to `logByteSamples` flag). Status emitter does **not** receive them.
- Evidence preserved for debugging rare exit-races via log jsonl; status signal unaffected.

_Platform line-ending normalisation at ingest._
- `\r\n → \n` applied to the byte stream before the ANSI parser sees it. Single transformation point; all matchers (prompt glyphs, error patterns, bottom-line comparison) stay platform-agnostic. Cross-platform consistency paid at the lowest layer.
- (2) "handle in matchers" rejected: per-matcher `\r?` drift surface is avoidable noise.

**Implementation notes (not architectural — populated during build)**

- **Initial prompt-glyph allow-list = empty.** No fast path until real Claude Code output samples are captured. Detector works via timeout alone until the list is populated. Log near-misses ("would have fast-pathed if X matched") to learn patterns empirically.
- **Error-pattern detection.** `reason: 'error-pattern-matched'` value is reserved in the enum; specific pattern list deferred to observation. If populated, expected to follow the same hybrid shape (hard-coded defaults + `settings.json.detection.errorPatterns: string[]` extension) — not locked today.

**Cross-node propagation summary** _(mirror-noted in each target)_

| Target node | Change |
|---|---|
| `persistence-layer` | `settings.json` v1 gains 3 new fields: `detection.idleTimeoutMs` (default `9000`), `detection.spinnerPatterns: string[]` (merged with hard-coded defaults), `detection.logByteSamples: boolean` (default `false`). Total v1 fields: **8**. |
| `ipc-architecture` | Status-change envelope stays `{ sessionId, status, timestamp }` — `detectorVersion` **explicitly excluded** by design. Logs carry it; contract does not. |
| `build-toolchain` | `ansi-parser` (or `node-ansiparser`) npm dep added (~15KB, pure JS, no native surface). |
| `electron-shell-packaging` | Status-detection consumes `powerMonitor` (main-process Electron API). Documents the main-process API surface dependency; no new packaging concern. |
| `pty-session-manager` | Re-affirmed: exit event is the detector's hard-freeze trigger; byte stream and exit events are the detector's sole inputs. |
| `e2e-testing` | Smoke-level check added: verify a status transition fires against a scripted fake-shell fixture (aligns with build-toolchain's strategy (c) upgrade path). |

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Alternate screen buffer** — Claude Code's TUI almost certainly uses the ANSI alt-buffer (`ESC[?1049h`). Raw byte-grep sees cursor moves, clears, and redraws — not "lines of output."
  _Context: You need a proper ANSI state machine (e.g. `ansi-parser`, `node-ansiparser`, or reuse xterm.js's `Terminal` headless instance) to detect "there's a prompt glyph on screen right now." Alternatively: inspect xterm.js's buffer directly via the API, since it's already doing this work._

- **Debounce and hysteresis** — Without hysteresis, the spinner glyph stream flicks `active → idle → active` every few hundred ms.
  _Context: Standard fix: require N consecutive ticks of "no new meaningful output" before declaring idle. "Meaningful" = non-spinner ANSI sequences. Also: require the opposite N ticks before active→idle, or your UI will strobe._

- **Spinner vs real work** — Claude shows `⠁⠂⠄⠂⠁` while thinking. Technically that's "output is arriving," but from the user's perspective it's not real progress.
  _Context: This is where the value proposition actually lives. A naive detector marks thinking-sessions as active; a smart detector distinguishes "tokens streaming into terminal" (real content) from "spinner redraws" (waiting). You'll want a short whitelist of spinner patterns to subtract from active-signal detection._

- **Waiting-for-user-input markers** — What specifically signals "agent is asking a question"?
  _Context: Options include: ANSI prompt patterns (box characters, specific colours), cursor-visible + no-output-for-N-seconds, text matches ("Do you want to..." / "[y/n]"). The robust play is: **idle-timeout is primary** (already captured), ANSI hints are secondary confirmations that let you reduce the timeout. Do not put any single Claude-version-specific string on the critical path._

- **Monotonic time** — Idle timeout based on wall clock silently breaks on laptop suspend/wake.
  _Context: Use `performance.now()` or `process.hrtime.bigint()`. On wake, you don't want to discover all 12 sessions "went idle 8 hours ago." Consider a sleep/wake hook (Electron's `powerMonitor`) that pauses/resets timers._

- **Status versioning** — Claude Code output format evolves. How do we protect against version drift?
  _Context: Design rule already says "detector isolated in one module." Worth going further: version the detector (e.g. `statusDetectorV1.ts`), log which version produced a classification, and expose the version in debug UI so "why did my session show waiting forever" is debuggable without a repro._

- **Sub-states for tool use** — When Claude calls a tool (Bash, Edit, Read), there's a mini-state within `active`. Worth surfacing?
  _Context: Tool-use blocks have distinct ANSI markers. Surfacing "running Bash" vs "thinking" in the status bar could be a differentiator, or could be scope creep. Punt to v0.3+ but keep the detection layer extensible enough not to preclude it._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **OS notifications on waiting transition** — The whole product thesis is "surface waiting agents." The notification system (toast, sound, tray balloon) is not a status-detection concern per se, but is the natural consumer and should be designed at the same time. Worth flagging for its own decision point.

- **Post-exit output race** — A PTY can buffer output that arrives after the exit event. If the detector runs purely on output stream, it may classify a just-exited session as active for a moment. Rule: exit event wins and freezes the status.

### Gotchas
Common mistakes or misconceptions in this area:

- **Regex over ANSI is a trap** — Any solution where "detect waiting prompt" is a regex over raw bytes will break the first time Claude Code changes its prompt rendering. ANSI parsing is not regex-friendly.

- **Output rate ≠ progress** — High output rate (progress bars, spinners, log streams) can look more active than actual productive work (token streaming). Don't use raw bytes/sec as your sole signal.

- **Cross-platform newline differences** — On Windows PTY you'll see `\r\n`; on macOS/Linux just `\n`. If your line-based heuristics split on `\n`, you'll accumulate trailing `\r` and miss prompt matches.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. ANSI parser choice: reuse xterm.js headless `Terminal` buffer, or dedicated parser?
2. What are the spinner patterns to subtract from active-signal detection?
3. What's the notification mechanism for `waiting` transitions (and is it a separate node)?
4. How do we version the detector and log its classifications?
5. What's the minimum ANSI-hint allow-list for MVP (prompt, error, token stream)?

## Connections
_Mapped: 2026-04-18 via /architector:map_

**Depends on** (must be decided/ready before this can resolve):
- `pty-session-manager` — output stream and exit events are the raw input for detection
- `ipc-architecture` — status-change events are emitted across IPC to renderer consumers; backpressure choice affects timing signals
- `shell-integration` _(added 2026-04-27)_ — provides the OSC 133 protocol that powers rung 1. This node consumes the markers; that node owns emission, injection strategy, and shipped shell snippets. Status-detection is implementable without shell-integration being fully decided (rungs 2+3 cover all sessions even when rung 1 is silent), but the rung-1 details depend on shell-integration's `/decide` outcome.

**Blocks** (depends on this):
- `session-overview-bar` — status icons and attention-pulse visuals are driven by detection output
- `session-history-sidebar` — status icons in history rows reflect last-known detection state

**Shared concerns**:
- `terminal-rendering` — both parse PTY output; live parser instance cannot be shared (opposite sides of the IPC boundary — xterm.js in renderer, `ansi-parser` in main). Parser code may live in `shared/` workspace if extracted.
- `electron-shell-packaging` _(added 2026-04-19)_ — `powerMonitor` (Electron main-process API) consumed by status-detection for suspend/wake timer robustness. Shell provides the runtime; status-detection is a consumer. No packaging concern; documents the API surface dependency.

**Non-dependency (explicit invariant)**:
- `layout-engine` _(added 2026-04-19 from layout-engine explore)_ — **layout-engine MUST NOT read status or activity data from status-detection.** Eviction order in layout-engine (mode-downgrade truncation, drag-from-bar-to-occupied-pane swap) is purely positional (left-to-right `panes.slice(0, newSlotCount)`), never activity-aware. If a future change introduces activity-aware eviction (MRU-preserving downgrade, status-biased placement, anything that reads `lastActivityAt` / `status` / detector output to decide layout behaviour), that decision **requires revisiting both nodes jointly** — it is not a local layout-engine change.

  This is an architectural invariant, not a loose cross-reference. The purpose is to prevent the coupling from being introduced incrementally as a "small improvement" without architectural review. A monitoring tool should not second-guess deliberate user placement with "the app knows better" heuristics; once status becomes an input to layout decisions, the non-dependency is gone and cannot be easily restored.

  Enforcement: status-detection exports no API surface intended for layout-engine consumption. Any PR that introduces an import from `status-detection` into `layout-engine` (or any indirect dependency — via a shared hook, context provider, or activity-ranking utility that routes status into layout state) triggers review against this invariant. The canonical phrasing above is reproduced in `layout-engine.md` under Cross-node implications + Connections → Non-dependency.

**Coupled decisions**:
- `backpressure-strategy` (with `ipc-architecture`, `terminal-rendering`, `session-overview-bar`) — coalescing interval affects the earliest moment detection can react to output arrival (**resolved 2026-04-19 in ipc-architecture: zero coalescing for status-change events**)

## History
- 2026-04-18 /architector:new — captured with idle-timeout-primary / ANSI-secondary
  design rule; explicit logging requirement added per user
- 2026-04-19 /architector:explore (cross-node note from ipc-architecture) —
  captured process boundary: Status Detection lives in main, not renderer; only
  status-change events cross IPC. Maturity unchanged (raw-idea) — detector
  internals still need their own explore session
- 2026-04-19 /architector:explore (cross-node note from build-toolchain) —
  captured primary detector test strategy: byte-fixtures-in-code fed to the
  pure detector. Strategy (c) checked-in fake-shell binary documented as an
  upgrade path for when inline byte-arrays stop covering edge cases. Maturity
  unchanged (raw-idea) — detector internals still need their own explore session
- 2026-04-19 /architector:explore — resolved all 5 suggested-reading questions
  plus 3 hidden concerns (monotonic time / suspend-wake, post-exit race,
  platform line-endings) into decide-ready leans. (1) ANSI parser = dedicated
  `ansi-parser` (~15KB, rung b); tracks exactly 4 signals per session
  (alt-buffer toggle, cursor visibility, bottom-line content, spinner
  subtractor). xterm.js headless rejected as over-pay; strip-then-match
  rejected for alt-buffer breakage; pure byte-cadence rejected for
  inability to distinguish waiting/idle. (2) Waiting trigger = timeout
  always produces the transition; ANSI hint accelerates, never prevents.
  `detection.idleTimeoutMs` default 9000. Architectural property:
  graceful-degradation guarantee — format drift = latency regression,
  never correctness regression. (3) Meaningful-output subtractor = combined
  (explicit spinner allow-list + byte-delta fallback); hard-coded defaults
  merged with user extension via `settings.json.detection.spinnerPatterns`.
  Hysteresis resolved implicitly by the subtractor — no separate debounce
  layer. (4) Suspend/wake = `hrtime.bigint()` + Electron `powerMonitor`
  suspend/resume handlers (pause on suspend, reset from current moment on
  resume). Laptop use is primary, not incidental. (5) Detector versioning =
  instance-field class (`class StatusDetector { readonly version = 1 }`);
  classification log jsonl via winston with rotation; `reason` string-enum
  (idle-timeout-9000ms | meaningful-output-arrived | exit-event |
  error-pattern-matched | hint-accelerated); byte-sample capture gated by
  opt-in `detection.logByteSamples: boolean` (default false); **detectorVersion
  explicitly excluded from IPC status-change envelope — logs only.** (6)
  Exit-freeze = hard deterministic; post-exit bytes go to logger (tagged
  "post-exit-bytes"), not to status emitter. Platform line endings
  normalised at ingest (\r\n → \n); matchers stay platform-agnostic.
  Cross-node propagation: persistence-layer gains 3 settings.json v1 fields
  (detection.idleTimeoutMs, detection.spinnerPatterns, detection.logByteSamples
  — brings total to 8); ipc-architecture mirror-note on deliberate
  envelope-leanness; build-toolchain ansi-parser dep (pure JS, no native);
  electron-shell-packaging powerMonitor consumer note; e2e-testing
  status-transition smoke check; pty-session-manager reaffirmed as
  freeze-trigger source. New shared-concern connection
  status-detection ↔ electron-shell-packaging (powerMonitor API).
  backpressure-strategy coupled-decision effectively resolved
  (zero-coalesce confirmed). Initial prompt-glyph allow-list and
  error-pattern list intentionally left empty — populated by observation
  during build, not locked today. Maturity raw-idea → explored.
- 2026-04-22 /architector:decide — 6-lean bundle locked: dedicated ansi-parser (4 signals, per-session state isolation mandatory — shared state = cross-session contamination); idle-timeout = correctness path (ANSI hint = latency path only; detection.idleTimeoutMs default 9000, clamped [3000, 60000] at Store facade read time — values >60s defeat product promise, clamp is enforcement not guidance); combined spinner subtractor (allow-list + byte-delta fallback, merged settings extension, implicit hysteresis); hrtime.bigint() + powerMonitor suspend/resume (suspend duration not carried over); instance-field versioning + winston jsonl classification log (detectorVersion logs-only, explicitly excluded from IPC status-change envelope); exit event = hard freeze (post-exit bytes to logger only), \r\n→\n normalised at ingest. Maturity explored → decided.
- 2026-04-27 re-scope (project repositioning to generic agent/CLI session manager) — leans 1 and 3 superseded; bundle reorganised as three rungs of decreasing confidence. Rung 1 = OSC 133 markers via new `shell-integration` node (raw-idea, 2026-04-27); rung 2 = idle-timeout (unchanged); rung 3 = byte-delta redraw subtractor only (allow-list retired). Retired CLI-specific signals: prompt-glyph hint (alt-buffer + cursor + bottom-line — Claude-positioning artefact), spinner-pattern allow-list (Claude-CLI-specific Braille frames), error-pattern list (Claude-CLI error phrases). Retired settings field: `detection.spinnerPatterns: string[]` — settings.json count drops by 1; deferred-but-shape-locked field `detection.errorPatterns: string[]` is no longer planned. Leans 4–6 (suspend/wake, versioning + classification log, exit-freeze + line-ending normalisation) unchanged. New cross-node dependency: `shell-integration` for OSC 133 protocol consumption (this node parses; that node defines emission/injection). Architectural property strengthened: detection is now CLI-agnostic by construction — none of rung 1/2/3 depends on bytes specific to one CLI's output. Brief 04-status-detection.md updated; persistence-layer schema delta still pending /decide on shell-integration node. Maturity stays `decided` (re-scope is a refinement of the locked decision, not a re-litigation).
