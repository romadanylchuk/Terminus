# Idea: Shell Integration
_Created: 2026-04-27_
_Slug: shell-integration_

## Description
Cross-platform, deterministic, CLI-agnostic mechanism for inferring session state
from terminal output. Where status-detection's idle-timeout path is the
correctness floor (universal, slow, heuristic), shell integration is the
correctness *ceiling* — when the user's shell is integrated, Terminus learns
exactly when commands start, end, and what their exit code was, with zero
parsing heuristics and zero CLI-specific assumptions.

The mechanism is the **OSC 133 semantic prompt protocol** (FinalTerm origin;
adopted by VS Code, iTerm2, Warp, Wezterm, Kitty, Ghostty). Modern shells
either emit it natively or via a one-line integration snippet in the user's
shell rc file.

This node exists because Terminus is positioned as a generic agent/CLI
session manager — Claude is one tenant of many. CLI-specific parsing
(spinner allow-lists, prompt-glyph heuristics) cannot scale to "any CLI the
user runs," so a shell-emitted, agent-agnostic state signal is needed.

## Priority
core

## Maturity
decided

## Decision
_Decided: 2026-04-27_

### What Was Decided
Five-decision bundle locked as one (D1–D5). All sub-decisions explored
together, propagated together, decided together.

1. **Stage placement = `core`, own stage post Status Detection.** Lands
   as Stage 05 (or 04.5 depending on order). Stage 04 ships unchanged
   with rungs 2+3 (idle-timeout + byte-delta) as the correctness floor;
   rung-1 lands as additive surface in a follow-on stage. **No
   re-litigation of Stage 04 decisions.** Generic-PTY positioning makes
   shell integration MVP-relevant for any shell emitting OSC 133, not
   Claude-specific.

2. **Injection strategy at MVP = (c) per-spawn env-injection +
   (a) opt-in instructions fallback.** Strategy (c) is primary: at
   `spawn()` time, env-pass `PROMPT_COMMAND` (bash) / `precmd` (zsh) /
   equivalent without modifying the user's rc. Strategy (a) is the
   fallback surface: when the shell can't be hooked via env, the New
   Session Dialog presents copy-paste snippet instructions. **(b)
   consent-driven rc-file modification deferred** as named upgrade path —
   activate only on concrete user-friction reports. **(d) startup-args
   deferred** — sub-shell loss + redundant with (c). Bundled snippets
   under `resources/shell-integration/` always match the runtime, which
   sidesteps snippet-version-mismatch entirely.

3. **Protocol scope at MVP = OSC 133 + OSC 7.** OSC 133 carries the
   command start/end/exit-code markers — rung-1 core signal. OSC 7
   carries CWD per command — already emitted by default in modern
   bash/zsh/fish on most distros, near-zero snippet cost; gives
   `session-history-sidebar` a "recent dirs per session" surface
   essentially free. **OSC 633 deferred** as named upgrade path —
   activate if `session-history-sidebar` concretely requests per-command
   cmdline capture. **OSC 1337 not adopted** — iTerm2-flavoured, no
   MVP consumer. Single OSC parser handles 133 + 7 (and future 633) —
   one extension point, not a new mechanism.

4. **Settings-field discipline = zero new `settings.json` fields at
   MVP.** Both originally proposed fields dropped under
   no-speculative-settings:
   - `shellIntegration.enabled` dropped — rung-1 is strict additive;
     OSC 133 silence triggers fallback automatically. No legitimate user
     reason to disable. Debug toggle = `--debug-no-osc133` CLI flag on
     concrete bug report, not a persistent preference.
   - `shellIntegration.autoInjectMode` dropped — at MVP only `"env"`
     exists ((b) rcfile deferred); `"off"` = user pastes snippet
     manually which they can do regardless of this flag. Re-introduce
     only if env-injection conflicts are reported.
   - **Net: `settings.json` v1 field count stays at 13.** Zero growth
     from this node.

5. **Cold-start default state = `active`** (deliberate product
   decision; **must be preserved, not "fixed" later**). The 50–500ms
   window between PTY ready and first OSC 133;A or first idle-timeout
   tick defaults to `active`, reflecting that the shell IS sourcing rc
   during cold-start. Protects the `waiting` indicator's signal value
   (pulsing-border + Tier-1/2/3 escalation is the highest-signal UI
   affordance in `session-overview-bar` — flicker on every spawn would
   teach users to ignore it). Applies to ALL sessions at spawn
   regardless of OSC 133 emission, so this is a status-detection
   initialisation rule mirror-noted to that node, not a
   shell-integration-only concern.

