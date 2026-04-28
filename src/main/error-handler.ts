import { app, dialog } from 'electron'

import { killAllSessions } from './pty'
import { Store } from './store'
import { destroyTray } from './tray'

const isDev = !!process.env.ELECTRON_RENDERER_URL
// TERMINUS_E2E=1 suppresses the crash dialog so automated tests can inspect
// log output instead. Never set this in a production package.
const isE2E = process.env.TERMINUS_E2E === '1'

async function orderlyShutdown(err: unknown): Promise<never> {
  // Dynamic import defers logger evaluation until after app.setPath('userData') has run.
  const loggerMod = await import('./logger').catch(() => null)
  loggerMod?.logger.error('uncaught in main', { err: String(err) })

  await killAllSessions(3000) // MUST resolve, never reject (named invariant)
  await Store.flush()
  destroyTray()

  if (!isE2E) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      buttons: ['Relaunch', 'Quit'],
      defaultId: 0,
      title: 'Terminus',
      message: 'Terminus hit an unexpected error.',
      detail: 'Relaunch?',
    })
    if (choice === 0) app.relaunch()
  }
  app.exit(1)
  throw new Error('unreachable')
}

function handle(err: unknown): void {
  if (isDev || isE2E) {
    console.error('[terminus] uncaught (dev/e2e):', err)
    throw err as Error
  }
  void orderlyShutdown(err)
}

process.on('uncaughtException', handle)
process.on('unhandledRejection', handle)
