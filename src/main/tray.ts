/// <reference types="electron-vite/node" />
import { BrowserWindow, Menu, Tray, app, nativeImage } from 'electron'

import iconUrl from '../../resources/icons/icon.ico?asset'

let tray: Tray | null = null

export function createTray(getWindow: () => BrowserWindow | null): Tray {
  try {
    tray = new Tray(nativeImage.createFromPath(iconUrl))
    tray.setToolTip('Terminus')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show Terminus', click: () => getWindow()?.show() },
        { type: 'separator' },
        {
          label: 'Quit',
          click: () => {
            destroyTray()
            app.quit()
          },
        },
      ]),
    )
    return tray
  } catch {
    // brief edge case: tray icon fails to load — log and proceed without tray
    // TODO(stage-XX): surface a startup error
    return null as unknown as Tray
  }
}

export function destroyTray(): void {
  if (tray) {
    tray.destroy()
    tray = null
  }
}
