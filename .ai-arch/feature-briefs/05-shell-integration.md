# Feature Brief: Shell Integration — rung 1 (v0.3.5)
_Stage: 05_
_Created: 2026-04-27 via /architector:finalize_
_Arch nodes covered: shell-integration_

## Goal
Add the **deterministic top rung** of status detection — when a session's shell emits OSC 133 markers, Terminus learns exactly when commands start, end, and what their exit code was, with zero heuristics. Stage 04 ships the universal correctness floor (rungs 2+3); this stage layers a shell-emitted, CLI-agnostic signal on top: `OSC 133;C` → `active`, `OSC 133;B` (after C) → `waiting`, `OSC 133;D[;N]` → `stopped`/`error`. After this stage, sessions running modern bash/zsh/fish/pwsh that source the bundled snippet get exact transitions; everything else continues to work via Stage 04's heuristic floor — no degradation.

This stage also captures **OSC 7 CWD** as a near-zero-cost side benefit, giving session-history-sidebar (Stage 06) a "recent dirs per session" surface essentially free.

## Context
- Stage 04 has landed: the heuristic two-rung detector (idle-timeout + byte-delta redraw subtractor) is live, `ansi-parser` instances exist per `sessionId` in main process with an extensible OSC-handler API (Stage 04 implementer constraint specifically calls this out so Stage 05 can plug in cleanly).
- `pty-session-manager.spawn()` already does **full `process.env` passthrough** (locked in pty-session-manager's 14-part bundle, 2026-04-20). Stage 05 layers env-injection on top of that surface with **no spawn-contract change**.
- `electron-shell-packaging` already supports bundled resources; the four shell-integration scripts ship under `resources/shell-integration/` (asar-packed at MVP — strategy (c) reads them at spawn time and writes content to env).
- `terminal-rendering` parser-precedence invariant is locked: OSC 133 + OSC 7 must reach the main-process parser **before** any renderer-side strip pass. xterm.js consumes OSC 0/2/4/8 itself; OSC 133 + 7 must pass through unconsumed (already noted in `terminal-rendering.md` post-2026-04-27 update).
- IPC `status-change` envelope `{ sessionId, status, timestamp }` is **unchanged** by this stage. `detectorVersion`, `detection.shellIntegrationActive`, OSC marker history — all log-only.
- **Zero `settings.json` v1 deltas.** `settings.json` field count stays at 13. Both originally proposed fields (`shellIntegration.enabled`, `shellIntegration.autoInjectMode`) were dropped in `/architector:decide` (D4) under no-speculative-settings discipline.
- **Cold-start `active` default** lives in Stage 04 (mirror-noted from D5) and applies to all sessions regardless of OSC 133 emission.

## What Needs to Be Built

### Decision recap (the locked 5-decision bundle D1–D5)
| # | Decision | Stage 05 implication |
|---|----------|---------------------|
| D1 | Stage placement = `core`, own stage post Status Detection | This stage exists; Stage 04 ships unchanged with rungs 2+3 |
| D2 | Injection = (c) per-spawn env-injection primary + (a) opt-in instructions fallback | Two surfaces ship: env code in pty-session-manager spawn boundary, instructions UI in new-session-dialog |
| D3 | Protocol scope = OSC 133 + OSC 7 | Single OSC parser handles both; OSC 633 + 1337 deferred |
| D4 | Zero new `settings.json` fields | No schema change; debug toggle = `--debug-no-osc133` CLI flag |
| D5 | Cold-start default = `active` | Already mirror-landed in Stage 04; this stage doesn't re-implement |

### Bundled snippets (`resources/shell-integration/`)
Four scripts ship with the app, asar-packed:

| Shell | rc file (for opt-in fallback) | Script |
|-------|-------------------------------|--------|
| bash | `~/.bashrc` | `terminus.bash` |
| zsh | `~/.zshrc` | `terminus.zsh` |
| fish | `~/.config/fish/conf.d/` | `terminus.fish` |
| pwsh | `$PROFILE` | `terminus.ps1` |

Each emits **OSC 133 A/B/C/D markers** (prompt start / input start / output start / command end with exit code) and **OSC 7 CWD** on every prompt. Reference implementations to crib from: VS Code's `microsoft/vscode/src/vs/workbench/contrib/terminal/browser/media/` directory (open-source OSC 133 emitters for all four shells); Wezterm's docs are the clearest spec.

**Snippet-version-mismatch sidestepped by bundling** — bundled snippets always match the runtime, so users don't get into "snippet from old Terminus version doesn't match new parser" failure modes.

### Strategy (c) — per-spawn env-injection (primary)
At `pty-session-manager.spawn()` time, **before** `node-pty.spawn(...)` is called:

- **bash** — set `PROMPT_COMMAND` env to a one-liner that emits OSC 133;A + OSC 7 + (the rest of any pre-existing `PROMPT_COMMAND`).
- **zsh** — set `precmd_functions` += our function; emit OSC 133;A + OSC 7 + run any user `precmd`.
- **fish** — set `fish_prompt` augmentation via `--init-command` style env or a sourced fragment.
- **pwsh** — set a `$Function:prompt` augmentation via env.

The actual env-injection implementation reads the snippet content from `resources/shell-integration/terminus.<shell>` and either:
- (i) inlines the snippet body into the env var directly (simple, single env var per session), OR
- (ii) writes the snippet to a temp file and sets the env var to `source <tempfile>` (cleaner, but requires temp-file lifecycle management)

**Default approach: (i) inline** — simpler lifecycle, matches the no-temp-file invariant of the rest of the app. `/deep-plan` confirms.

**Shell detection** — derived from the resolved command at spawn time (the Command field from new-session-dialog, fall-through to `defaultShell` resolution). If the command is one of the four supported shells (or a known wrapper for one of them), env-injection activates. If unknown: rung-1 silent for that session, fallback (a) UI surfaces in new-session-dialog if the user wants to source manually.

### Strategy (a) — opt-in instructions fallback (UI in new-session-dialog)
For shells we can't hook via env (or future cases where (c) is disabled per-spawn), the **New Session Dialog gains a small additive UI surface**:

- **"Shell integration" line** in the dialog (only visible when the resolved command is a shell that supports OSC 133 but env-injection isn't active for this spawn).
- **"Click here to copy your shell integration snippet for `~/.zshrc`"** (or equivalent for the detected shell).
- **Copy button** drops the snippet content into the clipboard; user pastes into their rc file.
- **Persistent across sessions** in the sense that the user only needs to do this once per shell; subsequent spawns of that shell get OSC 133 markers from the user's rc.

This UI is **conditional** — at MVP with strategy (c) primary, most spawns won't surface it. **Light-touch UI**, not a separate dialog or modal.

### OSC parsing (in main, layered on Stage 04 parser instances)
Per `sessionId`, register OSC handler on the parser instance created in Stage 04:

```
on OSC 133;A ST            → no status flip; record marker
on OSC 133;B ST (after C)  → status → waiting
on OSC 133;C ST            → status → active
on OSC 133;D[;N] ST        → if N is missing or 0 → status → stopped
                              if N != 0            → status → error
on OSC 7;file://host/path ST → record cwd in per-session runtime record (ephemeral)
```

**State machine — per session:**
- last-seen marker (A/B/C/D)
- active command's exit-code (when D fires)
- timestamp of marker
- shellIntegrationActive: boolean (flips true on first OSC 133 marker observed; never flips back; log-only)
- cwd: string | null (latest OSC 7 value; ephemeral)

**~30 LoC on top of Stage 04's parser.** No new runtime dep — `ansi-parser` from Stage 04 already handles OSC.

### Parser-precedence invariant (load-bearing)
OSC 133 + OSC 7 must reach **main-process parser before any renderer-side strip pass**. Already declared in `terminal-rendering.md` (post-2026-04-27) but restated here because violation breaks rung 1 silently:
- xterm.js in renderer consumes OSC 0/2/4/8 itself (title, palette, hyperlinks).
- OSC 133 + OSC 7 must pass through xterm.js unconsumed AND must be parsed in main BEFORE any "strip ANSI for log/snapshot" pass.
- Implementer guardrail: write a Vitest test that pipes a byte stream containing OSC 133;C through the full parser pipeline and asserts the status-change event fires. Catch a regression where someone adds an early-strip pass.

### Status-detection contract (no breaking change)
- **Rung 1 events take precedence on arrival.** When OSC 133 markers arrive on a session that was being managed by rungs 2+3, the rung-1 transition fires immediately and resets any pending rung-2 idle timer.
- **Rung 1 doesn't suppress rungs 2+3.** Idle-timeout still runs as floor; if OSC 133 stops arriving mid-session (user broke their rc, sub-shell ate the integration, etc.), rung 2 catches the gap. Graceful degradation in real time.
- **Exit-code authority on disagreement.** PTY exit event remains authoritative if it ever disagrees with `OSC 133;D;N` (e.g., shell intercepted with `trap`). PTY exit is the freeze trigger from pty-session-manager; OSC 133 is a latency hint that converges to the same value on well-behaved shells. If both fire (OSC 133;D arrives just before PTY exit), PTY exit wins as final state, but OSC 133;D may upgrade pre-exit status from `active` to `error` if N != 0.

### `--debug-no-osc133` CLI flag
- Run-time CLI flag that disables OSC 133 parsing entirely for the run.
- **Not a persistent setting** (D4: dropped `shellIntegration.enabled`).
- Surfaces only on concrete bug-hunt — "is this session misclassified because of OSC 133 or because of rung 2+3?"
- Implementer adds a check at the OSC handler registration: if flag set, skip registration; rungs 2+3 cover the session.

### Per-CLI runtime contract notes (operational, not architectural)
| Scenario | Behaviour |
|----------|-----------|
| Interactive TUIs (vim, less, htop, fzf) | Emit `OSC 133;C` at start and `OSC 133;D` only on exit. Sessions stay `active` for the program's lifetime. Matches user expectation. |
| Nested-shell (`sudo bash`, `docker exec -it`, `ssh remote`) | Spawn shells whose rc is NOT the user's rc. Rung-1 goes silent inside the nested shell; rungs 2+3 cover the gap. Acceptable MVP limitation. |
| OSC injection from untrusted output (`cat malicious.txt` containing OSC 133;D) | Bounded threat — could flip Terminus to `stopped` on a still-running process. PTY exit event remains the freeze authority, so the spoof affects status-display-during-life only, not record-after-death. Same trust model as VS Code/iTerm2. |
| `OSC 133;D` exit-code field tolerance | N is optional and shell-rendered (bash sends literal `?` if `$?` not yet set, zsh sends integer, fish sends `$status`, some emitters omit). Parser must tolerate missing/non-numeric N and default to 0 per spec. |
| `BEL` vs `ST` terminator | OSC sequences may end with `\x07` (legacy) or `ESC \` (modern); `ansi-parser` accepts both. |
| Multi-command pipelines (`cmd1 | cmd2`) | Fires one D marker for the pipeline, not per command. Acceptable; pipeline = one logical command from the user's mental model. |
| Background jobs (`&`) | Prompt returns immediately; status flips to `waiting`. The background process keeps running but Terminus cannot tell. Acceptable known limitation. |

### Windows / ConPTY notes
- **PowerShell 7+ on ConPTY supports OSC 133 fully** when integration is active. Primary Windows path.
- **`cmd.exe` does NOT support OSC 133.** `cmd` users fall through to rungs 2+3. Acceptable — `cmd` is uncommon in the agent-CLI dev audience and shrinking.
- **Git Bash / WSL bash** behave like normal bash; integration works.
- ConPTY does NOT expose foreground-process-group state (no Windows equivalent of unix `tcgetpgrp`). This rules out a competing design rung that would have used kernel-level state instead of OSC 133. Cross-platform answer must be in-band, not OS-API.

### Test strategy (additive on Stage 04 byte-fixtures)
- **Byte-fixtures-in-code** for OSC 133 marker sequences (A/B/C/D, with and without exit code, BEL vs ST terminator, multi-marker sequences).
- **OSC 7 CWD fixtures** — verify cwd state updates per session.
- **Parser-precedence test** — full pipeline integration test that catches an early-strip-pass regression.
- **Snippet smoke** — for each of the four bundled snippets, a Vitest test that loads the snippet, simulates a fake bash/zsh/fish/pwsh PROMPT_COMMAND execution, and asserts the right OSC 133 bytes are emitted. Catches snippet drift over time.
- **Strategy (c) checked-in fake-shell binary** = same upgrade path as Stage 04. Activation trigger: inline byte-arrays stop covering edge cases. Same fake-shell binary serves both Vitest and Playwright (Stage 07 smoke check `(f)` gains an OSC 133 path post-Stage-05).

## Dependencies
- **Requires:** Stage 01 (Foundation — `ansi-parser` already a dep, electron-shell-packaging asar handling for `resources/shell-integration/`), Stage 02 (MVP Core — `pty-session-manager.spawn()` env-passthrough, full `process.env` passthrough already locked, no contract change), Stage 03 (v0.2 — new-session-dialog has the UI surface for strategy (a) opt-in instructions fallback), Stage 04 (status-detection — per-session parser instances created with extensible OSC-handler API; rungs 2+3 floor active).
- **Enables:** Stage 06 (session-history-sidebar gains "recent dirs per session" surface from OSC 7 capture; additive, not hard-required). Stage 07 (e2e smoke `(f)` can additionally exercise OSC 133 transitions against the fake-shell fixture).

## Key Decisions Already Made
- **Five-decision bundle (D1–D5) locked as one** in `/architector:decide` 2026-04-27. Sub-decisions are not independent: D1+D2 = "what does MVP ship?", D2+D3 = the snippet contract, D4 = consequence of D2 picking (c), D5 crosses to status-detection. Re-opening any one re-opens the bundle.
- **Strategy (b) consent-driven rc-file modification deferred** as named upgrade path. Trigger: concrete user-friction reports against env-injection. Rc files are versioned source for dotfile managers (chezmoi, GNU stow, dotbot); silent modification breaks their state. Re-consent burden on every snippet update.
- **Strategy (d) shell startup args (`--rcfile`, `-c "source ...; exec zsh"`) deferred.** Sub-shell re-source loses integration. Redundant with (c).
- **OSC 633 (VS Code superset) deferred.** Activate if session-history-sidebar concretely requests per-command cmdline capture. Adds snippet maintenance cost without a concrete consumer need at MVP.
- **OSC 1337 (iTerm2) not adopted.** No MVP consumer.
- **`shellIntegration.enabled` field NOT shipped.** Rung-1 is strict additive; OSC 133 silence triggers fallback automatically. No legitimate user reason to disable. Debug toggle = `--debug-no-osc133` CLI flag, not persistent preference.
- **`shellIntegration.autoInjectMode` field NOT shipped.** At MVP only `"env"` exists; `"off"` = "don't paste the snippet" which the user can already choose.
- **Cold-start default = `active`** (D5). Mirror-landed in Stage 04. Must be preserved, not "fixed" later.
- **`detection.shellIntegrationActive` log-only at MVP.** NOT exposed in IPC `status-change` envelope. Re-evaluate if a renderer-side debug overlay is added later.
- **Bundled snippets in `resources/shell-integration/`** — sidesteps snippet-version-mismatch entirely (snippets always match runtime).
- **Graceful-degradation property preserved.** Rung-1 deterministic when present, silent when absent. Status-detection's correctness contract (rung 2 = floor) is unchanged. Shell integration is a latency optimisation, not a correctness mechanism — same architectural property that locked status-detection.
- **CLI-agnostic by construction.** OSC 133 is a shell protocol, not a CLI protocol. Whatever runs inside an integrated shell — Claude, codex, aider, plain `npm run dev`, a build watcher — gets the same start/end/exit-code markers from the shell wrapping it.

## Open Technical Questions
- **Inline-env vs temp-file snippet delivery** — strategy (c) ships either by inlining the snippet body into the env var (simpler, no temp file) or by writing snippet to a temp file and setting env to `source <tempfile>` (cleaner but adds temp-file lifecycle). Default: inline at MVP; revisit if env-var size or escaping becomes a maintenance burden.
- **Shell detection at spawn time** — given the resolved command (from new-session-dialog Command field, possibly via `defaultShell` resolution), how do we identify which shell is being spawned (and whether to inject)? Match on basename? Walk a known list? What about user-aliased shells? `/deep-plan` topic.
- **Strategy (a) opt-in UI placement in new-session-dialog** — inline below Command field? Separate "Shell integration" section? Modal triggered from a "Help" link? Recommended: inline-conditional below Command field, only renders when shell is supported but (c) didn't activate. Confirm during `/interview`.
- **OSC 7 CWD storage location** — ephemeral per-session runtime record (matches the `shellIntegrationActive` boolean). Consumed by Stage 06 sidebar via what surface? Add to existing per-session in-memory state read by Store facade? Decide during `/deep-plan`.
- **`--debug-no-osc133` flag wiring** — read once at startup (matches `isE2E` pattern from Stage 01 e2e-testing) or on every spawn? Default: once at startup, since the flag exists for full-run diagnostics, not per-session toggling.
- **Snippet-test reference shells** — do we install bash/zsh/fish/pwsh on the CI runner to actually execute the snippets, or do we mock the shell-prompt-execution surface? Default: mock at MVP (Stage 04's byte-fixture pattern); install real shells on CI only if mock-surface drift becomes a maintenance issue.
- **Parser-handler attachment timing** — Stage 04 creates parser instances at session-start. Stage 05 attaches OSC handlers — at session-start as well, or on first OSC 133 byte observed? Default: at session-start, simpler lifecycle. Decide during `/deep-plan`.
- **Per-CLI runtime contract validation** — vim/less/htop "stay active for program lifetime" behaviour — is this a Vitest test or just a documented expectation? Recommend documented expectation at MVP (no fixture exists for "spawn vim in a fake shell"); validate via manual smoke during `/architector:check` post-Stage-05.

## Out of Scope for This Stage
- **Strategy (b) consent-driven rc-file modification** — deferred named upgrade path. Trigger: concrete user-friction reports against (c).
- **Strategy (d) shell startup args** — deferred; sub-shell re-source loses integration.
- **OSC 633 (VS Code superset) — per-command cmdline capture** — deferred; activate if Stage 06 sidebar concretely requests it.
- **OSC 1337 (iTerm2) flavoured taxonomy** — not adopted.
- **`shellIntegration.enabled` settings field** — not shipped; debug toggle is the CLI flag.
- **`shellIntegration.autoInjectMode` settings field** — not shipped; only `"env"` exists at MVP.
- **`detection.shellIntegrationActive` IPC exposure** — log-only at MVP; revisit if renderer-side debug overlay is added.
- **Foreground sub-state detection** ("agent is in tool-use" vs "agent is in token streaming") — Claude/agent-internal concern, not shell-level. If needed later, becomes a separate `agent-state-detection` node, opt-in per CLI.
- **Cold-start `active` default** — implementation lives in Stage 04 (mirror-landed from D5). This stage doesn't re-implement.
- **`cmd.exe` OSC 133 support** — out of scope (cmd doesn't support OSC 133); `cmd` users fall through to rungs 2+3.
- **Settings UI for shell integration** — no settings.json fields, so no UI either.

## Notes for /interview
**Recommend `/interview` first** — small but real codebase-level questions that benefit from `/interview` context:
- **Shell detection at spawn boundary** — what's the existing pattern for inspecting the resolved command? Touches pty-session-manager spawn-side code paths from Stage 02.
- **Strategy (a) UI placement in new-session-dialog** — depends on the dialog's actual layout from Stage 03 (Path B revision); easier to design with the dialog code in front of you.
- **OSC 7 CWD consumption surface for Stage 06** — what's the existing per-session runtime-record shape? Determines where ephemeral cwd lands without spawning a new structure.
- **Inline-env vs temp-file delivery** — depends on env-var size limits on Windows ConPTY; quick verification needed.

After `/interview` resolves these, a single-phase `/deep-plan` should cover the entire stage — surface is small (~30 LoC for parser + four snippets + small UI surface + spawn-boundary env injection). Implementation phases likely:
1. Bundle four shell snippets under `resources/shell-integration/`
2. Strategy (c) env-injection at `pty-session-manager.spawn()` boundary + shell detection
3. OSC 133 + OSC 7 handler registration on Stage 04 parser instances + state machine
4. Status-detection contract integration (rung-1 precedence, idle-timer reset, exit-code authority)
5. Strategy (a) opt-in instructions UI in new-session-dialog (conditional render)
6. `--debug-no-osc133` CLI flag wiring
7. OSC 7 CWD ephemeral record for Stage 06 consumption
8. Parser-precedence integration test + per-shell snippet smoke tests

**Stage independence note:** Stage 06 (session-history-sidebar) and Stage 07 (e2e + release gate) do NOT hard-block on this stage. Stage 06 functions correctly without OSC 7 CWD capture (it gains an additive surface when Stage 05 lands). Stage 07's smoke test `(f)` works with rungs 2+3 alone (it gains an OSC 133 path after Stage 05). Both stages can be developed in parallel with this one if the team chooses.
