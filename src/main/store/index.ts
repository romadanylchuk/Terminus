import { app } from 'electron'

import { StoreWriteError } from './atomic-write'
import { bootSessions, getSessions, SessionsBootResult, writeSessions } from './sessions-store'
import { bootSettings, getSettings, SettingsBootResult, writeSettings } from './settings-store'
import type { SessionsFile } from './schemas/sessions'
import type { SettingsFile } from './schemas/settings'

export { StoreWriteError }
export type { SessionsFile, SettingsFile }

export type RecoveryReason =
  | 'sessions-recovered-from-backup'
  | 'sessions-quarantined'
  | 'settings-quarantined'

export type StoreBootResult = { ok: true } | { ok: false; reasons: RecoveryReason[]; details: string[] }

export interface SessionsAPI {
  get(): SessionsFile
  write(value: SessionsFile): void
}

export interface SettingsAPI {
  get(): SettingsFile
  write(value: SettingsFile): void
}

class StoreImpl {
  #ready = false

  boot(): StoreBootResult {
    if (this.#ready) throw new Error('Store.boot() called more than once')
    const rootDir = app.getPath('userData')
    const s: SessionsBootResult = bootSessions(rootDir)
    const t: SettingsBootResult = bootSettings(rootDir)
    this.#ready = true

    const reasons: RecoveryReason[] = []
    const details: string[] = []

    if (s.recovery === 'recovered-from-backup') {
      reasons.push('sessions-recovered-from-backup')
      details.push(`sessions.json restored from ${s.fromSnapshot}`)
    }
    if (s.recovery === 'quarantined') {
      reasons.push('sessions-quarantined')
      details.push(`sessions.json quarantined to ${s.quarantinedAs}`)
    }
    if (t.recovery === 'quarantined') {
      reasons.push('settings-quarantined')
      details.push(`settings.json quarantined to ${t.quarantinedAs}`)
    }

    return reasons.length === 0 ? { ok: true } : { ok: false, reasons, details }
  }

  get sessions(): SessionsAPI {
    if (!this.#ready) throw new Error('Store not booted — call Store.boot() first')
    return {
      get: () => getSessions(),
      write: (value: SessionsFile) => writeSessions(value),
    }
  }

  get settings(): SettingsAPI {
    if (!this.#ready) throw new Error('Store not booted — call Store.boot() first')
    return {
      get: () => getSettings(),
      write: (value: SettingsFile) => writeSettings(value),
    }
  }

  // flush() is async to preserve room for Stage 02+ deferred-flush hooks.
  // Stage 01: every write is already synchronous, so this resolves immediately.
  async flush(): Promise<void> {
    // no-op in Stage 01
  }
}

export const Store = new StoreImpl()
