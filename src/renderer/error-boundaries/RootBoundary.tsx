import React from 'react'

interface State {
  hasError: boolean
}

export class RootBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, _info: React.ErrorInfo): void {
    void window.terminus.logRendererError({
      message: error.message,
      stack: error.stack,
      source: 'react-boundary',
      timestamp: new Date().toISOString(),
    })
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            height: '100vh',
            background: '#0d0d0f',
            color: '#f0f0f2',
          }}
        >
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      )
    }
    return this.props.children
  }
}