### Alternatives Considered
| Option | Why not chosen |
|--------|----------------|
| **D1: fold rung-1 into Stage 04 (Status Detection)** | Re-opens decided status-detection arch; Stage 04 ships with rungs 2+3 as correctness floor and doesn't need rung-1 to be functional. Bundling adds risk to a stage that's already locked. |
| **D1: re-classify as `extension` (post-MVP)** | Generic-PTY positioning makes shell integration MVP-relevant for any shell, not just agent CLIs. Demoting it to extension would leave the deterministic top rung unbuilt at v1.0. |
| **D2: (a) opt-in instructions only** | Discoverability problem; users who don't read the dialog never get rung-1. (c) gives discoverability for free. |
| **D2: (b) consent-driven rc-file modification at MVP** | Rc files are versioned source for dotfile managers (chezmoi, GNU stow, dotbot); silent modification breaks their state. Re-consent burden on every snippet update. Deferred as named upgrade path on concrete friction reports. |
| **D2: (d) shell startup args (`--rcfile`, `-c "source ...; exec zsh"`)** | Sub-shell re-source loses integration. Redundant with (c) for the cases where it works. |
| **D3: OSC 133 only** | Leaves OSC 7 free CWD signal on the table; OSC 7 is default-emitted by bash/zsh/fish anyway, so consuming it is near-zero snippet cost. |
| **D3: OSC 133 + 633 (VS Code superset)** | VS Code contract coupling adds snippet maintenance cost without a concrete consumer need at MVP. Deferred — activate if session-history-sidebar concretely requests per-command cmdline capture. |
| **D3: OSC 133 + 7 + 1337 (iTerm2-flavoured)** | iTerm2-flavoured taxonomy with no MVP consumer; shipping handlers for sequences nothing in Terminus reads is dead code. |
| **D4: ship `shellIntegration.enabled` field (default `true`)** | Speculative toggle — rung-1 is strict additive and silent on OSC 133 absence, so there's no legitimate user reason to disable. Debug toggle is a CLI flag, not a persistent preference. |
| **D4: ship `shellIntegration.autoInjectMode` field** | Speculative toggle — at MVP only `"env"` exists; `"off"` is equivalent to "don't paste the snippet" which the user can already choose. |
| **D5: cold-start default = `waiting`** | Conservative but creates a brief flicker on every new session. Repeated flicker degrades user trust in the `waiting` indicator — the highest-signal UI affordance in Terminus. Worst outcome for a monitoring tool. |
| **D5: cold-start default = `idle`** | Semantic collision with "session has been quiet a long time" — the existing `idle` status. Cold-start is the opposite of quiet. |

### Rationale
The bundle resolves a single architectural question — *how does Terminus
get a deterministic, CLI-agnostic state signal without coupling to any
one CLI's output format?* — across five interlocking surfaces
(positioning, mechanism, protocol, configuration, defaults). Decisions
were explored together because they are not independent:

- **D1 + D2** are jointly the "what does MVP ship?" decision. Owning a
  stage (D1) without picking an injection strategy (D2) would be
  hand-waving; picking (c) env-injection (D2) without a stage to ship
  it in (D1) is a runtime in search of a release.
- **D2 + D3** are jointly the snippet contract. Per-spawn env-injection
  (c) ships bundled snippets; the snippets emit OSC 133 + 7 (D3). Both
  decisions land in `resources/shell-integration/` as one product.
- **D4** is the consequence of D2 picking (c) — when the only injection
  mode is env, `autoInjectMode` becomes a single-value enum and dies
  under the no-speculative-settings rule. `enabled` dies separately
  because rung-1 is strict additive.
- **D5** is the only decision that crosses node boundaries — cold-start
  default applies to ALL sessions regardless of OSC 133 emission, so
  it's mirror-noted to status-detection. The reason it was decided here
  is that the cold-start question only became visible *because* shell
  integration introduced a deterministic signal — without rung-1, the
  question "what's the state before the first event?" doesn't have a
  meaningful answer beyond `idle-timeout-fires-eventually`.

**Graceful-degradation property preserved.** Rung-1 (this node) is
deterministic when present, silent when absent. Status-detection's
correctness contract (rung 2 idle-timeout = the floor; rung 3
byte-delta = additive) is unchanged. Shell integration is a latency
optimisation, not a correctness mechanism — same architectural property
that locked status-detection.

**CLI-agnostic by construction.** OSC 133 is a shell protocol, not a
CLI protocol. Whatever runs inside an integrated shell — Claude, codex,
aider, plain `npm run dev`, a build watcher — gets the same start/end/
exit-code markers from the shell wrapping it. This is the property that
justifies the project re-positioning to "generic agent/CLI session
manager."

**Zero settings-surface growth.** D4 enforces that this entire feature
adds zero user-configurable knobs to `settings.json` v1. The feature is
either silently working (OSC 133 markers received) or silently absent
(rungs 2+3 take over). Both are correct end states, neither needs
configuration.

