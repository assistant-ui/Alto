import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { isStaleChunk } from "../lib/chunk-retry";
import { fileShellError } from "../lib/error-filing";
import { CHUNK_FAILED, CHUNK_GONE, OPEN_CURRENT, chunkGone, notice, noticeAway, offerCurrent, openCurrent } from "../lib/stale-chunks";
import { reportMessage, type PartName } from "../platform/telemetry/error-reports";
import { keepsFocus } from "../runtime/sandbox/frame-focus";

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
    /** Hears the failure once it is out of the page, in place of the reports. */
    onError?: (error: unknown) => void;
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
    if (this.props.onError) return this.props.onError(error);
    // A lazy part whose chunk failed to load: lib/stale-chunks.ts files it if it should be; the fallback says so.
    if (isStaleChunk(error)) return;
    reportError(error);
  }

  reset = () => this.setState({ error: undefined, failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.state.error, this.reset) : this.props.children;
  }
}

/**
 * What a failure's place shows: `gone` when it is a lazy import whose file is gone, where trying again can't help, else
 * `children`. Nothing while the site is asked which it is.
 */
export function IfGone({ error, gone, children }: { error: unknown; gone: ReactNode; children: ReactNode }) {
  const [answer, setAnswer] = useState<boolean | undefined>(isStaleChunk(error) ? undefined : false);
  useEffect(() => {
    if (!isStaleChunk(error)) return setAnswer(false);
    let current = true;
    void chunkGone(error).then((is) => current && setAnswer(!!is));
    return () => {
      current = false;
    };
  }, [error]);
  return answer === undefined ? null : answer ? gone : children;
}

/** The shell's own `gone`: a sentence and its button. */
export const GONE = (
  <>
    <p>{CHUNK_GONE}</p>
    <button onClick={openCurrent}>{OPEN_CURRENT}</button>
  </>
);

/** An error as plain text, whatever was thrown. */
export const errorText = (error: unknown) => (isStaleChunk(error) ? CHUNK_FAILED : error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown error");

interface PartProps {
  /** What it is filed as when it fails: "part/<name>". */
  name: PartName;
  /** What it is called to the person as it goes. Without one it goes without a word: nobody asked for it. */
  title?: string;
  /** Has it drawn again as this changes, where it is always mounted. */
  resetOn?: unknown;
  /** What the notice's button does, where the shell can open it again. The notice goes once the part shows again. */
  again?: { label: string; run: () => void };
  /** Which one it is, where several of the name are mounted, as each open file's: its notice is its own, and goes as this one no longer shows. */
  of?: string;
  /** Whether it shows now, for one that is mounted while closed. */
  shows?: boolean;
  /** Shown until its code is here. */
  loading?: ReactNode;
  /** Puts away what opened it, and is where a question gets its no. */
  onFail?: () => void;
  children: ReactNode;
}
/** In such a part: it is drawn, so it is back. */
function Back({ notice, shows }: { notice: string; shows: boolean }) {
  useEffect(() => {
    if (shows) noticeAway(notice);
  }, [notice, shows]);
  return null;
}
/**
 * A part of the shell that goes alone: a panel, a menu, a dialog, a notice, whose code may come when it is first shown. One that
 * fails is taken away and nothing else: the open apps stay as they are, and a notice says that `title` closed. It isn't drawn again
 * by itself, so it can't fail in a loop: only as it is mounted anew, or `resetOn` changes. What the person typed in it isn't the
 * app's under it, so the keyboard goes to nobody. One whose code didn't load offers a reload (stale-chunks.ts).
 */
export function LazyPart({ name, title, resetOn, again, of, shows = true, loading = null, onFail, children }: PartProps) {
  const its = `part/${name} ${of ?? ""}`;
  useEffect(() => (of !== undefined && shows ? () => noticeAway(its) : undefined), [of, shows, its]);
  const failed = (error: unknown) => {
    keepsFocus();
    onFail?.();
    const stale = isStaleChunk(error);
    if (!stale) fileShellError(`part/${name}`, reportMessage(error));
    // Closed, as one is drawn right after it failed, nobody saw it go: the notice there is, with how it was, stays.
    if (!title || !shows) return;
    if (stale) return void offerCurrent(error);
    const words = `${title} closed because something went wrong.`;
    if (again) notice(words, again, true, its);
    else notice(words, { label: "OK", run: () => {} });
  };
  return (
    <ErrorBoundary resetOn={resetOn} fallback={() => null} onError={failed}>
      <Suspense fallback={loading}>
        {children}
        {again && <Back notice={its} shows={shows} />}
      </Suspense>
    </ErrorBoundary>
  );
}
