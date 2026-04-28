import { describe, it, expect } from 'vitest'

import { assertNeverIpcError, type IpcErrorCode } from '../ipc-errors'

describe('ipc-errors', () => {
  it('assertNeverIpcError throws on unexpected value', () => {
    expect(() => assertNeverIpcError({} as never)).toThrow('Unhandled IpcErrorCode')
  })

  it('switch over all 9 codes compiles exhaustively', () => {
    function handle(code: IpcErrorCode): string {
      switch (code) {
        case 'PTY_NOT_FOUND':
          return 'PTY_NOT_FOUND'
        case 'PTY_STOPPING':
          return 'PTY_STOPPING'
        case 'PTY_SPAWN_FAILED':
          return 'PTY_SPAWN_FAILED'
        case 'FOLDER_MISSING':
          return 'FOLDER_MISSING'
        case 'SESSION_NOT_FOUND':
          return 'SESSION_NOT_FOUND'
        case 'STORAGE_CORRUPTED':
          return 'STORAGE_CORRUPTED'
        case 'STORAGE_WRITE_FAILED':
          return 'STORAGE_WRITE_FAILED'
        case 'APP_VERSION_MISMATCH':
          return 'APP_VERSION_MISMATCH'
        case 'APP_MALFORMED_PAYLOAD':
          return 'APP_MALFORMED_PAYLOAD'
        default:
          return assertNeverIpcError(code)
      }
    }

    // compile-time exhaustiveness is the goal; sampling 3 arms is enough at runtime since each arm just returns the literal
    expect(handle('PTY_NOT_FOUND')).toBe('PTY_NOT_FOUND')
    expect(handle('STORAGE_CORRUPTED')).toBe('STORAGE_CORRUPTED')
    expect(handle('APP_MALFORMED_PAYLOAD')).toBe('APP_MALFORMED_PAYLOAD')
  })
})