### Implications
| Target node | Constraint |
|-------------|-----------|
| `status-detection` | Rung-1 contract: receive OSC 133 markers from main-process parser; flip status deterministically (`OSC 133;C` → `active`, `OSC 133;D;0` → `stopped`, `OSC 133;D;N≠0` → `error`, `OSC 133;B` after C → `waiting`). Cold-start default = `active` mirror-note already landed (lines 134–135 of status-detection.md). Spinner allow-list and prompt-glyph hint subsystems already retired in 2026-04-27 re-scope. No further contract change. |
| `pty-session-manager` | `spawn()` env-passthrough is the (c) injection surface. Full `process.env` passthrough was already locked in pty-session-manager's 14-part bundle (2026-04-20); shell-integration consumes that surface without a contract change. |
| `persistence-layer` | **Zero `settings.json` v1 deltas (D4 outcome).** Field count stays at 13. The two previously-proposed fields (`shellIntegration.enabled`, `shellIntegration.autoInjectMode`) are explicitly NOT added. Re-affirmed unchanged. |
| `new-session-dialog` | Discoverability surface for (a) opt-in instructions fallback: "copy your shell integration snippet for `~/.zshrc`." Light additive UI surface, materialised only when env-injection can't be hooked for the user's shell. Not a contract change. |
| `electron-shell-packaging` | Bundle `resources/shell-integration/` (4 scripts: `terminus.bash`, `terminus.zsh`, `terminus.fish`, `terminus.ps1`). Confirmed compatible with packaging strategy (asar-unpacked acceptable; for (c) env-injection, scripts can stay packed inside ASAR — read at spawn, written to env). |
| `terminal-rendering` | **Parser-precedence invariant.** OSC 133 + OSC 7 must reach status-detection's main-process parser before any renderer-side strip pass. xterm.js consumes OSC 0/2/4/8 itself; OSC 133 + 7 must pass through unconsumed. Already declared in terminal-rendering.md. |
| `session-history-sidebar` | Receives "recent dirs per session" surface from OSC 7 capture (D3). No coupling deeper than that at MVP; per-command cmdline (OSC 633) is named upgrade path activatable on concrete demand. |
| `ipc-architecture` | `detection.shellIntegrationActive: boolean` — log-only at MVP, NOT exposed in IPC `status-change` envelope. Re-evaluate if a debug overlay surface is added later. Envelope shape `{ sessionId, status, timestamp }` unchanged. |

### Decisions deliberately deferred (named upgrade paths)
- **Strategy (b) consent-driven rc-file modification** — activate only
  on concrete user-friction reports against env-injection.
- **OSC 633 (VS Code superset)** — activate if `session-history-sidebar`
  concretely requests per-command cmdline capture.
- **`shellIntegration.enabled` settings field** — re-introduce only on
  a concrete bug report that requires a persistent disable (debug needs
  go through `--debug-no-osc133` CLI flag instead).
- **`shellIntegration.autoInjectMode` settings field** — re-introduce
  only if env-injection conflicts are reported and a runtime mode
  switch becomes necessary.
- **`detection.shellIntegrationActive` IPC exposure** — surface in IPC
  envelope only when a renderer-side debug overlay is added.

### Runtime contract notes (not decide-blocking)
Carried forward from `## Open questions`; these are operational
contracts, not architectural decisions:

- **Exit-code authority on disagreement.** PTY exit event remains
  authoritative if it ever disagrees with `OSC 133;D;N` (e.g. shell
  intercepted with `trap`). PTY exit is the freeze trigger from
  pty-session-manager; OSC 133 is a latency hint that converges to the
  same value on well-behaved shells.
- **Per-CLI quirks.** Interactive TUIs (vim, less, htop, fzf) emit
  `OSC 133;C` at start and `OSC 133;D` only on exit. Sessions stay
  `active` for the program's lifetime — matches user expectation.
- **Nested-shell scope limit.** `sudo bash` / `docker exec -it` /
  `ssh remote` spawn shells whose rc is NOT the user's rc. Rung-1 goes
  silent inside the nested shell; rungs 2+3 cover the gap. Acceptable
  MVP limitation.
- **OSC injection from untrusted output.** `cat malicious.txt`
  containing OSC 133;D;0 could flip Terminus to `stopped` on a
  still-running process. Bounded: PTY exit event remains the freeze
  authority, so the spoof affects status-display-during-life only, not
  record-after-death. Same trust model as VS Code/iTerm2.
- **`OSC 133;D` exit-code field tolerance.** N is optional and
  shell-rendered (bash sends literal `?`, zsh sends integer, fish sends
  `$status`, some emitters omit). Parser must tolerate missing/
  non-numeric N and default to 0 per spec.
