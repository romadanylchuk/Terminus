import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StoreWriteError } from '../atomic-write'
import { DEFAULT_SESSIONS_FILE, SessionsFile } from '../schemas/sessions'
import { bootSessions, writeSessions } from '../sessions-store'

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'terminus-sessions-test-'))
}

function rmTempDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

function writeRaw(dir: string, name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content, 'utf8')
}

function readParsed(dir: string, name: string): SessionsFile {
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as SessionsFile
}

function exists(dir: string, name: string): boolean {
  return fs.existsSync(path.join(dir, name))
}

const VALID_DATA: SessionsFile = {
  version: 1,
  sessions: [],
  layout: { activeMode: '2col', panes: [null, null], sizes: [0.5, 0.5] },
}

const ALT_DATA: SessionsFile = {
  version: 1,
  sessions: [
    {
      id: 'test-1',
      name: 'Test',
      folderPath: 'C:\\test',
      model: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      isPinned: false,
      pinOrder: null,
      restartCount: 0,
      lastRestartAt: null,
      restoreError: null,
    },
  ],
  layout: { activeMode: '1col', panes: [null], sizes: [1.0] },
}

let tmpdir: string

beforeEach(() => {
  tmpdir = makeTempDir()
})

afterEach(() => {
  rmTempDir(tmpdir)
  vi.restoreAllMocks()
})

describe('bootSessions', () => {
  it('happy path: valid sessions.json → clean recovery', () => {
    writeRaw(tmpdir, 'sessions.json', JSON.stringify(VALID_DATA))
    const result = bootSessions(tmpdir)
    expect(result.recovery).toBe('clean')
    expect(result.value).toEqual(VALID_DATA)
  })

  it('missing sessions.json (first launch) → writes defaults, clean recovery', () => {
    const result = bootSessions(tmpdir)
    expect(result.recovery).toBe('clean')
    expect(result.value).toEqual(DEFAULT_SESSIONS_FILE)
    expect(exists(tmpdir, 'sessions.json')).toBe(true)
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(DEFAULT_SESSIONS_FILE)
  })

  it('malformed sessions.json, bak.1 valid → promotes bak.1, recovered-from-backup', () => {
    writeRaw(tmpdir, 'sessions.json', 'not valid json {{{')
    writeRaw(tmpdir, 'sessions.json.bak.1', JSON.stringify(ALT_DATA))

    const result = bootSessions(tmpdir)
    expect(result.recovery).toBe('recovered-from-backup')
    if (result.recovery === 'recovered-from-backup') {
      expect(result.fromSnapshot).toContain('bak.1')
      expect(result.value).toEqual(ALT_DATA)
    }
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(ALT_DATA)
  })

  it('bak.1 also invalid, bak.2 valid → promotes bak.2, recovered-from-backup', () => {
    writeRaw(tmpdir, 'sessions.json', 'bad')
    writeRaw(tmpdir, 'sessions.json.bak.1', '{}')
    writeRaw(tmpdir, 'sessions.json.bak.2', JSON.stringify(ALT_DATA))

    const result = bootSessions(tmpdir)
    expect(result.recovery).toBe('recovered-from-backup')
    if (result.recovery === 'recovered-from-backup') {
      expect(result.fromSnapshot).toContain('bak.2')
    }
  })

  it('all four snapshots corrupt → quarantine, init defaults, quarantined recovery', () => {
    writeRaw(tmpdir, 'sessions.json', 'bad')
    writeRaw(tmpdir, 'sessions.json.bak.1', 'bad')
    writeRaw(tmpdir, 'sessions.json.bak.2', 'bad')
    writeRaw(tmpdir, 'sessions.json.bak.3', 'bad')

    const result = bootSessions(tmpdir)
    expect(result.recovery).toBe('quarantined')
    if (result.recovery === 'quarantined') {
      expect(result.quarantinedAs).toMatch(/sessions\.broken\..+\.json/)
      expect(fs.existsSync(result.quarantinedAs)).toBe(true)
    }
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(DEFAULT_SESSIONS_FILE)
  })
})

describe('writeSessions rotation', () => {
  it('rotates bak.1/2/3 correctly across three writes', () => {
    bootSessions(tmpdir)

    const v1: SessionsFile = { ...VALID_DATA }
    const v2: SessionsFile = { ...ALT_DATA }
    const v3: SessionsFile = {
      version: 1,
      sessions: [],
      layout: { activeMode: '3col', panes: [null, null, null], sizes: [1 / 3, 1 / 3, 1 / 3] },
    }

    writeSessions(v1)
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(v1)
    expect(readParsed(tmpdir, 'sessions.json.bak.1')).toEqual(DEFAULT_SESSIONS_FILE)
    expect(exists(tmpdir, 'sessions.json.bak.2')).toBe(false)

    writeSessions(v2)
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(v2)
    expect(readParsed(tmpdir, 'sessions.json.bak.1')).toEqual(v1)
    expect(readParsed(tmpdir, 'sessions.json.bak.2')).toEqual(DEFAULT_SESSIONS_FILE)
    expect(exists(tmpdir, 'sessions.json.bak.3')).toBe(false)

    writeSessions(v3)
    expect(readParsed(tmpdir, 'sessions.json')).toEqual(v3)
    expect(readParsed(tmpdir, 'sessions.json.bak.1')).toEqual(v2)
    expect(readParsed(tmpdir, 'sessions.json.bak.2')).toEqual(v1)
    expect(readParsed(tmpdir, 'sessions.json.bak.3')).toEqual(DEFAULT_SESSIONS_FILE)
  })
})

describe('writeSessions error handling', () => {
  it('throws StoreWriteError with STORAGE_WRITE_FAILED and EACCES cause on rename failure', () => {
    bootSessions(tmpdir)

    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      const err = Object.assign(new Error('EACCES: permission denied'), {
        code: 'EACCES',
      }) as NodeJS.ErrnoException
      throw err
    })

    let thrown: unknown
    try {
      writeSessions(VALID_DATA)
    } catch (e) {
      thrown = e
    }

    expect(thrown).toBeInstanceOf(StoreWriteError)
    const err = thrown as StoreWriteError
    expect(err.code).toBe('STORAGE_WRITE_FAILED')
    expect(err.cause).toBe('EACCES')
  })
})
