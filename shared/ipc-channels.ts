export const IPC_CHANNELS = {
  VERSION_HANDSHAKE: 'version-handshake',
  PTY_OUTPUT: 'pty-output',
  TILE_UPDATE: 'tile-update',
  STATUS_CHANGE: 'status-change',
  FOCUS_CONTEXT_CHANGED: 'focus-context-changed',
  LOG_RENDERER_ERROR: 'log-renderer-error',
} as const

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

export interface VersionHandshakeResponse {
  appVersion: string
}
