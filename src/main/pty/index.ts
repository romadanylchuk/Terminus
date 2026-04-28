/**
 * v1 API lock. DO NOT change signature. DO NOT change to reject on timeout.
 *
 * Stage 02 implementation will tree-kill all live PTYs, race against timeoutMs.
 * On timeout, the promise MUST RESOLVE (never reject). The mainErrorHandler
 * shutdown sequence relies on this — a rejected promise would require
 * .catch() at every shutdown call site, fragile under crash conditions.
 */
export function killAllSessions(_timeoutMs?: number): Promise<void> {
  return Promise.resolve()
}

/**
 * Stage 01 carve-out — node-pty config decision (implementation is Stage 02).
 *
 * When Stage 02 spawns PTYs via node-pty, the spawn options MUST include:
 *   winpty: false
 *
 * Rationale: Terminus requires Windows 10 build 17763+ (ConPTY era), enforced
 * by electron-builder.yml `minimumSystemVersion: 10.0.17763`. ConPTY is the
 * native Windows pseudo-terminal; winpty is a legacy compatibility shim that
 * predates ConPTY and introduces its own escape-sequence quirks. Using winpty
 * on ConPTY-capable systems degrades output fidelity and prevents native VT
 * processing. DO NOT remove this flag or set it conditionally — there is no
 * supported Windows target for this app that lacks ConPTY.
 */
const _WIN_PTY_CONFIG_CARVEOUT = { winpty: false } as const
