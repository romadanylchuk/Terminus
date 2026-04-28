import React from 'react'

interface State {
  hasError: boolean
}

export class LayoutRegionBoundary extends React.Component<React.PropsWithChildren, State> {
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
      return <div className="boot-screen">Region failed. Try reloading.</div>
    }
    return this.props.children
  }
}