- **`BEL` vs `ST` terminator.** OSC sequences may end with `\x07`
  (legacy) or `ESC \` (modern); `ansi-parser` accepts both.

## Notes

### The protocol — OSC 133

```
OSC 133 ; A ST           prompt start
OSC 133 ; B ST           prompt end / input start  → state: waiting
OSC 133 ; C ST           command output start      → state: active
OSC 133 ; D [; N] ST     command end (exit code N) → state: stopped (clean if N=0, error if N≠0)
```

`OSC` = `ESC ]`. `ST` = `ESC \` (or `BEL` `\x07` for permissive parsers).

The semantic zones partition every shell line into three regions: prompt,
input, output. Terminus only needs to recognise the boundaries — the bytes
themselves are opaque.

### What this gives status-detection

A new top rung above idle-timeout:

| Rung | Signal | Confidence | Coverage |
|------|--------|-----------|----------|
| 1 | OSC 133 markers | Deterministic | Any shell with integration enabled |
| 2 | Idle timeout (existing) | Heuristic | Universal correctness floor |
| 3 | Byte-delta redraw subtractor (existing, simplified) | Heuristic | CLI-agnostic spinner suppression |

When OSC 133 is active, status transitions are exact. `OSC 133;C` → flip to
`active` immediately. `OSC 133;D;0` → `stopped` (natural). `OSC 133;D;N≠0` →
`error`. `OSC 133;B` (after C) → `waiting`. The idle-timeout / byte-delta
rungs continue to run as fallback when OSC 133 is silent (third-party CLIs,
non-integrated shells, raw `node-pty` direct-spawn cases).

### Shell snippet shipping

Terminus ships small integration scripts for the four major shells. Each is
a one-line source in the user's rc file plus the script content in
`resources/shell-integration/`:

| Shell | rc file | Script |
|-------|---------|--------|
| bash | `~/.bashrc` | `terminus.bash` |
| zsh | `~/.zshrc` | `terminus.zsh` |
| fish | `~/.config/fish/conf.d/` | `terminus.fish` |
| pwsh | `$PROFILE` | `terminus.ps1` |

Reference implementations to crib from: VS Code's
`microsoft/vscode/src/vs/workbench/contrib/terminal/browser/media/` directory
ships open-source OSC 133 emitters for all four; Wezterm's docs are the
clearest spec.

### Injection strategy — three options

**(a) Opt-in only** — user copies the source line into their rc themselves.
Lowest surprise, highest friction. Discoverability problem.

**(b) Auto-inject on first launch with consent** — first run prompts the
user: "Terminus can install shell integration to detect command state more
accurately. Modify your `~/.zshrc`?" → Yes/No/Show diff. One-shot consent;
subsequent updates require re-consent. Modifies user's rc file.

**(c) Per-spawn injection via env** — for each spawned session, set
`PROMPT_COMMAND` (bash) / `precmd` (zsh) / equivalent via env vars at spawn
time. No rc-file modification. Caveat: only works for shells that respect
those env hooks; doesn't survive the user starting a sub-shell that
re-sources rc.

**(d) Per-spawn injection via shell startup args** — pass `--rcfile`
(bash) / `-c "source <terminus-snippet>; exec zsh"` (zsh) at spawn. Same
no-rc-modification property; works for the spawned shell only. Sub-shells
see no integration.

Recommended starting point: **(c) per-spawn env injection where possible,
fall back to (a) opt-in instructions in the New Session Dialog when the
shell can't be hooked via env.** No rc-file modification at MVP; revisit
auto-inject (b) only on concrete user-friction reports.

### Windows / ConPTY notes

- **PowerShell 7+ on ConPTY supports OSC 133 fully** when integration is
  active. This is the primary Windows path.
- **`cmd.exe` does not support OSC 133.** `cmd` users fall through to
  rungs 2+3 (idle-timeout + byte-delta). Acceptable — `cmd` is uncommon in
  the agent-CLI dev audience and shrinking.
- **Git Bash / WSL bash** behave like normal bash; integration works.
- ConPTY does NOT expose foreground-process-group state (no
  Windows equivalent of unix `tcgetpgrp`). This rules out a competing
  design rung that would have used kernel-level state instead of OSC 133.
  Cross-platform answer must be in-band, not OS-API.

### What the byte parser actually needs to do

Detection is a tiny state machine layered on top of `ansi-parser` from
status-detection. The OSC handler fires on `OSC 133 ; X` sequences; X is one
of A, B, C, D (with optional `; N` for D). Per-session state holds:

- last-seen marker
- active command's exit-code (when D fires)
- timestamp of marker

Implementation cost: ~30 LoC on top of the existing ANSI parser. No new
runtime dep — `ansi-parser` already handles OSC.

### Detection-only mode vs full integration

OSC 133 is a contract, not a requirement. If the user has integration
enabled, Terminus uses it. If not, status-detection's other rungs continue
to work. The presence of OSC 133 markers on a session is itself observable
state (`detection.shellIntegrationActive: boolean` in the runtime record,
ephemeral) — useful for diagnostics ("why is your status detection wrong?
your shell doesn't emit OSC 133").

### What this does NOT cover

- **Foreground sub-state** ("agent is in tool-use" vs "agent is in token
  streaming") — this is a Claude/agent-internal concern, not a shell-level
  one. Out of scope for shell-integration; if needed later, becomes a
  separate `agent-state-detection` node, opt-in per CLI, never on the
  product-promise critical path.
- **Multi-command pipelines** — `cmd1 | cmd2` fires one D marker for the
  pipeline, not per command. Acceptable; pipeline = one logical command
  from the user's mental model.
- **Background jobs** (`&`) — the prompt returns immediately; status will
  flip to `waiting`. The background process keeps running but Terminus
  cannot tell. Acceptable known limitation.

### Compatibility with already-locked architecture

| Already locked | Compatibility |
|----------------|---------------|
| status-detection in main process | OSC 133 parsing also in main; same boundary |
| `ansi-parser` ~15KB dep | Reused; no new dep |
| Status enum `active \| waiting \| idle \| error \| stopped` | OSC 133 maps cleanly |
| IPC `status-change` envelope `{ sessionId, status, timestamp }` | Unchanged |
| Idle-timeout = correctness path | Stays — fallback when OSC 133 absent |
| `\r\n → \n` ingest normalisation | Applied before OSC parsing too |
| Exit-event hard freeze | Unchanged; OSC 133;D may fire just before exit, which is fine |
| Per-session parser isolation | Extended — OSC 133 state is also per-session |

### Settings.json fields (proposed)

If this node lands as part of a stage update:

- `shellIntegration.enabled: boolean` (default `true`) — master switch for
  OSC 133 consumption. Off = ignore the markers entirely; rungs 2+3 only.
- `shellIntegration.autoInjectMode: "off" | "env" | "rcfile"` (default
  `"env"`) — controls injection strategy from above. `"rcfile"` requires
  consent flow per (b); not MVP.

Two new fields. If included, brings settings.json v1 from 13 → 15 (or
whatever the current count is after Q2 Path B drops `models[]`).

> **RESOLVED 2026-04-27 explore (Q4):** both proposed fields dropped
> under no-speculative-settings discipline. See "Decide-ready leans"
> below. settings.json v1 stays at 13 fields — zero growth from this
> node.

### Decide-ready leans (5/5 resolved, 2026-04-27 explore)

All five decide-blocking questions from `### Suggested Reading` are
resolved into leans. Awaits formal `/architector:decide` to lock.

