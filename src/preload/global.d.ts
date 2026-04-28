import type { VersionHandshakeResponse } from '@shared/ipc-channels'
import type { RendererErrorReport } from '@shared/ipc-errors'

declare global {
  // Keep in sync with bridge in src/preload/index.ts
  interface Window {
    terminus: {
      handshake(): Promise<VersionHandshakeResponse>
      logRendererError(report: RendererErrorReport): Promise<void>
    }
  }
}

export {}
