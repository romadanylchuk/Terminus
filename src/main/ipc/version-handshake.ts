import { ipcMain } from 'electron'

import { APP_VERSION } from '@shared/app-version'
import { IPC_CHANNELS, type VersionHandshakeResponse } from '@shared/ipc-channels'

export function registerVersionHandshake(): void {
  ipcMain.handle(
    IPC_CHANNELS.VERSION_HANDSHAKE,
    (): VersionHandshakeResponse => ({ appVersion: APP_VERSION }),
  )
}
