# Idea: IPC Architecture
_Created: 2026-04-18_
_Slug: ipc-architecture_

## Description
The contract between Electron's main process (where node-pty runs) and the
renderer (where xterm.js and React live). Defines the message protocol,
channels, backpressure handling, security posture, error-handling discipline,
and the consumption surfaces for each error code. **Blocking** because this
contract is painful to change once callers accumulate — it shapes PTY Session
Manager, Status Detection, Terminal Rendering, Session Overview Bar, the
new-session-dialog focus hand-off, input-focus context, and the persistence
repository calls.

**Decided stack (2026-04-20):** per-consumer fan-out backpressure (16ms
terminal / 250–500ms overview / zero status); status detection co-located in
main; handwritten TS types in `shared/` (no Zod on IPC boundary); multiplexed
channels with `sessionId` in payload; `IpcError { code, message, cause?,
stackDigest? }` envelope (never raw Error); `APP_VERSION` handshake-only (no
per-message `v`); `sandbox: true` + `contextBridge` from day one;
AbortSignal-over-IPC cancellation pattern. Node owns the v1 error-code
catalogue (9 codes), the warn-don't-block invariant (2 carve-outs),
the consumption matrix, `mainErrorHandler.ts` three-mode gating + 5-step
shutdown, three-layer React error boundaries, and `logRendererError` separate
envelope.

## Decision
_Decided: 2026-04-20_

### What Was Decided

The IPC architecture locks as a single bundle spanning three interlocking surfaces — **(A) contract architecture**, **(B) consumer commands/events**, **(C) error-handling ownership** — plus one **named invariant** promoted from implementation discipline, and two **coupled-decision closures**. Re-opening any item forces a re-review of the set: A provides the envelope/channel shape B's commands slot into, A's handshake error is part of C's v1 catalogue, and C's consumption matrix is the contract consumers orient to.

#### (A) Contract architecture — 9 items

1. **Backpressure model — per-consumer fan-out.** Splitter in main; three coalescing windows on separate IPC streams:
   - Terminal Rendering ← **16ms** coalesce
   - Session Overview Bar ← **250–500ms** coalesce
   - Status Detection ← **zero** (status-change events uncoalesced; the dot is the core product promise, lying status is unacceptable, sluggish scroll is tolerable)

2. **Status Detection lives in main process.** Raw byte firehose never crosses IPC; renderer sees only small `{ sessionId, status, timestamp }` events. Architectural boundary, not an implementation detail. Mirror-noted in `status-detection.md`.

3. **Typed contract — handwritten TS types in `shared/` module; no Zod on the IPC boundary.** Main + renderer ship together from the same monorepo via `build-toolchain`'s `@shared/*` alias — IPC is not an external boundary. Zod remains reserved for genuine externals (persistence-layer startup reads already use it).

4. **Channel granularity — multiplexed.** One channel per stream (`pty-output`, `tile-update`, `status-change`, `focus-context-changed`, etc.) with `sessionId` in payload; renderer maintains an in-memory session dispatch map. O(1) listener registrations regardless of session count.

5. **Error envelope — `IpcError = { code: string, message: string, cause?: string, stackDigest?: string }`.** `code` = stable string-enum from the v1 catalogue; `message` = dev-facing text (not stable, translation-ready); `cause` = optional originating message; `stackDigest` = hashed stack for log grouping, **never** full stack. **Never throw raw `Error` across IPC** — loses stack, mangles prototype, produces cryptic "An object could not be cloned" errors.

6. **Contract version — single `APP_VERSION` handshake on channel connect.** No per-message `v` field. Real case = dev hot-reload desync (main reloads, renderer stale). Mismatch → reject with clear `APP_VERSION_MISMATCH` error. Prod ships main+renderer together so runtime mismatch is impossible by construction.

7. **Sandbox posture — `sandbox: true` + `contextBridge` from day one.** `contextIsolation: true` + `nodeIntegration: false` + sandbox-safe preload pattern (no `require('electron')`). Going `sandbox: false → true` is painful; reverse is easy. Start strict. Closes the three-way `security-posture` coupled decision consistently with `electron-shell-packaging`'s 2026-04-20 lock.

8. **Performance envelope — documented, not a risk.** Claude Code output is tens of KB/s/session (text + escapes), not MB/s; Electron IPC handles MB/s comfortably. Event frequency is the risk, not throughput — coalescer (A1) eliminates it: ~60 batches/sec/session terminal, 2–4/sec overview, 0 for status. At 10 active sessions: ~600 render batches/sec + ~40 overview updates/sec (well within capacity). Edge case — high-output sessions (`cat large-file`, verbose `npm install`): main-side per-session buffer with drop-on-overflow; renderer sees accurate state on next batch. No architectural change required.

9. **Cancellation pattern — AbortSignal-over-IPC.** Long-running RPCs (folder enumeration, startup reads) accept a cancel token; renderer passes, main polls or wires it to the underlying operation. Cheap to bake in early; painful to retrofit.

#### (B) Consumer commands/events (absorbed from downstream explores)

