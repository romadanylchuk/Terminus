export type IpcErrorCode =
  | 'PTY_NOT_FOUND'
  | 'PTY_STOPPING'
  | 'PTY_SPAWN_FAILED'
  | 'FOLDER_MISSING'
  | 'SESSION_NOT_FOUND'
  | 'STORAGE_CORRUPTED'
  | 'STORAGE_WRITE_FAILED'
  | 'APP_VERSION_MISMATCH'
  | 'APP_MALFORMED_PAYLOAD'

export interface IpcError {
  code: IpcErrorCode
  message: string
  cause?: string
  stackDigest?: string
}

export interface RendererErrorReport {
  message: string
  stack?: string
  source: 'react-boundary' | 'unhandled-rejection' | 'window-error'
  timestamp: string
}

export function assertNeverIpcError(x: never): never {
  throw new Error(`Unhandled IpcErrorCode: ${String(x)}`)
}
