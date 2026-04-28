import path from 'node:path'

import { BrowserWindow, screen } from 'electron'

import { logger } from './logger'

export function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    center: true,
    backgroundColor: '#0d0d0f',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#131316', symbolColor: '#a8a8b8', height: 38 },
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.join(__dirname, '../preload/index.js'),
    },
  })

  screen.on('display-metrics-changed', (_e, display, changed) => {
    // Stage 01: log only; do not relocate. Brief edge case (multi-monitor DPI).
    logger.info('display-metrics-changed', { display: display.id, changed })
  })

  win.on('close', (e) => {
    const quitting =
      (global as { __terminusQuitting?: boolean }).__terminusQuitting === true
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}
