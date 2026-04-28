import { useEffect, useState } from 'react'

import { APP_VERSION } from '@shared/app-version'

type State =
  | { phase: 'boot' }
  | { phase: 'ok'; version: string }
  | { phase: 'mismatch' }
  | { phase: 'error'; msg: string }

export function BootScreen(): JSX.Element {
  const [s, setS] = useState<State>({ phase: 'boot' })

  useEffect(() => {
    window.terminus
      .handshake()
      .then(({ appVersion }) => {
        if (appVersion !== APP_VERSION) {
          // APP_VERSION_MISMATCH: hot-reload bundle race in dev — trigger reload
          setS({ phase: 'mismatch' })
          window.location.reload()
          return
        }
        setS({ phase: 'ok', version: appVersion })
      })
      .catch((e: unknown) => setS({ phase: 'error', msg: String(e) }))
  }, [])

  if (s.phase === 'ok') return <div className="boot-screen">Terminus v{s.version} — IPC OK</div>
  if (s.phase === 'mismatch') return <div className="boot-screen">Reloading…</div>
  if (s.phase === 'error') return <div className="boot-screen">IPC error: {s.msg}</div>
  return <div className="boot-screen">Booting…</div>
}