- **`interruptSession(sessionId)`** (from `pty-session-manager`) — request/response; main-side impl = `pty.write('\x03')`, **NOT** `process.kill(pid, 'SIGINT')` (POSIX signals don't map to ConPTY on Windows). **Mandatory inline code comment** in implementation to prevent future "correction" to POSIX form.

- **`focusSession({ sessionId }): void`** (from `new-session-dialog`) — request/response, renderer → main; powers the "Focus existing session" secondary button in the same-folder-duplicate warning banner. Error: `SESSION_NOT_FOUND` structured `IpcError` (never a thrown `Error`). Renderer behaviour on `SESSION_NOT_FOUND`: silent dialog dismiss + optional brief toast _"Session no longer available."_ No timeout in contract.

- **`'focus-context-changed'`** (from `input-focus-management`) — event, renderer → main; payload `{ context: 'terminal' | 'sidebar' | 'dialog' | 'global', sessionId?: string }`. `sessionId` is **absent** (not `null`, not `undefined`-keyed) for all non-terminal contexts — consumers MUST guard on `context === 'terminal'` before reading. Zero-coalescing (user-visible dispatch correctness, same rationale as status-change). Not an inverse pair — main never emits focus-change to renderer.

- **Status-change envelope shape (locked)** — `{ sessionId, status, timestamp }`. **No `detectorVersion` field.** Excluded by design — debugging concern, not consumer concern. Lives in winston classification logs only. Do not add for "completeness."

- **Status enum members** (reference list) — `active | waiting | idle | error | stopping | stopped`. All six valid as `status` values. `stopping` is ephemeral (never persisted in `sessions.json`); on app launch every session initialises as `stopped` and the first status-change event re-hydrates the live state.

- **No new surface from `session-history-sidebar`** — all sidebar operations (Restart / Remove + 5s undo / drag-to-reorder / search / Rebind / Reveal / Duplicate) reuse the existing contract. Confirmation that the surface as designed is sufficient.

#### (C) Error-handling ownership (consolidated from 5+ nodes on 2026-04-20)

**Architectural invariant — warn-don't-block.** The app never presents a blocking error for a condition it cannot uniquely resolve. Unresolvable or race conditions are silently discarded or surfaced as dismissible toasts. Blocking UI is reserved for state-threatening failures. Exactly **two carve-outs**: `STORAGE_CORRUPTED` → startup modal; `STORAGE_WRITE_FAILED` → persistent banner.

**Naming convention** — `SCREAMING_SNAKE_CASE` with domain prefixes (`PTY_` / `SESSION_` / `FOLDER_` / `STORAGE_` / `DIALOG_` / `APP_`). Codes are contract-stable (renames = breaking changes); `message` is free to tweak; additions via `shared/ipc-errors.ts` string-literal-union discriminant with TypeScript compile-time exhaustiveness check.

**v1 catalogue — 9 codes:**

| Code | Origin | Meaning |
|---|---|---|
| `PTY_NOT_FOUND` | pty-session-manager | Session ID doesn't exist at command time |
| `PTY_STOPPING` | pty-session-manager | Command blocked during ephemeral `stopping` state |
| `PTY_SPAWN_FAILED` | pty-session-manager | node-pty threw at spawn (permissions, missing command); `cause` carries underlying |
| `FOLDER_MISSING` | pty-session-manager + new-session-dialog | `fs.existsSync` failed at spawn or launch-scan |
| `SESSION_NOT_FOUND` | new-session-dialog | Focus target disappeared between banner render and button click |
| `STORAGE_CORRUPTED` | persistence-layer | Zod validation failed on sessions.json / settings.json → quarantine |
| `STORAGE_WRITE_FAILED` | persistence-layer | `write-file-atomic` rename failed (disk full, permissions) |
| `APP_VERSION_MISMATCH` | ipc-architecture handshake | Version drift main ↔ renderer (dev hot-reload edge case) |
| `APP_MALFORMED_PAYLOAD` | ipc-architecture defensive catch | Unknown payload shape — contract drift safety net |

**Folder-picker cancellation is NOT an error** — modelled as discriminated response: `{ cancelled: true } | { cancelled: false, path: string }`. Does not use `IpcError` envelope. Pattern applies to any future user-cancellable flow (import-dialog, settings-restore-picker).

**Consumption matrix** (canonical reference for consumer nodes):

| Code | Renderer surface | Details |
|---|---|---|
| `PTY_NOT_FOUND` | Toast (brief) | Stale UI; renderer refreshes session list on receipt |
| `PTY_STOPPING` | **Silent discard** | Disabled-action UI is the real feedback; race with click during ephemeral state |
| `PTY_SPAWN_FAILED` | Dialog field error OR inline terminal message | Lifecycle-dependent; `cause` surfaces underlying node-pty text |
| `FOLDER_MISSING` | Dialog field error OR tile/row chrome via `restoreError` | Surface depends on lifecycle moment |
| `SESSION_NOT_FOUND` | **Silent dismiss** + optional brief toast | Race case; dialog closes silently |
| `STORAGE_CORRUPTED` | **Startup modal** (carve-out #1) | Blocks `whenReady` completion; "recovered from backup" + Confirm-to-continue |
| `STORAGE_WRITE_FAILED` | **Persistent banner** (carve-out #2) | Persists until next successful write |
| `APP_VERSION_MISMATCH` | Dev-mode dialog; prod-mode relaunch | Shouldn't occur in shipped build |
| `APP_MALFORMED_PAYLOAD` | Dev console error; prod silent-log | Contract-drift safety net |

**Emergent surface patterns:** silent dismissal (races where user has a better signal) · field-level errors (dialog-scoped failures) · persistent/modal surfaces (state-threatening only) · toasts (transient/recoverable only).

**`mainErrorHandler.ts`** — single module registered once **before `whenReady`**. Catches `process.on('uncaughtException')` + `process.on('unhandledRejection')` with the same policy, three-mode gated via `isDev` (electron-vite env injection) + `isE2E` (`TERMINUS_E2E === '1'`):

| Mode | Behaviour |
|---|---|
| Production | Orderly shutdown sequence (below) + user-facing Relaunch/Quit dialog |
| Dev | Log + rethrow — stack surfaces in dev-tools console, not swallowed |
| E2E | Force log + rethrow — no dialog Playwright cannot dismiss; tests fail loudly |

**Prod 5-step orderly-shutdown sequence:**
1. `killAllSessions(3000)` — tree-kill path from pty-session-manager, 3s timeout (see named invariant below)
2. `Store.flush()` — persist pending durable writes via Store facade
3. Tray cleanup — destroy tray icon explicitly (tray lingers on Windows otherwise)
4. Dialog: _"Terminus hit an unexpected error. Relaunch?"_ with Relaunch / Quit
5. On Relaunch: `app.relaunch()` + `app.exit(1)`. On Quit: `app.exit(1)`. **Regardless** of step 1's completion status.

**Three-layer React error boundaries — day-one:**

| Layer | Scope | UI on catch |
|---|---|---|
| (α) App-root | Whole renderer tree — last resort | Full-screen reload button → `window.location.reload()` |
| (β) Per-pane | Each xterm.js pane | Inline placeholder with Restart and Remove; siblings + sidebar + overview continue |
| (γ) Per-modal | Each dialog | Inline close-and-retry only; underlying app preserved |

Rationale: broken xterm.js instance (bad ANSI state, OOM on huge scrollback) is a real early-integration failure mode, not speculative. Single boundary would turn pane bugs into whole-app reloads — unacceptable for a monitoring tool. Matches layout-engine's keep-mounted-via-`visibility:hidden` invariant (containment at DOM level AND React-tree level).

**`logRendererError`** — renderer → main request/response, **deliberately NOT `IpcError` envelope**:

```ts
// Request:
{ message: string, stack?: string, source: 'react-boundary' | 'unhandled-rejection' | 'window-error', timestamp: string }
// Response: void
```

Different direction (renderer → main error reporting, not main → renderer error response) = different semantics = different shape. Main logs via winston; no user-facing toast by default.

**Zod startup validation** — already covered by persistence-layer's in-process per-file recovery policy before `whenReady`. `STORAGE_CORRUPTED` is the IPC-transported form for *mid-run* corruption detection (rare); startup "recovered from backup" modal is surfaced by electron-shell-packaging's launch sequence consulting persistence-layer's recovery-result channel and blocking `whenReady` completion.

#### Named invariant — `killAllSessions(timeoutMs?)` MUST RESOLVE, NEVER REJECT, ON TIMEOUT

**Contract signature (v1 API lock):**
```ts
killAllSessions(timeoutMs?: number): Promise<void>
// Default: no timeout (normal user-initiated shutdown)
// mainErrorHandler passes 3000 (3s)
// MUST resolve (not reject) on timeout
```

**Why this is a named invariant, not just implementation discipline:**

The temptation to "fix" this to reject-on-timeout is predictable. A future contributor sees the timeout, assumes the conventional pattern ("timed-out promise should reject"), and inverts the contract. The consequence is severe: `mainErrorHandler`'s orderly-shutdown sequence must proceed to `app.exit(1)` **regardless** of PTY teardown outcome — a rejected promise would require callers to add `.catch()` logic at every shutdown call-site, fragile exactly under the stress conditions where shutdown is triggered (crash, OOM, corrupted state). One missing catch = shutdown hangs on a PTY cleanup failure and the user sees a zombie app.

"Best-effort kill, always resolve" is the correct contract for a shutdown primitive. The timeout means "we tried this long, the OS will sweep the rest on parent death" — not "we failed, raise an error."

**Enforcement:** the v1 signature is explicitly locked in this Decision (not just in Notes), mirror-noted to pty-session-manager, and the rationale is part of the named invariant so a future audit catches any drift. Consumer callers (`mainErrorHandler` is the only caller today) rely on this contract and do not wrap in `.catch()`.

#### Coupled-decision closures

- **`security-posture`** (three-way with `electron-shell-packaging` + `input-focus-management`) — **CLOSED**. `sandbox: true` + `contextIsolation: true` + `nodeIntegration: false` + `contextBridge` from day one is now the consistent three-way lock (electron-shell-packaging 2026-04-20 decide already absorbed this).

- **`backpressure-strategy`** (three-way with `terminal-rendering` + `session-overview-bar` + `status-detection`) — **CLOSED WITH THIS LOCK**. Per-consumer fan-out with 16ms / 250–500ms / zero coalescing windows is the agreed envelope. Consumer nodes now have their IPC-side latency contracts fixed.

### Alternatives Considered

| Option | Why not chosen |
|--------|---------------|
| Single global coalescer for all consumers | Forces one latency envelope across three consumers with wildly different tolerance. Either status dots lag (violates core product promise) or overview bar over-reports (wasted IPC). Fan-out is the only honest design. |
| Status Detection in renderer | Would force the raw byte firehose across IPC (pathological event frequency) and add renderer-side parsing latency. Main owns the raw stream anyway — co-locating is zero-cost architecturally and eliminates a whole failure class. |
| Zod schemas on the IPC boundary | Runtime overhead per message with zero safety payoff — both sides compile from the same monorepo, so contract "drift" would mean a broken build, not a production bug. Zod earns its weight at genuine externals (disk state) only. |
| Per-session channels (`pty-output:${id}`) | O(N) listeners grows with session count; Electron listener registration is not free at scale. Multiplexed dispatch map is a few lines of renderer code for constant-time cost. |
| Throw raw `Error` across IPC | Loses stack in transport; mangles prototype; produces cryptic "object could not be cloned" errors. `IpcError` envelope is the only sane contract. |
| Per-message `v` version field | Unnecessary overhead; the only real version-drift case is dev hot-reload, resolvable by a one-time handshake. Per-message `v` would add bytes to every payload for no prod benefit. |
| `sandbox: false` initially, tighten later | Going `sandbox: false → true` breaks preload patterns (`require('electron')` etc.). Reverse is free. Start strict. |
| tRPC via `electron-trpc` | Full RPC ergonomics but heavy for local IPC and introduces a dependency + abstraction layer across the whole contract. Handwritten TS + multiplexed channels + IpcError envelope is already ergonomic for this scale. |
| Code-gen from protobuf / flatbuffers | Overkill for local IPC; introduces a build step the project does not need. |
| `react-error-boundary` npm for error boundaries | ~5KB for hand-rolled class components that are ~20 LoC each. Named upgrade path if reset-keys / boundary hooks become required; not day-one. |
| `killAllSessions` without `timeoutMs` parameter (v1) + add later | Retrofitting a timeout parameter later forces every call-site to decide default behaviour at the call — and the one caller that needs timeout (`mainErrorHandler`) exists day-one. Bake the parameter into v1 with the documented-contract default. |
| `killAllSessions` rejects on timeout | Would require `.catch()` at every shutdown call-site. Fragile under exactly the stress conditions where shutdown is triggered. Best-effort-always-resolve is the correct contract for a shutdown primitive (see named invariant above). |
| `detectorVersion` in status-change envelope for completeness | Adds consumer-irrelevant field to a hot-path envelope, invites other "completeness" additions. Belongs in logs (where debugging happens), not the contract. |
| Folder-picker cancellation as an `IpcError` | User-cancel is valid intent, not a failure. Mixing intent-expression and error codes muddles the warn-don't-block surface rules. Discriminated response is the cleaner model and generalises to all future cancellable flows. |
| Single app-root React error boundary | Any pane-scoped bug becomes a whole-app reload. Unacceptable for a monitoring tool whose job is to keep multiple sessions visible. Three layers is the right granularity. |

### Rationale

The bundle is internally self-reinforcing, and the 2026-04-20 focused explore that added surface (C) made this node the natural home for error-handling discipline the audit flagged as dispersed:

- **A + B interlock through the envelope and channel shape.** Every command in B either passes through the multiplexed channel (A4) with sessionId, or uses the IpcError envelope (A5) for error responses. Changing either would cascade through every B item.
- **A + C interlock through the v1 catalogue.** `APP_VERSION_MISMATCH` is the named form of A6's handshake failure; `APP_MALFORMED_PAYLOAD` is the safety net for A3's handwritten-TS-not-Zod decision (compile-time safety + defensive runtime catch). The sandbox choice (A7) is the architectural layer that the three-layer React error boundaries (C) mirror at the React-tree level.
- **B + C interlock through consumption rules.** Every B command has a consumption-matrix entry: `interruptSession` → `PTY_STOPPING` silent-discard + `PTY_NOT_FOUND` toast; `focusSession` → `SESSION_NOT_FOUND` silent-dismiss. Consumers reference the matrix, not per-command rules.
- **The backpressure closure (three-way coupling resolved)** is the highest-impact item in this node, per the original triage. Fan-out at 16ms / 250–500ms / zero provides each consumer its measured latency envelope and removes "what coalescing" from downstream discussions permanently.
- **The named invariant elevates shutdown discipline** from a buried Notes line to an explicit contract clause. The "fix to reject on timeout" pattern is predictable enough, and the failure mode (hung shutdown on PTY cleanup failure) severe enough, that making it visible at decision-record level is load-bearing for long-term maintainability.

Error-code additions, consumption-matrix growth, and new commands all follow the protocol defined here. The catalogue is curated (not retrofitted from scattered files); the envelope discipline is codified (not repeated in prose across nodes).

### Implications

**Enables (`blocks` nodes can proceed from this side):**
- `pty-session-manager` — `interruptSession`, `PTY_*` error codes, `killAllSessions(timeoutMs?)` v1 signature with MUST-RESOLVE invariant, `stopping` ephemeral-only clarification all land
- `terminal-rendering` — 16ms coalescer contract fixed; `pty-output` multiplexed channel shape fixed
- `status-detection` — main-process location confirmed; zero-coalescing for status-change channel confirmed; `detectorVersion` exclusion codified
- `session-overview-bar` — 250–500ms coalescer contract fixed; `tile-update` multiplexed channel shape fixed; Tier 3 OS-notification handoff (shell owns emission, overview owns logic) already reflected
- `persistence-layer` — `STORAGE_CORRUPTED` + `STORAGE_WRITE_FAILED` carve-outs formally codified as the two exceptions to warn-don't-block
- `input-focus-management` — `focus-context-changed` event contract fixed (`sessionId` absent not null); warn-don't-block canonical instance (Ctrl+W toast) now references this node's invariant
- `new-session-dialog` — `focusSession` contract fixed; `SESSION_NOT_FOUND` silent-dismiss rule fixed; cancellation-is-not-an-error pattern ready for future picker commands

**Enforced across the codebase:**
- `shared/ipc-errors.ts` — string-literal-union discriminant in `shared/` folder (from `build-toolchain`'s locked scaffold)
- Contract-drift safety net — `APP_MALFORMED_PAYLOAD` on every handler default branch catches missed exhaustiveness at runtime
- `killAllSessions` callers do not wrap in `.catch()` (enforced by the named invariant)

**Constrains future additions:**
- New error code → add to `shared/ipc-errors.ts` + consumption-matrix entry + mirror-note to consumer nodes. Renames are breaking changes.
- New user-cancellable flow → discriminated response variant, not `IpcError`.
- New renderer → main event → requires decision on coalescing (default zero for correctness-path, 16ms+ for throughput-path with explicit justification).
- New commands must slot into multiplexed channel shape with `sessionId` in payload unless they carry no session context (global commands).

**Revisit triggers (none speculative):**
- Backpressure envelope → measured frame-drop or overview-tile flicker in real usage (trigger: profiler data, not speculative optimisation)
- `sandbox: true` loosening → concrete preload need that the sandbox-safe pattern cannot express (no such need today; triggered by feature, not hypothetical)
- Zod on IPC boundary → IPC becomes an external boundary (e.g. remote sessions), at which point persistence-layer's Zod pattern extends here
- `react-error-boundary` npm → reset-keys or boundary hooks become required (triggered by feature, not speculative)

## Priority
blocking

## Maturity
ready

## Notes
**Why this is its own node**
- User flagged explicitly: "IPC is not just implementation detail, it's a
  contract that's very painful to change later."

**Contract surface (preliminary)**
- PTY: spawn / kill / resize / write-input / output-event / exit-event
- Status: status-change-event (from main, derived by Status Detection)
- Session registry: list / create / rename / pin
- Layout: read / write layout state
- Settings: read / write config
- Dialogs: folder-picker bridge

**Electron security posture**
- `contextIsolation: true`
- `nodeIntegration: false`
- Preload script with `contextBridge` exposing a narrow, typed API
- No arbitrary module access from renderer — even though this is a local-only
  app, the discipline matters for future shape (remote sessions would need it)

**Backpressure concern**
- PTY output can arrive at tens of KB/s per session × multiple sessions.
  Streaming every byte to renderer as an IPC event is pathological. Options to
  evaluate:
  - Batch output events (flush every N ms)
  - Renderer-side request-pulls instead of main-side push
  - SharedArrayBuffer for high-throughput path
- Decide in /architector:decide once rendering performance is measured

**Open questions** _(all resolved — see Decision section above)_
- ~~Typed IPC — handwritten TS types, tRPC-style, or code-gen?~~ → handwritten TS in `shared/` via `@shared/*` alias; no Zod on IPC boundary (Zod reserved for persistence-layer startup reads only)
- ~~Event naming convention~~ → `SCREAMING_SNAKE_CASE` with domain prefixes (`PTY_`/`SESSION_`/`FOLDER_`/`STORAGE_`/`DIALOG_`/`APP_`); codes are contract (renames = breaking change); message field NOT stable (free-text, future i18n target)
- ~~Error propagation model — exceptions across IPC, Result types, or callbacks?~~ → `IpcError { code, message, cause?, stackDigest? }` envelope; NEVER throw raw `Error` across IPC; renderer→main error reporting uses separate `logRendererError` envelope (different direction, different shape)

---

**Exploration outcomes (2026-04-19 /architector:explore)**
These are the leans to carry into `/architector:decide`. Not yet locked.

**1. Backpressure — per-consumer fan-out (not a single global coalescer)**
Rationale: the status dot is the core product promise; lying status is
unacceptable. Sluggish scroll is tolerable. Different consumers therefore get
different coalescing windows.

Main-process fan-out model:
```
PTY raw byte stream
      │
      ▼
  [splitter]
      │
      ├──► coalescer 16ms ──► IPC ──► Terminal Rendering (renderer)
      │
      ├──► coalescer 250–500ms ──► IPC ──► Session Overview Bar (renderer)
      │
      └──► Status Detector (in-process, zero coalescing)
                │
                └──► IPC ──► status-change events
                             { sessionId, status, timestamp }
```

The splitter and all three consumers live in **main**. Renderer consumes three
lightweight streams and performs no PTY parsing.

**2. Status Detection lives in main process**
Main already owns the raw byte stream; in-process detection is zero-latency
and keeps the byte firehose out of IPC. Renderer receives only small
`status-change` events. This boundary is architectural, not an
implementation detail — mirror-noted in `status-detection.md`.

**3. Typed contract — handwritten TS in shared module; no Zod on IPC boundary**
Main and renderer compile from the same monorepo and always ship together,
so IPC is **not** an external boundary. Handwritten TS types imported by
both sides are the contract. Zod is reserved for genuine external
boundaries (disk state, external APIs).

One exception: **persistence startup reads** may see data from a previous
app version — Zod (or equivalent) validation warranted there. Mirror-noted
in `persistence-layer.md`.

**4. Channel granularity — multiplexed**
Single channel per stream (`pty-output`, `tile-update`, `status-change`)
with `sessionId` in payload. Renderer maintains an in-memory session
dispatch map. O(1) listener registrations regardless of session count.
Natural place to apply per-session renderer-side throttle later if needed.

**5. Error envelope**
```ts
type IpcError = {
  code: string         // string enum: PTY_NOT_FOUND, FOLDER_MISSING, etc.
  message: string      // dev-facing text
  cause?: string       // optional originating message
  stackDigest?: string // hashed stack for log grouping, never full stack
}
```
- Renderer surfaces `code` to UI strings (localisation-safe)
- Logs `message` + `stackDigest`
- **Never throw raw `Error` across IPC** — it loses the stack and mangles
  the prototype, producing cryptic "An object could not be cloned" or
  unwrapped strings

**6. Contract version — single `APP_VERSION` handshake**
Packaged app always ships main + renderer together, so runtime version
mismatch is impossible in production. The only real case is **dev
hot-reload desync** (main reloads, renderer stale, payload mismatch).
Mitigation: handshake-only check when renderer connects to main; reject
with clear error on mismatch. No per-message `v` field (unnecessary
overhead).

**7. Sandbox — `sandbox: true` + `contextBridge` from day one**
node-pty in main, xterm.js in renderer — the split is correct regardless.
`contextBridge` forces an explicit API contract between layers, which is
valuable architecture. Going `sandbox: false → true` later is painful; the
reverse is easy. Start strict. Resolves the `security-posture`
coupled-decision group in favour of the strict choice.

**Performance envelope (not a risk, document the math)**
- Typical session output (agent CLIs streaming tokens, dev-server logs, build watchers, plain shell): text + escape sequences, tens of KB/s per active
  session, not MB/s. Electron IPC handles MB/s comfortably
- Real risk is event frequency, not throughput. Per-byte IPC would
  saturate the event loop; the coalescer eliminates this:
  - Terminal Rendering: ≤60 batches/sec per session (16ms window)
  - Overview Bar: 2–4 updates/sec per session
  - Status Detection: zero IPC cost (runs in main)
- At 10 simultaneously active sessions: ~600 render batches/sec + ~40
  overview updates/sec. Well within Electron IPC capacity
- Edge case: sessions with unusually high output (`cat large-file`,
  verbose `npm install`). Mitigation: main-side buffer with max size per
  session; if PTY produces faster than the 16ms batch can flush, excess
  is dropped and renderer shows accurate state on next batch. No
  architectural change required

**Cancellation pattern (noted, not open)**
Long-running RPCs (folder enumeration, startup reads) accept an
`AbortSignal`-over-IPC. Renderer passes a cancel token; main polls it or
wires it to the underlying operation. Cheap to bake in early; painful to
retrofit.

---

**Mirror-notes from pty-session-manager 2026-04-19 explore**

_New commands, new error codes, and clarifications that land on the contract surface._

**New command: `interruptSession(sessionId)`**
- Purpose: send the literal Ctrl+C byte to the PTY stdin without requiring the user to focus the session's terminal first. Directly implements the core product promise — manage many sessions without constantly focusing each one.
- Main-side implementation: `pty.write('\x03')`. **NOT** `process.kill(pid, 'SIGINT')` — POSIX signals do not map to ConPTY on Windows. This distinction must be captured as an **inline code comment** in the implementation to prevent future "correction" to the POSIX form.
- Fits the existing multiplexed channel architecture — sessionId in payload, O(1) listener registration, same as every other PTY command.
- Exposed via right-click context menu on overview-bar tile and sidebar row.

**New error code: `PTY_STOPPING`**
- Fits the existing `IpcError` envelope (`{ code, message, cause?, stackDigest? }`).
- Returned by any PTY command (spawn/kill/restart/write/resize/interrupt) targeting a session whose runtime `status === 'stopping'`. Renderer surfaces this as disabled Kill/Restart/Interrupt buttons during the restart transition window; UI never sees a raw error unless a race condition fires a command during the ~hundreds-of-ms teardown window.
- Adds to the existing string-enum list (`PTY_NOT_FOUND`, `FOLDER_MISSING`, …).

**Clarification: `stopping` is ephemeral — never persisted**
- `status: 'stopping'` exists only as an **in-memory runtime state** and a **status-change IPC event**. It is never written to `sessions.json`.
- Persistence-layer schema (which adds `restartCount`, `lastRestartAt`, `restoreError` from this same pty-session-manager explore) has **no `stopping` field by design.**
- Captured explicitly to prevent future confusion about the missing schema entry — a new reader looking at sessions.json and noticing "why isn't there a stopping column?" has this note to consult, rather than silently adding one.
- IPC event envelope for `stopping` uses the same shape as every other status transition: `{ sessionId, status: 'stopping', timestamp }`, routed through the existing multiplexed status-change channel. No new channel; no new envelope shape.

---

**Mirror-notes from status-detection 2026-04-19 explore**

_Clarifies what the status-change channel does NOT carry._

**`detectorVersion` is explicitly excluded from the status-change IPC envelope — by design.**
- Envelope stays `{ sessionId, status, timestamp }`. No version field.
- Rationale: `detectorVersion` is a **debugging concern, not a consumer concern.** Consumers (overview-bar tiles, sidebar rows) have zero use for the detector's version; they render based on `status` alone. Adding it to the envelope would grow the contract surface unnecessarily and invite other "completeness" additions.
- Where it DOES travel: winston classification logs (jsonl with rotation). Every log entry stamps `detectorVersion`; support-bundle export captures these logs; debug UI can surface the running version by inspecting the detector instance directly.
- **Do not add `detectorVersion` to the envelope for "completeness."** This exclusion is a deliberate design decision from the status-detection explore, not an oversight. If a future consumer genuinely needs the version (e.g. a renderer-side detector-compatibility shim), revisit the decision with an explicit rationale — don't silently expand the envelope.

**Status enum members emitted across the IPC status-change channel** (reference list, sourced from status-detection + pty-session-manager):

`active | waiting | idle | error | stopping | stopped`

All six are valid `status` values in the envelope. `stopping` is ephemeral (never persisted, per the clarification above); the other five may match the last-known persisted state at startup BUT that match is coincidental — persistence stores `id/name/folderPath/model/...` only, not status. On app launch every session initialises as `stopped`; the first status-change event from main re-hydrates the live state.

**Backpressure for status-change events confirmed = zero coalescing.**
- Re-affirming the ipc-architecture explore lean: status-change events travel uncoalesced because the status dot is the core product promise. Lying status (dot says "active" when agent is waiting for input) is unacceptable; sluggish scroll is tolerable.
- Status-detection is the producer; it must not add its own coalescing layer. The detector emits immediately on every transition.

---

**Mirror-notes from input-focus-management 2026-04-19 explore**

_Adds one new renderer → main IPC event to the contract._

**`'focus-context-changed'`** — renderer pushes on every focus/blur transition so main's `before-input-event` dispatcher can read the current focus context synchronously on each keystroke (no per-keystroke roundtrip).

**Payload shape (locked):**
```ts
{
  context: 'terminal' | 'sidebar' | 'dialog' | 'global',
  sessionId?: string  // present ONLY when context === 'terminal'
}
```

**Implementer constraint:** `sessionId` is **absent** (not `null`, not `undefined`-but-keyed) for all non-terminal contexts. Consumers MUST guard on `context === 'terminal'` before reading `sessionId`. Do not assume presence.

**Backpressure = zero coalescing.** Same rationale as status-change: a stale focus context at dispatch time causes hotkeys to fire in the wrong surface — user-visible dispatch correctness path, not a throughput path.

**Shape in the IPC contract surface list:** event (renderer → main), not request/response. Main holds the latest value in a module-level variable; listeners are not needed on the renderer side.

Not in the envelope: no `focus-context-changed` event from main → renderer (focus is owned by the renderer; main only reads, never writes). Flag this if a future feature ever needs main to force focus (e.g. system-tray "Show session X" click) — would be a different command, not an inversion of this event.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

_Adds one new request/response command to the IPC contract._

**`focusSession({ sessionId }): void`** — renderer → main, request/response. Powers the "Focus existing session" secondary button in new-session-dialog's same-folder-duplicate warning banner (user clicks; dialog closes; target session's pane receives focus).

**Envelope shape (locked):**
```ts
// Request
{ sessionId: string }

// Response — success
void  // (or {} serialisable placeholder)

// Response — error (structured IpcError, NOT a thrown Error)
{
  code: 'SESSION_NOT_FOUND',
  message: 'Session no longer exists',
  cause?: string
}
```

**Error handling constraint (matches the locked IpcError envelope discipline):**
- Never a thrown raw `Error` across IPC — always a structured `{ code, message, cause? }` object. Consistent with all other IPC error responses locked in the main explore (PTY_NOT_FOUND, FOLDER_MISSING, PTY_STOPPING, etc.).
- **Renderer behaviour on `SESSION_NOT_FOUND`:** dismiss the dialog silently (the banner was about a session that no longer exists; focus is moot), and optionally surface a brief toast _"Session no longer available."_ Race cause: session was killed or aged out between the banner rendering and the button click (rare but real, especially if user left the dialog open while another tab cleaned up dead sessions).
- **No timeout baked into the IPC contract.** Main returns as soon as focus is applied (synchronous against the renderer's focus state); renderer's UI already models the dialog as dismissible while the request is in-flight.

**Backpressure:** single request/response per user action; no coalescing concern.

**Implementation location:** main-side handler calls renderer to request focus (via existing multiplexed channel or a dedicated `'focus-session'` push event — implementation detail, not contract). The renderer-side focus-context update (`'focus-context-changed'` event for `context: 'terminal'`, `sessionId: X`) naturally follows once focus lands, without a separate wire.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

**No new IPC commands or events from the sidebar explore.** All sidebar operations reuse the existing contract surface:

- **Click-to-restart** → existing `restartSession(sessionId)` IPC.
- **Remove session** → existing session-delete Store-facade write path (renderer → main via existing IPC). Sidebar adds an in-memory 5s undo toast wrapper on the renderer side; Undo re-calls the existing create path with the captured record. No main-side holding pattern, no retry-after-delete semantic at the contract level.
- **Drag-to-reorder within pinned region** → existing Store-facade update path (`updatePinOrder` or equivalent session-patch). No new command; `pinOrder: number` is already in the `sessions.json` v1 schema.
- **Search** → pure renderer-side filter over the in-memory sessions array. No IPC.
- **Rebind / Reveal in Explorer / Duplicate** → all handled by existing IPC surfaces (Rebind from pty-session-manager's explore; Reveal is main-side `shell.openPath` with existence check; Duplicate is renderer-side composition over new-session-dialog's existing flow).

Confirmation that the IPC surface as currently designed is sufficient for the full set of locked sidebar features. Nothing new lands on this node from session-history-sidebar's explore.

---

## Error-Handling Strategy (owned by this node)

_Added 2026-04-20 via focused /architector:explore on error-handling ownership (audit recommendation). This section consolidates error-handling discipline that had been dispersed across 5+ nodes. **This node is now the authoritative owner** of error codes, envelope shape, consumption rules, the warn-don't-block invariant, and orthogonal (non-IPC) error surfaces._

_Consumer nodes link to this section rather than duplicate surface rules._

### Architectural invariant: warn-don't-block

**The app never presents a blocking error for a condition it cannot uniquely resolve. Unresolvable or race conditions are silently discarded or surfaced as dismissible toasts. Blocking UI (modal, startup confirmation) is reserved exclusively for state-threatening failures where the app cannot safely proceed without acknowledgement.**

Explicit carve-outs (only two):
- `STORAGE_CORRUPTED` → startup modal. App cannot safely proceed without storage acknowledgement.
- `STORAGE_WRITE_FAILED` → persistent banner. Silent failure on persistence writes equals silent data loss.

All other codes default to warn-don't-block. Canonical instances of the invariant in action across explored nodes: Ctrl+W toast (input-focus-management), duplicate-folder banner (new-session-dialog), Remove-undo toast (session-history-sidebar), `PTY_STOPPING` silent discard (pty-session-manager), `SESSION_NOT_FOUND` silent dismiss (new-session-dialog).

### Error-code naming convention

- **Shape:** `SCREAMING_SNAKE_CASE`, domain-prefixed where possible (`PTY_*` / `SESSION_*` / `FOLDER_*` / `STORAGE_*` / `DIALOG_*` / `APP_*`). Domain prefix makes codes self-categorising and enables prefix-match patterns in renderer consumer logic.
- **Stability:** codes are part of the contract. Renames are breaking changes. `APP_VERSION_MISMATCH` handshake catches cross-version drift during dev hot-reload.
- **`message` field is NOT stable.** Free to tweak; localisation (if ever added) translates at render-time from `code` + optional interpolated `cause` detail.
- **Additions protocol:** new codes added to `shared/ipc-errors.ts` as a string-literal-union discriminant:
  ```ts
  type IpcErrorCode =
    | 'PTY_NOT_FOUND' | 'PTY_STOPPING' | 'PTY_SPAWN_FAILED'
    | 'FOLDER_MISSING'
    | 'SESSION_NOT_FOUND'
    | 'STORAGE_CORRUPTED' | 'STORAGE_WRITE_FAILED'
    | 'APP_VERSION_MISMATCH' | 'APP_MALFORMED_PAYLOAD';
  ```
  Zod not required at the IPC boundary (both sides ship from same monorepo per the existing lock); TypeScript compile-time exhaustiveness check catches missing cases in `switch` dispatch.

### v1 catalogue

| Code | Origin | Meaning |
|---|---|---|
| `PTY_NOT_FOUND` | pty-session-manager | Session ID doesn't exist at time of command |
| `PTY_STOPPING` | pty-session-manager | Command blocked during ephemeral `stopping` state |
| `PTY_SPAWN_FAILED` | pty-session-manager | node-pty threw at spawn time (permissions, missing command, etc.) — `cause` carries underlying message |
| `FOLDER_MISSING` | pty-session-manager + new-session-dialog | `fs.existsSync` failed at spawn time or launch-scan time |
| `SESSION_NOT_FOUND` | new-session-dialog | Focus target disappeared between banner render and "Focus existing session" click |
| `STORAGE_CORRUPTED` | persistence-layer | Zod validation failed on sessions.json / settings.json → quarantine triggered |
| `STORAGE_WRITE_FAILED` | persistence-layer | `write-file-atomic` rename failed (disk full, permissions) |
| `APP_VERSION_MISMATCH` | ipc-architecture (handshake) | Version drift between main and renderer (dev hot-reload edge case) |
| `APP_MALFORMED_PAYLOAD` | ipc-architecture | Unknown payload shape received — defensive catch for contract drift |

### Folder-picker cancellation — NOT an error

User-cancel on the native folder picker (`dialog.showOpenDialog` close) is **valid user intent, not a failure**. Modelled as a discriminated response variant on the picker IPC command: `{ cancelled: true } | { cancelled: false, path: string }`. Does NOT use the `IpcError` envelope. This pattern applies to any future user-cancellable flow (future settings-restore-picker, future import-dialog, etc.) — cancellation is a response shape, not an error.

### Consumption matrix — which surface handles which code

| Code | Renderer surface | Details |
|---|---|---|
| `PTY_NOT_FOUND` | Toast (brief) | Stale UI state; on receipt, renderer refreshes session list |
| `PTY_STOPPING` | **Silent discard** | Disabled-action UI is the real feedback; race with user click during ephemeral state |
| `PTY_SPAWN_FAILED` | Dialog field error (if from new-session-dialog) OR inline terminal message (if from session restart) | `cause` carries underlying node-pty error text |
| `FOLDER_MISSING` | Dialog field error (dialog-submit time) OR tile/row chrome (launch-scan time via `restoreError`) | Surface depends on lifecycle moment |
| `SESSION_NOT_FOUND` | **Silent dismiss** + optional brief toast | Race case (session aged out or killed during dialog); dialog closes silently |
| `STORAGE_CORRUPTED` | **Startup modal** (invariant carve-out #1) | "Terminus recovered from a backup. Some recent changes may have been lost." Confirm-to-continue. Blocks `whenReady` completion. |
| `STORAGE_WRITE_FAILED` | **Persistent banner** (invariant carve-out #2) | "Terminus cannot save changes — [reason from cause]. Fix disk space / permissions and retry." Banner persists until next successful write. |
| `APP_VERSION_MISMATCH` | Dev-mode dialog; prod-mode relaunch | Renderer connected to stale main (dev hot-reload); in prod this would mean mismatched packaging (shouldn't happen) |
| `APP_MALFORMED_PAYLOAD` | Dev-mode console error; prod-mode silent-log | Contract drift; shouldn't happen in shipped build |

**Emergent patterns worth naming explicitly:**
- **Silent dismissal** — for races where the user already has a better signal (`PTY_STOPPING`, `SESSION_NOT_FOUND`).
- **Field-level errors** — for dialog-scoped failures (`FOLDER_MISSING`, `PTY_SPAWN_FAILED` from dialog).
- **Persistent / modal surfaces** — for state-threatening failures (invariant carve-outs).
- **Toasts** — reserved for transient, recoverable background events (`PTY_NOT_FOUND` stale-refresh, Ctrl+W reminder, Remove-undo, duplicate-folder warning).

### Orthogonal (non-IPC) error surfaces

#### Main-process uncaught exceptions

`mainErrorHandler.ts` — single module registered once **before `whenReady`**. Handles both `process.on('uncaughtException')` and `process.on('unhandledRejection')` with the same policy, three-mode gated via existing `isDev` + `isE2E` flags:

| Mode | Behaviour |
|---|---|
| **Production** | Orderly shutdown (see sequence below) with user-facing Relaunch/Quit dialog |
| **Development** (`isDev`) | Log + rethrow — error surfaces in dev-tools console immediately; stack not swallowed |
| **E2E** (`isE2E`) | Force log + rethrow — no dialog that Playwright cannot dismiss; tests fail loudly |

**Production orderly-shutdown sequence:**
1. `killAllSessions(3000)` — existing tree-kill path from pty-session-manager; 3s timeout. If timeout exceeded, `mainErrorHandler` proceeds regardless (function resolves, does not reject).
2. `Store.flush()` — persist any pending durable writes via the Store facade.
3. Tray cleanup — destroy tray icon.
4. Dialog: _"Terminus hit an unexpected error. Relaunch?"_ with `Relaunch` / `Quit` buttons.
5. On Relaunch: `app.relaunch()` + `app.exit(1)`. On Quit: `app.exit(1)`.

**`killAllSessions()` contract requirement:** signature `killAllSessions(timeoutMs?: number): Promise<void>`. Default = no timeout (normal user-initiated shutdown). `mainErrorHandler` passes `3000`. **Must resolve (not reject) on timeout** — the orderly-shutdown sequence proceeds to `app.exit(1)` regardless of whether all PTYs confirmed death; remaining processes are OS-swept on parent death. Mirror-noted to pty-session-manager — the timeout parameter is NOT a retrofit; it must be in the v1 API signature.

#### Renderer React error boundaries — three-layer day-one

| Layer | Scope | UI on catch |
|---|---|---|
| **(α) App-root** | Whole renderer tree — outermost, last-resort | Full-screen: _"Something went wrong in the UI. Reload?"_ with a Reload button that calls `window.location.reload()` |
| **(β) Per-pane** | Each xterm.js-hosted pane | Inline placeholder: _"This pane encountered an error"_ with Restart and Remove actions; sibling panes, sidebar, and overview-bar continue working |
| **(γ) Per-modal** | Each dialog (new-session-dialog today; future settings/about) | Inline: _"Dialog failed to render — close and retry"_ with only a Close button; underlying app preserved |

**Rationale for three-layer day-one:** broken xterm.js instance (bad ANSI parser state, OOM on huge scrollback) is a real early-integration failure mode, not speculative. A single app-root boundary would turn any pane-scoped bug into a whole-app reload — unacceptable for a monitoring tool whose job is to keep multiple sessions visible. Matches the layout-engine's keep-mounted-via-`visibility:hidden` invariant (a broken pane stays contained at the DOM level AND the React-tree level).

#### Renderer unhandled promise rejections + `window.onerror`

Registered at app-root mount via `window.addEventListener('unhandledrejection', ...)` + `window.addEventListener('error', ...)`. Forwarded to main via a new dedicated IPC command:

```ts
// logRendererError — renderer → main, request/response
// Request:
{
  message: string,
  stack?: string,
  source: 'react-boundary' | 'unhandled-rejection' | 'window-error',
  timestamp: string  // ISO 8601
}
// Response: void
```

**Deliberately NOT the `IpcError` envelope.** `IpcError` is reserved for main → renderer error responses on requested operations; `logRendererError` is renderer → main error reporting — different direction, different semantics.

Main logs via winston (same classification log infrastructure as status-detection). No user-facing toast by default — unhandled rejections often don't correspond to user-visible behaviour; visible only in dev-tools + exported debug log. Sampling gated by the existing opt-in `detection.logByteSamples`-style flag pattern (if we ever want to de-noise in prod).

#### Zod startup validation failures — already covered

Persistence-layer's locked per-file recovery policy handles startup corruption **in-process before `whenReady` fires** — no IPC involved at startup. `STORAGE_CORRUPTED` is the IPC-transported form for *mid-run* corruption detection (rare but possible if a file is rotated or a disk issue intrudes during run). The "data recovered from snapshot" startup modal (see matrix above) is surfaced by electron-shell-packaging's launch sequence, which consults persistence-layer's recovery-result channel and blocks `whenReady` completion until the user acknowledges.

### Consumer-node responsibility

Consumer nodes reference this section rather than duplicate surface rules. Mirror-note pattern across all IPC-consuming nodes: _"Surface rules for error codes X, Y, Z: see ipc-architecture's consumption matrix."_

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Typed contract: schema-first vs handwritten TS** — How do you guarantee main and renderer agree on message shape?
  _Context: Options: (a) handwritten TS types in a shared module, imported by both sides — simplest, zero dependency, but drift possible. (b) Zod schemas with inferred types — runtime validation + static types, nice catch-all. (c) tRPC via `electron-trpc` — full RPC ergonomics, but heavy for local IPC. (d) code-gen from protobuf / flatbuffers — overkill. **Recommend: shared TS types + Zod schemas at IPC boundary.** Zod validates incoming messages so a contract mismatch fails loudly, not silently._

- **RPC vs stream channels** — `ipcMain.handle` (request/response) vs `ipcRenderer.on` (event streams).
  _Context: Both are needed. RPC for spawn/kill/rename/layout-save. Events for PTY output, status changes, exit. Mix deliberately: don't force a streaming API through promise-chain; don't force RPC through events. Document which calls are which in the contract surface list._

- **Channel granularity** — One channel per session (`pty-output:${sessionId}`) or multiplexed (`pty-output` with payload including ID)?
  _Context: Per-session channels: easy lifecycle (listener on/off per session), but O(N) listeners in renderer. Multiplexed: one listener dispatches to a client-side session map — slightly more code, constant O(1). Electron's listener registration is not free at high counts; multiplexed is the right default._

- **Backpressure mechanism** — This is the single highest-impact decision in this node.
  _Context: PTY output can be tens of KB/s per session × multiple sessions. Options, cheapest-to-most-complex:
  **(a) Coalesce with timer** — main process buffers output, flushes every 16ms (60 Hz) or 32ms (30 Hz). Simple, works for most cases.
  **(b) Token-bucket backpressure** — renderer acks consumed batches; main throttles when ack backlog grows.
  **(c) MessagePort via `postMessage`** — lower overhead than `ipcRenderer` events, bypasses some Electron serialisation cost.
  **(d) SharedArrayBuffer ring-buffer** — main writes bytes into shared memory, renderer reads; zero-copy. Requires specific COOP/COEP headers or file:// origin.
  **Recommend (a) for MVP + (c) if measured perf demands.** Don't pre-optimise to SharedArrayBuffer — the complexity is real._

- **Error propagation** — Errors thrown in main handler: how do they surface to renderer?
  _Context: `ipcMain.handle` auto-propagates errors across but **Error objects lose their stack trace in transport**. Pattern: wrap in `{ code, message, cause, stackDigest }` object. `code` is a string enum (PTY_NOT_FOUND, FOLDER_MISSING) so renderer can localise. Avoid throwing raw strings; avoid assuming Error.message reaches the user unchanged._

- **Contract versioning from v1** — If main is updated without matching renderer (hot reload in dev), or if we ever split update channels, contract mismatch is inevitable.
  _Context: Include a version field in every message envelope, or at least a handshake on channel establishment. Reject messages from mismatched-version peers with a clear error rather than crashing on unexpected payload shape. Low cost now; expensive retrofit later._

- **Security posture already decided, but one corollary** — `contextIsolation: true` + `nodeIntegration: false` + preload with `contextBridge` is right. Question: do we also set `sandbox: true`?
  _Context: `sandbox: true` further isolates the renderer — no Node.js APIs in preload, even. Breaks some preload patterns (can't import `ipcRenderer` directly in sandboxed preload — must use specific sandbox-compatible API). For a local-only app, sandbox is arguably overkill, but if you ever add web-content views or renderer-loaded URLs, it pays off. Decide explicitly._

- **IPC traffic logging** — For debugging.
  _Context: Dev-mode: log every IPC call with direction + channel + payload-size. Prod: off by default, toggleable via debug flag. Important: never log full output payloads (user data leakage, log bloat). Log shape + sizes only._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **IPC-based progress cancellation** — When user cancels a long-running RPC (e.g. folder-enumeration for recent paths), how does cancellation propagate back to main? Needs explicit cancel-token design or AbortSignal-over-IPC pattern. Not MVP-critical but easy to bake in early.

- **Preload surface as security boundary** — The contextBridge API is effectively the app's attack surface for a compromised renderer. Keep it narrow; do not expose anything that takes free-form paths or commands without server-side validation.

### Gotchas
Common mistakes or misconceptions in this area:

- **Non-clonable values in `ipcMain.handle` return** — Returning a function, class instance, or non-serialisable object throws with a cryptic "An object could not be cloned" error. Stick to plain data: strings, numbers, arrays, plain objects.

- **Sandboxed preload can't `require()`** — If you turn on `sandbox: true` after initial build, existing preload code that uses `const { ipcRenderer } = require('electron')` breaks. Use `process.contextIsolated` + the sandbox-safe pattern from Electron docs.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Typed contract mechanism (shared TS + Zod recommended)?
2. Channel granularity (multiplexed recommended)?
3. Backpressure strategy for MVP (timer-coalesce recommended), and what measurement would trigger upgrade to SharedArrayBuffer?
4. Error envelope shape?
5. Contract version field: yes/no, and at what level (per-message, per-handshake)?
6. `sandbox: true` or stop at contextIsolation?

## Connections
_Mapped: 2026-04-18 via /architector:map_

**Depends on** (must be decided/ready before this can resolve):
- `electron-shell-packaging` — security posture (`contextIsolation`, `sandbox`, preload shape) decided there constrains channel design here

**Blocks** (depends on this):
- `pty-session-manager` — every PTY command and event crosses IPC
- `terminal-rendering` — output stream is the heaviest payload
- `status-detection` — status-change events are emitted across IPC
- `session-overview-bar` — tile-update stream crosses IPC
- `persistence-layer` — repository calls cross main↔renderer
- `input-focus-management` _(added 2026-04-19 via input-focus-management explore)_ — new renderer → main event `'focus-context-changed'` carries `{ context, sessionId? }` (sessionId absent when context !== 'terminal'); main holds latest value for synchronous read by `before-input-event` dispatcher. Zero-coalesce (user-visible dispatch correctness).
- `new-session-dialog` _(added 2026-04-19 via new-session-dialog explore)_ — new renderer → main request/response command `focusSession({ sessionId }): void` for "Focus existing session" secondary button in the same-folder-duplicate warning. Error envelope: `IpcError { code: 'SESSION_NOT_FOUND', message, cause? }` — structured, never thrown Error (matches the locked error-envelope discipline). Renderer handles SESSION_NOT_FOUND by silent dialog dismissal + optional brief toast; no timeout in contract.

**Coupled decisions**:
- `backpressure-strategy` (with `terminal-rendering`, `session-overview-bar`, `status-detection`) — the highest-impact decision in this node; consumers define the acceptable latency envelope
- `security-posture` (with `electron-shell-packaging`, `input-focus-management`) — `sandbox: true` and preload-API shape are three-way-coupled

## History
- 2026-04-26 /architector:decide — promoted `decided` → `ready`. All sub-decisions resolved (Surface A contract architecture + Surface B consumer commands/events + Surface C error-handling ownership), no unresolved open questions (stale "Open questions" subsection from /new+/triage marked as resolved with cross-references to Decision section). All implications propagated to connected nodes (8 shared-concern edges to peer nodes carrying error-handling ownership). Status promotion only — no substance change. Triggered by /architector:finalize gate-check requiring all blocking nodes at `ready`.
- 2026-04-18 /architector:new — elevated to standalone node per user; marked
  blocking; backpressure design captured as known concern
- 2026-04-19 /architector:explore — resolved all 6 triage questions into leans
  (per-consumer fan-out; status-detector in main; handwritten TS + Zod only at
  persistence startup; multiplexed channels with sessionId payload; IpcError
  envelope with stackDigest; APP_VERSION handshake, no per-message v;
  sandbox:true + contextBridge from day one); architectural shift — Status
  Detection moved to main process; mirror-notes added to status-detection.md
  and persistence-layer.md; maturity raw-idea → explored; security-posture
  coupled-decision effectively resolved (strict), backpressure-strategy
  effectively resolved (per-consumer); both still need formal /architector:decide
- 2026-04-20 /architector:explore (focused: error-handling ownership, per /architector:audit
  recommendation) — consolidated error-handling discipline that had been dispersed across
  5+ nodes (input-focus-management, new-session-dialog, persistence-layer,
  pty-session-manager, session-history-sidebar). THIS NODE NOW OWNS: (1) v1 error-code
  catalogue (9 codes: PTY_NOT_FOUND / PTY_STOPPING / PTY_SPAWN_FAILED / FOLDER_MISSING /
  SESSION_NOT_FOUND / STORAGE_CORRUPTED / STORAGE_WRITE_FAILED / APP_VERSION_MISMATCH /
  APP_MALFORMED_PAYLOAD) — SCREAMING_SNAKE_CASE + domain prefixes, stable contract,
  additions via shared/ipc-errors.ts string-literal-union; (2) warn-don't-block
  architectural invariant with exactly two carve-outs (STORAGE_CORRUPTED startup modal,
  STORAGE_WRITE_FAILED persistent banner); (3) consumption matrix mapping each code to
  renderer surface (toast / silent-discard / silent-dismiss / field-error / modal /
  banner); (4) folder-picker cancellation = { cancelled: true } discriminated response,
  NOT an IpcError; (5) mainErrorHandler.ts registered before whenReady, three-mode gated
  — prod=orderly shutdown (killAllSessions(3000) → Store.flush → tray destroy → Relaunch/Quit
  dialog), dev=log+rethrow, E2E=force log+rethrow (no dialog for Playwright); (6)
  killAllSessions(timeoutMs?) v1 API signature lock — timeout parameter day-one, must
  RESOLVE (not reject) on timeout so app.exit(1) proceeds regardless; (7) three-layer
  React error boundaries day-one (app-root full-screen reload, per-pane inline placeholder
  with Restart/Remove, per-modal inline close-and-retry); (8) logRendererError IPC command
  with separate shape { message, stack?, source, timestamp } — NOT IpcError envelope
  (different direction: renderer → main error reporting, not main → renderer error
  response); (9) Zod startup validation explicitly acknowledged as already covered by
  persistence-layer in-process before whenReady. Cross-node propagation mirror-noted in
  8 targets: persistence-layer (carve-out origins), pty-session-manager (killAllSessions
  timeout contract + new PTY_SPAWN_FAILED code), new-session-dialog (field-error discipline
  + cancellation-is-not-an-error clarification), electron-shell-packaging (mainErrorHandler
  registration before whenReady + startup modal + shutdown tray destroy), input-focus-management
  (warn-don't-block canonical instance, ownership transferred), build-toolchain (no new deps;
  isDev + isE2E gates already locked), e2e-testing (isE2E force-crash as explicit consumer),
  session-history-sidebar (undo-toast cited as canonical warn-don't-block instance). Maturity
  stays explored (focused extension, not re-exploration). Awaits formal /architector:decide
  to lock this strategy alongside the rest of the node's leans.
- 2026-04-20 /architector:decide — bundled lock across three interlocking surfaces + one named invariant + two coupled-decision closures. Surface A (contract architecture, 9 items): per-consumer fan-out backpressure (16ms terminal / 250–500ms overview / zero status-change); status detection co-located in main; handwritten TS in `shared/` (no Zod on IPC boundary, reserved for persistence externals); multiplexed channels with `sessionId` payload; `IpcError { code, message, cause?, stackDigest? }` envelope (never raw Error); single `APP_VERSION` handshake (no per-message `v`); `sandbox: true` + `contextBridge` from day one; documented perf envelope (event frequency is the risk, not throughput; ~600 render batches + 40 overview updates/sec at 10 sessions); AbortSignal-over-IPC cancellation. Surface B (consumer commands/events absorbed from 5 downstream explores): `interruptSession` via `pty.write('\x03')` NOT POSIX signal (mandatory inline comment); `focusSession` with `SESSION_NOT_FOUND` silent-dismiss; `'focus-context-changed'` renderer→main event with sessionId-absent-not-null discipline; status-change envelope `{ sessionId, status, timestamp }` with `detectorVersion` explicitly EXCLUDED; status enum `active|waiting|idle|error|stopping|stopped` with `stopping` ephemeral-only; no new surface from session-history-sidebar. Surface C (error-handling ownership, audit-driven consolidation): warn-don't-block invariant with 2 carve-outs (STORAGE_CORRUPTED modal + STORAGE_WRITE_FAILED banner); 9-code v1 catalogue with SCREAMING_SNAKE_CASE + domain prefixes; consumption matrix (toast/silent-discard/silent-dismiss/field-error/modal/banner); folder-picker cancellation as discriminated response NOT error; mainErrorHandler.ts three-mode gated (prod/dev/E2E) with 5-step prod orderly shutdown; three-layer React error boundaries day-one (app-root/per-pane/per-modal); logRendererError separate envelope. Named invariant PROMOTED from implementation discipline to decision-record clause: `killAllSessions(timeoutMs?): Promise<void>` MUST RESOLVE (never reject) on timeout — rationale: mainErrorHandler's orderly-shutdown must proceed to app.exit(1) regardless of PTY teardown outcome; rejected-promise contract would require .catch() at every shutdown call-site, fragile under the stress conditions where shutdown is triggered; "best-effort kill, always resolve" is the correct contract for a shutdown primitive; the "fix to reject on timeout" temptation is predictable and the consequence (hung shutdown) severe, hence decision-record elevation. Coupled decisions CLOSED: (1) security-posture (three-way with electron-shell-packaging + input-focus-management) — sandbox: true + contextIsolation + contextBridge locked consistently by electron-shell-packaging 2026-04-20 decide; (2) backpressure-strategy (three-way with terminal-rendering + session-overview-bar + status-detection) — per-consumer fan-out with 16ms/250–500ms/zero windows is the agreed envelope. Maturity explored → decided.
