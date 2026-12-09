import { Component, type ReactNode } from "react";
import "./ErrorBoundary.css";

interface ErrorBoundaryProps {
  onBack: () => void;
  children: ReactNode;
}

/** Catches a failed page load or render (e.g. the map chunk is offline, no WebGL) instead of a blank screen. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app-loading" role="alert">
        <p>The route analysis could not be shown. Check your connection and try again.</p>
        <button type="button" onClick={this.props.onBack}>
          Back to the trip planner
        </button>
      </div>
    );
  }
}
