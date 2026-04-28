import fs from 'node:fs'
import path from 'node:path'

import { StoreWriteError, writeJsonSync } from './atomic-write'
import { DEFAULT_SETTINGS_FILE, SettingsFile } from './schemas/settings'

export type SettingsBootResult =
  | { value: SettingsFile; recovery: 'clean' }
  | { value: SettingsFile; recovery: 'quarantined'; quarantinedAs: string }

let _cache: SettingsFile | null = null
let _rootDir = ''

export function bootSettings(rootDir: string): SettingsBootResult {
  _rootDir = rootDir
  const filePath = path.join(rootDir, 'settings.json')

  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const result = SettingsFile.safeParse(JSON.parse(raw))
    if (result.success) {
      _cache = result.data
      return { value: result.data, recovery: 'clean' }
    }
    // Zod validation failed — fall through to quarantine
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      writeJsonSync(filePath, DEFAULT_SETTINGS_FILE)
      _cache = DEFAULT_SETTINGS_FILE
      return { value: DEFAULT_SETTINGS_FILE, recovery: 'clean' }
    }
    // Other I/O error — fall through to quarantine
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const quarantinedAs = path.join(rootDir, `settings.broken.${stamp}.json`)
  try {
    fs.renameSync(filePath, quarantinedAs)
  } catch {
    // best effort
  }
  writeJsonSync(filePath, DEFAULT_SETTINGS_FILE)
  _cache = DEFAULT_SETTINGS_FILE
  return { value: DEFAULT_SETTINGS_FILE, recovery: 'quarantined', quarantinedAs }
}

export function writeSettings(value: SettingsFile): void {
  const filePath = path.join(_rootDir, 'settings.json')
  try {
    writeJsonSync(filePath, value)
    _cache = value
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    throw new StoreWriteError('Failed to write settings.json', code ?? 'UNKNOWN')
  }
}

export function getSettings(): SettingsFile {
  if (_cache === null) throw new Error('Store not booted — call Store.boot() first')
  return _cache
}