**Q1 — Stage placement & priority.** Stays `core`; gets its own stage
(Stage 05 or 04.5 depending on order) post Status Detection. Stage 04
ships unchanged with rungs 2+3 (idle-timeout + byte-delta) as the
correctness floor; rung-1 lands as additive surface in a follow-on
stage. **No re-litigation of Stage 04 decisions.** Rationale: Terminus
is a generic PTY orchestrator — shell integration benefits any shell
emitting OSC 133, not just Claude. Belongs in MVP, but as additive
stage, not woven into already-decided detection architecture.

**Q2 — Injection strategy at MVP.** **(c) per-spawn env-injection**
(primary) **+ (a) opt-in instructions in New Session Dialog**
(fallback when shell can't be hooked via env). **(b) consent-driven
rc-file modification deferred** as named upgrade path — activate only
on concrete user-friction reports. Rationale: rc files are versioned
source for dotfile managers (chezmoi, GNU stow); silent modification
breaks their state. (c) sidesteps snippet-version-mismatch entirely
since bundled snippets always match runtime.

**Q3 — Protocol scope at MVP.** **OSC 133 + OSC 7** (CWD reporting).
- OSC 133: command start/end/exit-code markers — rung-1 core signal.
- OSC 7: CWD per command — already emitted by default in modern
  bash/zsh/fish on most distros, near-zero snippet cost. Gives
  `session-history-sidebar` a "recent dirs per session" surface
  essentially free.
- **OSC 633 deferred** (named upgrade path). VS Code superset carrying
  cmdline + CWD inline; rejected at MVP because contract coupling adds
  snippet maintenance cost without a concrete consumer need. Activate
  if `session-history-sidebar` concretely requests per-command cmdline
  capture.
- **OSC 1337 not adopted.** iTerm2-flavoured; no MVP consumer.
- Single OSC parser handles 133 + 7 (and future 633) — one extension
  point, not a new mechanism.

**Q4 — Settings-field discipline.** **Zero new `settings.json` fields
at MVP.** Both proposed fields dropped under the
no-speculative-settings rule:
- `shellIntegration.enabled` dropped — rung-1 is strict additive; OSC
  133 silence triggers fallback automatically. No legitimate user
  reason to disable. Debug toggle = `--debug-no-osc133` CLI flag on
  concrete bug report, not a persistent preference.
- `shellIntegration.autoInjectMode` dropped — at MVP only `"env"`
  exists ((b) rcfile deferred); `"off"` = user pastes snippet manually
  which they can do regardless of this flag. Re-introduce only if
  env-injection conflicts are reported.
- Net: `settings.json` v1 field count stays at 13. Rung-1 is always-on,
  silent when OSC 133 absent, additive when present. Zero
  configuration surface at MVP.

**Q5 — Cold-start default state.** **Default = `active`** (deliberate
product decision; **must be preserved, not "fixed" later**).

> **Rationale on record:** the `waiting` indicator (pulsing border +
> Tier-1/2/3 escalation locked in `session-overview-bar`) is the
> highest-signal UI affordance in Terminus. Flickering `waiting` on
> every spawn for the 50–500ms cold-start window would degrade user
> trust in that signal — teaching users to ignore it, which is the
> worst outcome for a monitoring tool. `active` reflects reality (the
> shell IS sourcing rc during cold-start). OSC 133;A (rung-1) or
> idle-timeout (rung-2) both produce a clean transition to `waiting`
> when the prompt actually prints. `idle` rejected — collides with
> "session has been quiet a long time" semantic.

**Cross-node:** cold-start default is a status-detection
initialisation rule, not a shell-integration-only concern (applies to
ALL sessions at spawn regardless of OSC 133 emission). Mirror-noted to
`status-detection` 2026-04-27 as back-edge text update — **not** a
re-decide.

**Cross-node propagation summary** _(no new edges; map of 2026-04-27
remains accurate)_

| Target node | Change |
|---|---|
| `status-detection` | Mirror-note added 2026-04-27 explore: cold-start initial state = `active`. Back-edge text update only; maturity stays `decided`. |
| `pty-session-manager` | Re-affirmed: `spawn()` env-passthrough is the (c) injection surface. No contract change. |
| `persistence-layer` | Zero `settings.json` v1 deltas (Q4 outcome). Re-affirmed unchanged. |
| `new-session-dialog` | Future surface for (a) opt-in instructions ("copy your shell integration snippet"). Light additive UI surface, not a contract change. |
| `electron-shell-packaging` | Will need to bundle `resources/shell-integration/` (4 scripts) once snippets land in implementation. Confirmed compatible with packaging strategy (asar-unpacked acceptable). |
| `terminal-rendering` | Re-affirmed: must not strip OSC sequences before main-process parser consumes them. |
| `session-history-sidebar` | Receives "recent dirs per session" surface from OSC 7 capture (Q3). No coupling deeper than that at MVP; per-command cmdline (OSC 633) is named upgrade path. |

## Open questions

- **Auto-inject scope at MVP.** Strategy (c) env-injection is
  recommended; confirm during `/explore` whether (a) opt-in instructions in
  the New Session Dialog ("Click here to copy your shell integration
  snippet") is sufficient as MVP, deferring (c) to first observed friction.
- **Default for `shellIntegration.enabled`.** True (consume markers when
  emitted) is recommended. False would defeat the rung-1 advantage.
- **`OSC 133;D;N` exit-code authority.** Two sources of exit-code now:
  shell's OSC 133 marker AND PTY exit event. They should agree; if they
  ever disagree (e.g., shell intercepted with `trap`), PTY exit event
  remains authoritative since it's the freeze trigger from
  pty-session-manager.
- **`detection.shellIntegrationActive` field exposure.** Renderer-visible
  in the IPC envelope, or main-process-only diagnostic? Lean: log-only at
  MVP, expose in IPC if a debug overlay is added later.
- **Scripts shipping mechanism.** Bundled under `resources/`? Asar-unpacked
  or readable from packed asar? electron-shell-packaging consultation
  needed if rcfile injection (b) is ever activated.
- **Per-CLI quirks.** Some interactive TUIs (vim, less) may emit OSC 133;C
  but never D until they exit. Acceptable — they're "active" the whole
  time, which matches user expectation.

## Triage
_Seeded: 2026-04-27 via /architector:triage (single-node deep triage)_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Auto-inject ergonomics vs rc-file-modification ethics** — Editing the
  user's shell rc is a meaningful surface for a desktop app. Per-spawn env
  injection avoids that entirely.
  _Context: Dotfile managers (chezmoi, GNU stow, dotbot) treat rc files as
  versioned source; silent modification breaks their state. Strategy (c)
  env-injection costs nothing in user-trust and survives rc rewrites; (b)
  consent-driven rc modification trades discoverability for ongoing
  burden (re-consent on snippet update, reconciliation if user edits rc)._

- **Whether to ship snippets at all, or just document what users paste** —
  Shipping = friction lower; not shipping = simpler product surface.
  _Context: Shipping wins on discoverability and version control (we know
  what version of the snippet is in play). Not shipping means we document
  the OSC 133 contract and let users pull from upstream emitters (VS
  Code's, Wezterm's). Hybrid: ship for env-injection path, document for
  opt-in path._

- **OSC 133 vs OSC 633 vs OSC 1337 — protocol scope** — VS Code emits
  OSC 633 (a 133 superset that carries command-line and CWD inline as
  `;E=cmd;P=cwd`); iTerm2 emits OSC 1337 + 133. Consuming 633 unlocks
  cmdline/CWD capture for `session-history-sidebar` without parsing.
  _Context: 133-only is the cleanest scope; 133+633 is the richest with
  negligible parser cost (same OSC handler, different prefix); all-three
  is maximalist and adds two more emitter taxonomies. Choosing scope
  shapes what shipped snippets emit and what renderer-history can show._

- **`OSC 7` (CWD reporting) as an orthogonal signal** — emitted by most
  modern shells alongside 133;A. Cheap to consume; gives
  `session-history-sidebar` a "recent dirs per session" surface without
  reaching for 633.
  _Context: OSC 7 is the older, simpler convention (`OSC 7 ;
  file://hostname/path ST`). Already supported by bash/zsh/fish out-of-box
  on most distros. Could ship as a separate detector or fold under
  shell-integration's umbrella._

- **xterm.js OSC consumption boundary** — xterm.js parses OSC for window
  title (0/2), color queries (4), hyperlinks (8). Confirm OSC 133 isn't
  silently consumed before main-process detection sees it.
  _Context: Already aligned with status-detection's "main-process parser
  before IPC" architecture, but this is the first node depending on a
  custom OSC making it through. Worth making the contract explicit:
  parser runs on raw PTY bytes, not on the post-renderer stream._

- **tmux/screen passthrough** — users running tmux *inside* a Terminus
  session is common. tmux 3.3+ requires `set -g allow-passthrough on` to
  forward unknown OSC; older tmux strips entirely.
  _Context: Detecting "tmux is swallowing my OSC 133" is itself a parsing
  problem — tmux's own OSC sequences are observable. Acceptable MVP:
  document the requirement; rung-2 idle-timeout handles fallback. Better
  v0.2: surface a one-time warning when a session looks tmux-shaped and
  has zero rung-1 markers._

- **Cold-start gap** — first shell launch: 50–500ms between PTY ready and
  first OSC 133;A. What's the session's status during that gap?
  _Context: Default-to-`waiting` is conservative but creates a brief
  flicker on every new session. Default-to-`active` is optimistic since
  the shell is parsing rc. Either is defensible; pick once and document
  so the first-session-impression UX isn't a surprise._

- **Snippet lifecycle and versioning** — shipped snippets evolve; (a)
  opt-in paste freezes the user at the version pasted, (c) env-injection
  always uses bundled.
  _Context: A hidden argument for (c) over (a) the existing notes don't
  surface. If we ship snippets, version-mismatch with what the user
  pasted is a known support burden; (c) sidesteps it entirely._

- **Marker latency contract** — `OSC 133;D` fires when the shell processes
  prompt-end, not when child exits. Slow PTY (sshfs, NFS home) →
  shell-RTT latency, not "instant."
  _Context: Document the contract: rung-1 is *deterministic*, not
  *zero-latency*. The PTY exit event remains the only true zero-latency
  signal and stays the freeze authority._

- **OSC 133 emission as a settings field?** — could users want to turn
  off detection while keeping the rest of the app?
  _Context: Probably not — rung-2 idle-timeout is on by default; rung-1
  is strict additive. Worth confirming in /decide so the flag count
  doesn't grow without reason._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Shell-integration ↔ inner TUI agent interaction** — When `claude` (or
  any TUI agent) runs inside an integrated shell, the shell emits 133;C
  once at agent-start and 133;D once at agent-exit. During the agent's
  lifetime OSC 133 is silent — rung 1 says "user is running a foreground
  command," rungs 2+3 cover inner-state. Don't try to combine; they're
  orthogonal.

- **Nested shells (sudo, container exec, ssh)** — `sudo bash` /
  `docker exec -it` / `ssh remote` spawn shells whose rc is *not* the
  user's rc. Rung-1 goes silent for everything inside the nested shell.
  Acceptable MVP limitation — but worth stating explicitly: rung-1 covers
  "the outermost integrated shell only."

- **Alternate screen buffer (TUI mode) interaction** — vim, less, fzf,
  htop enter alternate-buffer (`?1049h`); most shells suspend OSC 133
  emission until the program exits. Existing notes treat these as
  "active the whole time, matches user expectation" — but the *mechanism*
  is alternate-buffer-aware silencing. Parser may want to track
  `?1049h/?1049l` as a corroborating rung-3 signal.

- **State-spoofing via OSC injection from untrusted output** — `cat
  malicious.txt` containing `OSC 133;D;0` could flip Terminus to
  `stopped` on a still-running process. Bounded: PTY exit event remains
  the freeze authority, so the spoof affects status-display-during-life
  only, not record-after-death. Same trust model as VS Code/iTerm2
  accept; document why the risk is bounded, not just that it exists.

### Gotchas
Common mistakes or misconceptions in this area:

- **Don't strip OSC 133 before the parser sees it.** Some renderers strip
  unknown OSC for safety; the parser must run *before* any strip pass.
  Already aligned with status-detection arch — just don't introduce a
  pre-parser strip step in main.

- **Shell rc files are sacred** — don't auto-modify without consent.
  Dotfile managers (chezmoi, GNU stow) treat rc as versioned source;
  silent modification breaks their state.

- **`OSC 133;D` exit-code field is optional and shell-rendered.** bash
  sends `?` literal, zsh sends integer, fish sends `$status`, some
  emitters omit entirely. Tolerate missing/non-numeric N; default to 0
  per spec.

- **`BEL` vs `ST` terminator** — OSC sequences may end with `\x07`
  (legacy) or `ESC \` (modern); some emitters mix. Parser must accept
  both. (`ansi-parser` already does — confirm during /decide.)

- **Don't ship a snippet that errors silently** — a typo in
  `terminus.zsh` that fails to define `precmd_functions+=` makes the
  prompt *appear* unintegrated with no error. Snippets must `echo`-warn
  to stderr on load failure. Costs 2 lines per snippet, saves a class of
  "why doesn't it work?" support tickets.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. **Injection strategy at MVP** — (a) opt-in instructions, (c)
   env-injection, or both? Defer (b) consent-driven rc modification
   until concrete friction reports.
2. **Protocol scope at MVP** — OSC 133 only, or 133 + 633 (CWD/cmdline
   capture)? Coupled to `session-history-sidebar` feature ambition.
3. **Cold-start default state** — `waiting` (conservative) or `active`
   (optimistic) before first OSC 133;A arrives?
4. **`shellIntegration.enabled` default** — `true` (recommended; rung-1
   is strict additive) or `false` (more conservative)?
5. **Stage placement and priority** — fold into Stage 04 (Status
   Detection) as a third rung that drops the Claude allow-list, or
   warrant its own stage / re-classify as `extension` since rung-2 is
   the correctness floor?

## Connections

**Depends on** (must be decided/ready before this can resolve):
- `status-detection` — owns the parser instance and the rung architecture;
  this node provides rung 1 and changes the relative weight of rungs 2+3.
- `pty-session-manager` — `spawn()` env-passthrough is the injection
  surface for strategy (c); no contract change needed.
- `persistence-layer` — two new `settings.json` fields proposed
  (`shellIntegration.enabled`, `shellIntegration.autoInjectMode`). Schema
  delta to confirm during `/decide`.

**Blocks** (depends on this):
- `status-detection` — once OSC 133 lands, the spinner allow-list and
  prompt-glyph hint subsystems become redundant for integrated-shell
  sessions and are demoted to fallback-only or removed entirely.

**Shared concerns**:
- `electron-shell-packaging` — shell-integration scripts ship as bundled
  resources; packaging needs to know about `resources/shell-integration/`
  if added.
- `new-session-dialog` — discoverability surface for
  "set up shell integration" flow if (a) opt-in or (b) consent strategy
  is chosen at MVP.
- `terminal-rendering` — must not strip OSC sequences before the
  status-detection parser consumes them.

**Coupled decisions**:
- `shell-integration-injection-strategy` (with `pty-session-manager`,
  `new-session-dialog`, `electron-shell-packaging`) — which of (a)/(b)/(c)/(d)
  ships at MVP. Recommendation: (c) env-injection with (a) doc fallback;
  defer (b) consent-driven rc modification until concrete friction.
  **Decide-ready 2026-04-27 explore: (c) + (a) confirmed; (b)/(d) deferred.**
  Awaits formal `/architector:decide` to lock.

## History
- 2026-04-27 /architector:new — captured as cross-platform CLI-agnostic
  state-signal mechanism (OSC 133 protocol) following the project's
  re-positioning from "Claude Code Terminal Manager" to generic
  agent/CLI session manager. Recognises the existing status-detection
  architecture's Claude-specific assumptions (spinner allow-list,
  prompt-glyph hints) as not scaling to "any CLI" and proposes OSC 133
  as the deterministic top rung above the universal idle-timeout
  correctness path. Maturity raw-idea — open questions on injection
  strategy, MVP scope, and stage placement remain.
- 2026-04-27 /architector:triage — single-node deep triage. Replaced
  existing `## Triage` section with expert-depth content (9 discussion
  points, 4 hidden concerns, 5 gotchas) and folded the standalone
  `## Notes for /architector:explore` section into the canonical
  `### Suggested Reading for /architector:explore` subsection (5
  decide-blocking questions). Surfaced as new ground: OSC 133 vs OSC
  633 vs OSC 1337 protocol fork; OSC 7 CWD signal as orthogonal cheap
  win; xterm.js OSC consumption boundary contract; tmux 3.3+ passthrough
  requirement; cold-start default-state question; snippet
  lifecycle/versioning argument for env-injection; marker-latency
  contract (deterministic ≠ zero-latency); nested-shell scope limit
  (sudo/container/ssh); alternate-buffer mechanism behind "TUI is active
  the whole time"; bounded scope of OSC injection state-spoof. Also:
  added node entry to `index.json` (file existed but was previously
  unindexed). Maturity unchanged — raw-idea.
