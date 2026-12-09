// @ts-nocheck
import React from 'react';

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, {hasError: boolean, error: any}> {
  state = { hasError: false, error: null };

  constructor(props: any) {
    super(props);
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("Error caught by boundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 text-red-700 bg-red-50 border border-red-200 rounded-xl m-4 dark:text-red-300 dark:bg-red-950/40 dark:border-red-800 space-y-3">
          <h2 className="font-bold text-lg">Terjadi Kesalahan</h2>
          <pre className="text-xs overflow-auto p-3 bg-white dark:bg-neutral-900 rounded border border-red-100 dark:border-red-800 text-neutral-900 dark:text-neutral-100">{this.state.error?.toString()}</pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
          >
            Muat Ulang Halaman
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
