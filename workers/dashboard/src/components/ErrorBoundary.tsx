import { Component, type ReactNode } from "react";
import { handleStaleChunk } from "../lib/stale-chunks";

/**
 * Keeps one part of the shell's failure to itself: a render that throws shows `fallback` instead of taking the whole
 * shell down, and goes to the shell's error reports (error-filing.ts watchShellErrors hears it as uncaught).
 */
export class ErrorBoundary extends Component<
  {
    fallback: (error: unknown, reset: () => void) => ReactNode;
    children: ReactNode;
    /** A failure shown here clears when this changes (the page's path): what is mounted stays mounted otherwise. */
    resetOn?: unknown;
  },
  { error: unknown; failed: boolean }
> {
  state = { error: undefined as unknown, failed: false };

  componentDidUpdate(prev: { resetOn?: unknown }) {
    if (this.state.failed && prev.resetOn !== this.props.resetOn) this.reset();
  }

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown) {
    // A lazy part whose chunk failed to load: lib/stale-chunks.ts reloads, offers a reload, or files it.
    if (handleStaleChunk(error)) return;
    reportError(error);
  }

  reset = () => this.setState({ error: undefined, failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.state.error, this.reset) : this.props.children;
  }
}

/** An error as plain text, whatever was thrown. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown error");
