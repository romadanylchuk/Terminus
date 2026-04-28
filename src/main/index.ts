import './error-handler' // MUST be first import — registers handlers at module load
import path from 'node:path'

import { app, dialog } from 'electron'

// userData → %LOCALAPPDATA%\Terminus. setPath runs before any dynamic import so
// that logger and store (which read userData at module scope / boot()) get the
// correct root. Dev and packaged builds share this root — a developer footgun
// when both run simultaneously, but no lockfile in v1.
app.setPath('userData', path.join(app.getPath('appData'), '..', 'Local', 'Terminus'))

async function main(): Promise<void> {
  // Dynamic imports to defer module evaluation until AFTER setPath.
  const { logger } = await import('./logger')
  const { Store } = await import('./store')
  const { registerIpcHandlers } = await import('./ipc')
  const { createWindow } = await import('./window')
  const { createTray, destroyTray } = await import('./tray')

  // Single-instance lock — prevents two instances racing the same userData root
  // (corruption risk for sessions.json rotation).
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    // future: focus existing window; no-op in Stage 01
  })

  const bootResult = Store.boot()
  logger.info('store boot', { result: bootResult })

  await app.whenReady()

  if (!bootResult.ok) {
    dialog.showMessageBoxSync({
      type: 'warning',
      buttons: ['Continue'],
      title: 'Terminus',
      message: 'Terminus recovered from a backup. Some recent changes may have been lost.',
      detail: bootResult.details.join('\n'),
    })
  }

  registerIpcHandlers()
  const win = createWindow()
  createTray(() => win)

  app.on('window-all-closed', () => {
    // keep app alive in tray; do not quit on window close
  })

  app.on('before-quit', () => {
    ;(global as { __terminusQuitting?: boolean }).__terminusQuitting = true
    destroyTray()
  })
}

void main()
