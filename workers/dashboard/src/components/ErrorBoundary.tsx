import { Component, Suspense, useEffect, type ReactNode } from "react";
import { isStaleChunk } from "../lib/chunk-retry";
import { CHUNK_FAILED, notice } from "../lib/stale-chunks";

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
    // A lazy part whose chunk failed to load: lib/stale-chunks.ts files it if it should be; the fallback says so.
    if (isStaleChunk(error)) return;
    reportError(error);
  }

  reset = () => this.setState({ error: undefined, failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.state.error, this.reset) : this.props.children;
  }
}

/** An error as plain text, whatever was thrown. */
export const errorText = (error: unknown) => (isStaleChunk(error) ? CHUNK_FAILED : error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown error");

function OfferReload({ onFail }: { onFail?: () => void }) {
  useEffect(() => {
    notice();
    onFail?.();
  }, []);
  return null;
}

/**
 * A part of the shell whose code comes when it is first shown: nothing until then, or `loading`. When that code doesn't load, the
 * rest of the shell runs on, and the person, who asked for the part, is offered a reload; not for one in the
 * `background`, which nobody asked for. `onFail` then puts away what opened it. Any other failure is the boundary's above.
 */
export function LazyPart({ background, loading = null, onFail, children }: { background?: boolean; loading?: ReactNode; onFail?: () => void; children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={(error) => {
        if (!isStaleChunk(error)) throw error;
        return background ? null : <OfferReload onFail={onFail} />;
      }}
    >
      <Suspense fallback={loading}>{children}</Suspense>
    </ErrorBoundary>
  );
}
