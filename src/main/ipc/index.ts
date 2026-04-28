import { ipcMain } from 'electron'

import { IPC_CHANNELS } from '@shared/ipc-channels'
import type { RendererErrorReport } from '@shared/ipc-errors'

import { logger } from '../logger'

import { registerVersionHandshake } from './version-handshake'

export function registerIpcHandlers(): void {
  registerVersionHandshake()
  ipcMain.handle(IPC_CHANNELS.LOG_RENDERER_ERROR, (_e, report: RendererErrorReport): void => {
    logger.error('renderer error', report)
  })
}
