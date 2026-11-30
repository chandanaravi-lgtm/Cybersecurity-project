import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '../ui/Feedback';

/** Contains a crash inside one page so navigation and the rest of the app keep working. */
export class PageErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error', error, info.componentStack); // eslint-disable-line no-console
  }

  render() {
    if (this.state.error) {
      return <ErrorState title="This page could not be displayed" message="An unexpected error occurred while showing this page. Your data is unaffected." onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}
