import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  override state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected interface error.' };
  }

  override componentDidCatch(error: Error) {
    console.error('AgentOS UI ErrorBoundary:', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-6">
            <h1 className="text-lg font-semibold text-slate-900">Something interrupted this view</h1>
            <p className="mt-2 text-sm text-slate-600">
              AgentOS caught a runtime error before data could be affected. Refresh the page or return to the Command Centre.
            </p>
            <p className="mt-3 text-xs font-mono text-slate-500 break-words">{this.state.message.slice(0, 260)}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 text-sm font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 transition-colors"
            >
              Reload AgentOS
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
