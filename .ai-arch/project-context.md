# Project Context — Terminus
_Created: 2026-04-18_
_Repositioned 2026-04-27: from "Claude Code Terminal Manager" to generic agent/CLI session manager._

This document captures what is already known about the project. It is not a plan.
All architecture and implementation skills read this as shared context.

## Product
Electron desktop application for managing multiple long-running terminal sessions
concurrently — agent CLIs (Claude, codex, aider, gemini-cli, etc.), dev servers,
build watchers, plain shells, any PTY-spawned process. Not a generic terminal
multiplexer — a **session manager with per-session activity awareness**. Solves
the concrete pain of having many open sessions and not knowing which ones are
working, which are idle, and which need attention.

The product is CLI-agnostic by design: nothing in the engine assumes a specific
CLI's output format, prompt shape, spinner glyphs, or model-flag conventions.
Whatever you run in a session, Terminus tracks its activity state through
shell-integration markers (OSC 133), idle-timeout fallback, and CLI-agnostic
redraw subtraction. See `status-detection` and `shell-integration` nodes.

## User
A developer running multiple long-running terminal processes in parallel across
different project folders — typically a mix of agent CLIs (one session per task,
across projects), local dev servers, and build watchers — who currently loses
track of which sessions are progressing, waiting, or stuck.

## Constraints
- **Platform:** Windows-first MVP, but portable from day one. Any platform-specific
  code must be a conscious decision with a comment — no "we'll refactor later."
- **Tech stack is decided:**
  - Shell: Electron (native PTY, folder picker, cross-platform future)
  - PTY: `node-pty`
  - Terminal rendering: `xterm.js`
  - UI: React
  - Language + build: TypeScript (strict) + Vite + ESLint (flat config) + Vitest. Flavour of Vite-for-Electron integration and TS project structure TBD — see `build-toolchain` node.
  - Packaging: `electron-builder` + `electron-updater`, GitHub Releases as update host (decided 2026-04-18 — see `electron-shell-packaging` node).
  - Persistence: SQLite or JSON file — specific choice is TBD, see Persistence Layer node
- **Single local user.** No multi-window, no remote, no multi-user.
- **Whatever command the user wants to run is assumed on PATH.** Empty Command in
  the New Session Dialog spawns the user's default shell (`pwsh`/`%COMSPEC%` on
  Windows; `$SHELL`/`/bin/bash` on macOS/Linux). Installing/configuring any
  particular CLI is the user's responsibility.

## Behavioural decisions already made
- Window close → app goes to tray, PTY processes keep running.
- Full quit (from tray) → PTY processes die with the app.
- **No detached PTY survival.** Intentional — adds complexity without real benefit
  for this scenario.
- Logging: structured logs to file with rotation (winston or similar). Not a
  separate node; captured as explicit requirement inside Status Detection where
  debugging pain will concentrate.
- Settings module with config-file I/O is present from day one, even before any UI
  exists for it — avoids magic constants scattered across the code.

## Out of scope
- Detached PTY processes that survive full application quit.
- Multiple main windows.
- Multi-user / shared sessions.
- SSH / remote PTY execution.
- Full settings UI (deferred; config file only for MVP).

## Deferred decisions
Decisions intentionally not made yet, with the trigger that forces them.

- **Windows code signing** — unsigned is fine for current audience ("just me + 2-3 people who click through SmartScreen"). Revisit **before first public GitHub release**. Unsigned stays tenable only if release cadence × per-release fresh-download volume can clear SmartScreen per-hash reputation (rough rule: quarterly+ cadence and slow download trickle is viable; monthly+ cadence or >500 downloads/release is not). When the threshold is crossed, budget EV certificate (~$300-500/yr + hardware token) — OV certificate is **not** a useful middle option for Electron auto-update, because Microsoft tracks publisher reputation separately from signature validity and new publishers still warn for the first N signed releases. Do not let this become a reputation-reset surprise.

## Roadmap (user-proposed phasing)
- **MVP:** PTY Session Manager + Layout Engine + Electron Shell + foundational
  Persistence, IPC, Terminal Rendering
- **v0.2:** New Session Dialog + Session Overview Bar
- **v0.3:** Status Detection
- **v0.4:** Session History Sidebar
- **v1.0:** Polish + packaging + auto-update
