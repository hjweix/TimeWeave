import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "./Button";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short description of the area that failed, shown to the user. */
  label?: string;
  /**
   * Rendered instead of the default message when the caller needs to keep
   * its own navigation available. The boundary itself does not render
   * anything in this case.
   */
  fallback?: ReactNode;
  /** Called whenever an error is caught. Used for logging and tests. */
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches render errors so one broken view cannot blank the whole app.
 *
 * The boundary never writes to or deletes user data: a failed render leaves
 * the database untouched, and recovery is limited to re-rendering the
 * subtree (or reloading the window when there is nothing left to re-render).
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the original error and component stack in the console so the
    // failure is diagnosable even though the UI only shows a summary.
    console.error("TimeWeave caught a render error", error, info);
    this.props.onError?.(error, info);
  }

  private handleReload = () => {
    this.setState({ error: null });
    window.location.reload();
  };

  private handleRetry = () => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;

    return (
      <div
        role="alert"
        className="flex min-h-40 flex-col items-center justify-center gap-3 px-6 py-8 text-center"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-danger/10 text-danger">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-sm font-medium text-ink">
          {this.props.label ? `${this.props.label}出现异常` : "页面出现异常"}
        </p>
        <p className="max-w-sm text-xs text-ink-muted">
          你的数据已经安全保存在本机。可以重新载入这一部分，或重新载入整个应用。
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={this.handleRetry}>
            重试这一部分
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={this.handleReload}>
            重新载入应用
          </Button>
        </div>
      </div>
    );
  }
}
