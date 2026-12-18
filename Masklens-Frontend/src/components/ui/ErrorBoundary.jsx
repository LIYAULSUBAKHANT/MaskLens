import React from 'react';
import { MaskLensLogo } from '../Icons';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorCode: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorCode: error?.name ? String(error.name) : 'RenderError',
    };
  }

  componentDidCatch(error) {
    // Log only safe error metadata; never dump props, state, tokens, or potential customer data.
    const safeName = error?.name || 'Error';
    const safeMsg = typeof error?.message === 'string' ? error.message.slice(0, 160) : 'Unexpected UI failure';
    console.error(`[MaskLens] UI ErrorBoundary caught ${safeName}: ${safeMsg}`);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorCode: '' });
  };

  handleReturnHome = () => {
    this.setState({ hasError: false, errorCode: '' });
    if (window.location.pathname !== '/overview') {
      window.location.assign('/overview');
    } else {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          background: '#F4F7FB',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <div
          className="bx"
          style={{
            maxWidth: 480,
            width: '100%',
            padding: '28px 30px',
            borderTop: '4px solid #2457D6',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <MaskLensLogo size={26} />
            <span style={{ fontSize: 18, fontWeight: 700, color: '#0F1B33' }}>MaskLens</span>
          </div>
          <h1 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 700, color: '#0F1B33' }}>
            Unable to render this view
          </h1>
          <p style={{ margin: '0 0 18px', fontSize: 13.5, color: '#5F6B7E', lineHeight: 1.55 }}>
            A client-side rendering issue occurred ({this.state.errorCode}). Your session controls and backend
            security boundaries remain intact.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn pri" onClick={this.handleReset}>
              Try again
            </button>
            <button type="button" className="btn sec" onClick={this.handleReturnHome}>
              Return to Overview
            </button>
          </div>
        </div>
      </div>
    );
  }
}
