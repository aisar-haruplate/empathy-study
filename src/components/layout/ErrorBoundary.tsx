import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary caught error]:', error, errorInfo);
  }

  public handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[300px] flex items-center justify-center p-6 border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] m-4">
          <div className="max-w-md text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-[#FDF4F3] text-[#D97A75] border border-[#E89994] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="font-heading text-xl font-bold text-[#292524] tracking-[-0.02em]">
              {this.props.fallbackTitle || 'A rendering error occurred'}
            </h3>
            <p className="text-base leading-[1.65] text-[#57534E] font-mono border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] p-4 rounded-2xl text-left overflow-x-auto max-h-36">
              {this.state.error?.message || 'Unknown render error'}
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="border-0 inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full font-heading text-sm font-bold bg-[#F6BEBA] hover:bg-[#E89994] text-[#292524] cursor-pointer transition-all active:scale-95 shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reload Application</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
