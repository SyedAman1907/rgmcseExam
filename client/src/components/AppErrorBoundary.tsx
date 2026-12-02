import { Component, ReactNode } from 'react';
import { RefreshCw, Home, AlertTriangle } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  message: string;
}

function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError') ||
    msg.includes('Expected a JavaScript module script')
  );
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    isChunkError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const chunkErr = isDynamicImportError(error);
    return {
      hasError: true,
      isChunkError: chunkErr,
      message: error instanceof Error ? error.message : 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: unknown) {
    if (isDynamicImportError(error)) {
      const lastReload = Number(sessionStorage.getItem('examseat_chunk_reload') || '0');
      if (Date.now() - lastReload > 15_000) {
        sessionStorage.setItem('examseat_chunk_reload', String(Date.now()));
        window.location.reload();
      }
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-primary)] text-[var(--text-primary)]">
        <div className="max-w-md w-full rounded-[22px] border border-[var(--border-color)] bg-[var(--bg-secondary)] p-6 shadow-sm text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--selected-bg)] text-[var(--accent-primary)] flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">
            {this.state.isChunkError
              ? "We're updating ExamSeat AI. Please reload to continue."
              : 'Something went wrong while loading this view.'}
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            {this.state.isChunkError
              ? 'A newer version of ExamSeat AI was deployed. Reloading will fetch the latest modules.'
              : this.state.message}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('examseat_chunk_reload');
                window.location.reload();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload Application
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
              className="min-h-[44px] px-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Home className="w-3.5 h-3.5" />
              Return to Home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
