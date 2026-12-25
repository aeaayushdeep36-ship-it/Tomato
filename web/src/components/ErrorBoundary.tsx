import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error ? error.message : 'Unexpected render error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Tomato Live ErrorBoundary]', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        className="tl-container"
        style={{ padding: '48px 20px', position: 'relative', zIndex: 1 }}
      >
        <section
          role="alert"
          className="tl-card"
          style={{
            maxWidth: '580px',
            margin: '0 auto',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={22} color="#C93118" aria-hidden="true" />
            <h1
              className="tl-display"
              style={{ margin: 0, fontSize: '24px', fontWeight: 900 }}
            >
              Dispatch View Interrupted
            </h1>
          </div>

          <p style={{ margin: 0, fontSize: '14px', color: '#3B2E26', lineHeight: 1.55 }}>
            A runtime rendering error interrupted this screen. You can reset back
            to the storefront and place or inspect orders without refreshing the
            entire tab.
          </p>

          <div
            className="tl-mono"
            style={{
              padding: '10px 12px',
              backgroundColor: '#FAF5EC',
              border: '1.5px solid #C93118',
              color: '#C93118',
              fontSize: '12px',
              overflowWrap: 'anywhere',
            }}
          >
            {this.state.errorMessage || 'Unknown rendering error'}
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="tl-btn tl-btn-primary"
              onClick={this.handleReset}
            >
              <RotateCcw size={15} aria-hidden="true" />
              Return to Storefront
            </button>
          </div>
        </section>
      </main>
    );
  }
}
