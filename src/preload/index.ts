import { contextBridge, ipcRenderer } from 'electron'

import { IPC_CHANNELS, type VersionHandshakeResponse } from '@shared/ipc-channels'
import type { RendererErrorReport } from '@shared/ipc-errors'

// Keep in sync with Window.terminus in src/preload/global.d.ts
const bridge = {
  handshake: (): Promise<VersionHandshakeResponse> =>
    ipcRenderer.invoke(IPC_CHANNELS.VERSION_HANDSHAKE) as Promise<VersionHandshakeResponse>,
  logRendererError: (report: RendererErrorReport): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.LOG_RENDERER_ERROR, report) as Promise<void>,
}

export type TerminusBridge = typeof bridge

contextBridge.exposeInMainWorld('terminus', bridge)
