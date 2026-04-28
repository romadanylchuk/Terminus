# Stage 01 — Foundation
_Completed: 2026-04-28_

## Goal
Stand up the load-bearing Electron foundation every later stage consumes: a frameless sandboxed window, strict-typed IPC contract, durable JSON store with corruption recovery, single central error-handling surface, and a `<BootScreen />` that proves a version-handshake round-trip.

## Implementation Summary
Built across four ordered phases:

1. **Toolchain & scaffolding** — `electron-vite` template trimmed to spec; `pnpm`, TypeScript project references with `@shared/*` alias, ESLint flat config (`recommendedTypeChecked` + boundary rules), Vitest with `environmentMatchGlobs`, Husky/lint-staged, `electron-builder.yml` (appId, GitHub publish, `minimumSystemVersion: 10.0.17763`), all Stage-01 runtime deps installed.
2. **`shared/` types + IPC plumbing** — four `shared/` files (types-first), sandbox-safe preload `contextBridge` exposing `handshake` + `logRendererError`, main-side IPC handler skeleton, `killAllSessions(timeoutMs?): Promise<void>` v1-locked stub.
3. **Persistence layer** — `Store` facade over `sessions-store` + `settings-store`, Zod v1 discriminated-union schemas (12-field settings, sessions+layout), 3-snapshot rotation for `sessions.json` with snapshot-walk recovery, asymmetric quarantine for `settings.json`, atomic writes via `write-file-atomic`, synchronous `Store.boot()` returning typed `StoreBootResult`.
4. **Shell + tray + error handler + `<BootScreen />`** — `mainErrorHandler` registered at module load (5-step orderly shutdown with dev/E2E/prod modes), winston logger with daily rotation, frameless `BrowserWindow` (1280×800, sandbox-on, `titleBarOverlay`), tray with explicit destroy in both quit paths, `STORAGE_CORRUPTED` startup modal, three hand-rolled React class boundaries, `<BootScreen />` round-tripping `window.terminus.handshake()` and rendering `Terminus v{APP_VERSION} — IPC OK`.

Verification gates: `pnpm typecheck`, `pnpm lint --max-warnings=0`, `pnpm test` (13/13) all green.

## Key Decisions

**Planner-level (Decision Log in feature-plan.md):**
- **D1** — `Store.boot()` is **synchronous**; the in-process startup-result channel is just the return value, removing the need for an event emitter or `whenReady` race.
- **D2** — `StoreBootResult` is `{ ok: true } | { ok: false; reasons: RecoveryReason[]; details: string[] }` so combined sessions+settings recovery is representable.
- **D3** — Main↔renderer boundary enforced via flat-config `no-restricted-imports` per-directory overrides (single-authority rule, hosts Stage 02 single-caller invariants).
- **D4** — `settings.json` v1 uses **12 fields** from `.ai-arch/ideas/persistence-layer.md` (the source of truth, revised 2026-04-27 for Path B generic-CLI repositioning). Brief's stated "13 fields" is the outdated structural breakdown; brief Open Questions section explicitly delegates concrete field names to the idea file. Brief should be patched in a housekeeping pass.
- **D5** — Asset paths use `electron-vite`'s `?asset` query suffix (works in dev and packaged builds).
- **D6** — Stage 01 mounts only `RootBoundary` + `LayoutRegionBoundary`; `PaneBoundary` ships as a class but unmounted (Stage 02 wires it around xterm panes).

**Phase-level deviations (resolved with standard practice):**
- `eslint.config.mjs` over `.js` — required for ESM without `"type": "module"`.
- `typescript-eslint` v8 over v7 — peer-dep alignment with ESLint 9 flat config.
- `@vitejs/plugin-react` added — electron-vite does not bundle it.
- `pnpm.onlyBuiltDependencies: ["electron", "esbuild"]` — pnpm v9+ default blocks build scripts.
- `error-handler.ts` uses dynamic `import('./logger')` because logger reads `app.getPath('userData')` at module scope; static import would evaluate it before `app.setPath('userData', …)` runs.
- `StoreWriteError` defined in `atomic-write.ts` (not `sessions-store.ts`) to avoid circular import; re-exported from `store/index.ts` as a runtime value (not type-only) so callers can `instanceof`-check.

**Fixes applied during review pass:**
- `Store.boot()` now throws on double-boot (`#ready` guard).
- Sessions ENOENT branch checks `bak.1` existence before writing defaults, preventing silent loss when `writeSessions` rotated active before write failure.
- `winpty: false` Stage-01 carve-out comment added in `src/main/pty/index.ts` (brief line 120 mandate; Stage 02 must not reintroduce winpty fallback on ConPTY-capable Windows).

## Files Changed

**Toolchain / config:**
- `package.json`, `pnpm-lock.yaml`, `.npmrc`, `.nvmrc`, `.gitignore`
- `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`
- `electron.vite.config.ts`, `electron-builder.yml`, `vitest.config.ts`, `eslint.config.mjs`
- `.husky/pre-commit`
- `resources/icons/icon.ico` (placeholder)
- `e2e/.gitkeep`

**Shared types:**
- `shared/app-version.ts`, `shared/status.ts`, `shared/ipc-errors.ts`, `shared/ipc-channels.ts`
- `shared/__tests__/ipc-errors.test.ts`

**Main process:**
- `src/main/index.ts`, `src/main/error-handler.ts`, `src/main/logger.ts`, `src/main/window.ts`, `src/main/tray.ts`
- `src/main/ipc/index.ts`, `src/main/ipc/version-handshake.ts`
- `src/main/pty/index.ts`
- `src/main/store/index.ts`, `src/main/store/sessions-store.ts`, `src/main/store/settings-store.ts`, `src/main/store/atomic-write.ts`
- `src/main/store/schemas/sessions.ts`, `src/main/store/schemas/settings.ts`
- `src/main/store/__tests__/sessions-store.test.ts`, `src/main/store/__tests__/settings-store.test.ts`

**Preload:**
- `src/preload/index.ts`, `src/preload/global.d.ts`

**Renderer:**
- `src/renderer/index.html`, `src/renderer/main.tsx`, `src/renderer/BootScreen.tsx`, `src/renderer/styles.css`
- `src/renderer/error-boundaries/RootBoundary.tsx`, `LayoutRegionBoundary.tsx`, `PaneBoundary.tsx`

## Gaps/Notes

- **`feature-docs.md` not produced** — `/document-work-result` was not run before `/compact-work`; no Mental Model / Decision Log / Dependency Map files copied to this archive folder. The full Decision Log lives in the source `feature-plan.md` (preserved in git history if/when committed).
- **Brief drift to patch in housekeeping** — `settings.json` field count (line 146) and field labels are out of date relative to `.ai-arch/ideas/persistence-layer.md` (12 fields, `commandPresets`/`defaultShell`/2 detection fields). Implementation matches the idea file per D4; brief is the stale document.
- **No git commit / push performed** — per skill rules. The user will commit when ready.
- **Stage 02 hand-offs** documented inline in code: `killAllSessions` v1 contract lock, `winpty: false` carve-out, `PaneBoundary` placement, `STORAGE_WRITE_FAILED` renderer banner UI, single-caller invariants in `no-restricted-imports`, `focus-trap` consumer site, asarUnpack entry for `node-pty`.