- 2026-04-27 /architector:explore — resolved all 5 decide-blocking
  questions into decide-ready leans. (1) Stage placement = `core`,
  own stage post-Status Detection (Stage 05 / 04.5), no Stage 04
  re-litigation since rungs 2+3 are correctness floor. (2) Injection
  = (c) env-injection + (a) opt-in instructions fallback; (b) rcfile
  deferred as named upgrade path on concrete friction reports.
  (3) Protocol scope = OSC 133 + OSC 7 (CWD); 633 deferred — VS Code
  contract coupling not justified without concrete cmdline-capture
  demand from `session-history-sidebar`. OSC 7 piggybacks on default
  emission in modern bash/zsh/fish — near-zero snippet cost. Single
  OSC parser handles both. (4) Settings = zero new `settings.json`
  fields at MVP; both proposed fields (`shellIntegration.enabled`,
  `shellIntegration.autoInjectMode`) dropped under
  no-speculative-settings discipline. Rung-1 always-on, silent when
  OSC 133 absent. `settings.json` v1 stays at 13 fields. (5) Cold-start
  default = `active` — deliberate product decision to protect the
  `waiting` indicator's signal value (pulsing-border + Tier-1/2/3
  escalation is highest-signal UI affordance; flicker on every spawn
  would teach users to ignore it). Cross-node mirror-note written
  immediately to `status-detection` (back-edge text update, NOT
  re-decide) since cold-start applies to all sessions regardless of
  OSC 133. Maturity raw-idea → explored. Awaits formal
  `/architector:decide` to lock.
- 2026-04-27 /architector:decide — 5-decision bundle locked (D1–D5):
  (D1) stage placement = `core`, own stage post Status Detection
  (Stage 05 / 04.5); (D2) injection strategy = (c) per-spawn
  env-injection + (a) opt-in instructions fallback, (b)/(d) deferred
  as named upgrade paths; (D3) protocol scope = OSC 133 + OSC 7
  (CWD), 633 deferred, 1337 not adopted; (D4) zero new
  `settings.json` fields — both originally proposed fields
  (`shellIntegration.enabled`, `shellIntegration.autoInjectMode`)
  dropped under no-speculative-settings discipline, v1 stays at 13
  fields; (D5) cold-start default = `active` (deliberate product
  decision protecting `waiting` indicator's signal value). All
  alternatives documented and rejected on record during /explore;
  cross-node propagation already applied during /explore (no new
  contract changes required on any of the 7 connected nodes;
  status-detection mirror-note for cold-start verified at
  status-detection.md lines 134–135 prior to lock). Maturity
  explored → decided.
