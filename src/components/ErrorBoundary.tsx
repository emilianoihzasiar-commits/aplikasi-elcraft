import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi gangguan tak terduga pada tampilan aplikasi.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('App ErrorBoundary caught error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen min-h-dvh bg-[#E3DEDB] text-[#4D2F2D] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FAF7F5] border border-[#D7CEC9] rounded-2xl p-6 sm:p-8 shadow-xl space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#B83B44]/12 text-[#B83B44] flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-[#4D2F2D]">Aplikasi mengalami kendala</h1>
            <p className="text-xs sm:text-sm text-[#6D5854] leading-relaxed">
              Jangan khawatir, data Anda tetap aman. Silakan muat ulang halaman untuk melanjutkan
              pemakaian.
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl bg-[#F2B6C0] hover:bg-[#E89EA9] text-[#3B2321] text-sm font-bold cursor-pointer transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Muat Ulang Aplikasi</span>
          </button>
        </div>
      </div>
    );
  }
}
