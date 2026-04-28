import React from 'react'

interface State {
  hasError: boolean
}

// Not mounted in Stage 01. Stage 02 wires this around each xterm pane.
export class PaneBoundary extends React.Component<React.PropsWithChildren, State> {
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
      return <div>Restart this pane</div>
    }
    return this.props.children
  }
}
