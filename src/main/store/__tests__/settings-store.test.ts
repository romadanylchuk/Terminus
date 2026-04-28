import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS_FILE, SettingsFile } from '../schemas/settings'
import { bootSettings } from '../settings-store'

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'terminus-settings-test-'))
}

function rmTempDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

function writeRaw(dir: string, name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content, 'utf8')
}

function readParsed(dir: string, name: string): SettingsFile {
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as SettingsFile
}

let tmpdir: string

beforeEach(() => {
  tmpdir = makeTempDir()
})

afterEach(() => {
  rmTempDir(tmpdir)
})

describe('bootSettings', () => {
  it('happy path: valid settings.json → clean recovery', () => {
    writeRaw(tmpdir, 'settings.json', JSON.stringify(DEFAULT_SETTINGS_FILE))
    const result = bootSettings(tmpdir)
    expect(result.recovery).toBe('clean')
    expect(result.value).toEqual(DEFAULT_SETTINGS_FILE)
  })

  it('missing settings.json → writes defaults, clean recovery', () => {
    const result = bootSettings(tmpdir)
    expect(result.recovery).toBe('clean')
    expect(result.value).toEqual(DEFAULT_SETTINGS_FILE)
    expect(fs.existsSync(path.join(tmpdir, 'settings.json'))).toBe(true)
    expect(readParsed(tmpdir, 'settings.json')).toEqual(DEFAULT_SETTINGS_FILE)
  })

  it('malformed settings.json → quarantine + defaults', () => {
    writeRaw(tmpdir, 'settings.json', 'this is not json {{{')
    const result = bootSettings(tmpdir)
    expect(result.recovery).toBe('quarantined')
    if (result.recovery === 'quarantined') {
      expect(result.quarantinedAs).toMatch(/settings\.broken\..+\.json/)
      expect(fs.existsSync(result.quarantinedAs)).toBe(true)
    }
    expect(readParsed(tmpdir, 'settings.json')).toEqual(DEFAULT_SETTINGS_FILE)
  })

  it('invalid schema (missing version) → quarantine + defaults', () => {
    writeRaw(tmpdir, 'settings.json', JSON.stringify({ overview: {}, commandPresets: [] }))
    const result = bootSettings(tmpdir)
    expect(result.recovery).toBe('quarantined')
    expect(readParsed(tmpdir, 'settings.json')).toEqual(DEFAULT_SETTINGS_FILE)
  })
})
