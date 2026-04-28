import { createRoot } from 'react-dom/client'

import { BootScreen } from './BootScreen'
import { LayoutRegionBoundary } from './error-boundaries/LayoutRegionBoundary'
import { RootBoundary } from './error-boundaries/RootBoundary'

window.addEventListener('error', (ev) => {
  void window.terminus.logRendererError({
    message: String(ev.error ?? ev.message),
    source: 'window-error',
    timestamp: new Date().toISOString(),
  })
})

window.addEventListener('unhandledrejection', (ev) => {
  void window.terminus.logRendererError({
    message: String(ev.reason),
    source: 'unhandled-rejection',
    timestamp: new Date().toISOString(),
  })
})

createRoot(document.getElementById('root')!).render(
  <RootBoundary>
    <header className="titlebar-drag" />
    <LayoutRegionBoundary>
      <BootScreen />
    </LayoutRegionBoundary>
  </RootBoundary>,
)
