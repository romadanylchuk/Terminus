import fs from 'node:fs'
import path from 'node:path'

import { StoreWriteError, writeJsonSync } from './atomic-write'
import { DEFAULT_SESSIONS_FILE, SessionsFile } from './schemas/sessions'

export type SessionsBootResult =
  | { value: SessionsFile; recovery: 'clean' }
  | { value: SessionsFile; recovery: 'recovered-from-backup'; fromSnapshot: string }
  | { value: SessionsFile; recovery: 'quarantined'; quarantinedAs: string }

let _cache: SessionsFile | null = null
let _rootDir = ''

function tryParse(filePath: string): SessionsFile | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const result = SessionsFile.safeParse(JSON.parse(raw))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function safeRename(from: string, to: string): void {
  try {
    fs.renameSync(from, to)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return
    throw new StoreWriteError(`Failed to rename ${from} to ${to}`, code ?? 'UNKNOWN')
  }
}

export function bootSessions(rootDir: string): SessionsBootResult {
  _rootDir = rootDir
  const activePath = path.join(rootDir, 'sessions.json')

  try {
    const raw = fs.readFileSync(activePath, 'utf8')
    const result = SessionsFile.safeParse(JSON.parse(raw))
    if (result.success) {
      _cache = result.data
      return { value: result.data, recovery: 'clean' }
    }
    // Zod validation failed — fall through to snapshot walk
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      const bak1 = path.join(rootDir, 'sessions.json.bak.1')
      if (!fs.existsSync(bak1)) {
        writeJsonSync(activePath, DEFAULT_SESSIONS_FILE)
        _cache = DEFAULT_SESSIONS_FILE
        return { value: DEFAULT_SESSIONS_FILE, recovery: 'clean' }
      }
      // bak.1 exists → a previous writeSessions rotated the active file before the write
      // failed; fall through to the snapshot walk to recover it
    }
    // Other I/O error — fall through to snapshot walk
  }

  // Snapshot walk: try .bak.1, .bak.2, .bak.3
  for (let i = 1; i <= 3; i++) {
    const bakPath = path.join(rootDir, `sessions.json.bak.${i}`)
    const value = tryParse(bakPath)
    if (value !== null) {
      writeJsonSync(activePath, value)
      _cache = value
      return { value, recovery: 'recovered-from-backup', fromSnapshot: bakPath }
    }
  }

  // All four failed — quarantine and reset
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const quarantinedAs = path.join(rootDir, `sessions.broken.${stamp}.json`)
  try {
    fs.renameSync(activePath, quarantinedAs)
  } catch {
    // best effort — proceed even if rename fails
  }
  writeJsonSync(activePath, DEFAULT_SESSIONS_FILE)
  _cache = DEFAULT_SESSIONS_FILE
  return { value: DEFAULT_SESSIONS_FILE, recovery: 'quarantined', quarantinedAs }
}

export function writeSessions(value: SessionsFile): void {
  const activePath = path.join(_rootDir, 'sessions.json')
  const bak1 = path.join(_rootDir, 'sessions.json.bak.1')
  const bak2 = path.join(_rootDir, 'sessions.json.bak.2')
  const bak3 = path.join(_rootDir, 'sessions.json.bak.3')

  safeRename(bak2, bak3)
  safeRename(bak1, bak2)
  safeRename(activePath, bak1)

  try {
    writeJsonSync(activePath, value)
    _cache = value
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    throw new StoreWriteError('Failed to write sessions.json', code ?? 'UNKNOWN')
  }
}

export function getSessions(): SessionsFile {
  if (_cache === null) throw new Error('Store not booted — call Store.boot() first')
  return _cache
}
