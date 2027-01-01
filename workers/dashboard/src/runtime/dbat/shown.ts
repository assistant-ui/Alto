// Which of this page's app frames only show a file (a picture of it, or a file another app shows): launch() says so of
// each frame it runs. This host's broker asks before it hands a frame its app's token (the dashboard Worker's DBAT broker,
// kindOf), and the token of one that only shows says so itself, so the cloud holds every call made with it to reading,
// whatever the frame's page sends.
import type { ScreenFrame } from "../../../../../packages/protocol/src/screen-calls";

const running = new Map<HTMLIFrameElement, { shows: boolean; screen?: Promise<ScreenFrame> }>();

declare global {
  interface Window {
    dbatCapOf?: typeof capOfWindow;
    dbatScreenOf?: typeof screenOfWindow;
  }
}

/** `iframe` runs an app from now on, until what this answers is called: `shows`, only to show a file. */
export function frameShows(iframe: HTMLIFrameElement, shows: boolean, screen?: Promise<ScreenFrame>): () => void {
  running.set(iframe, { shows, screen });
  return () => void running.delete(iframe);
}

/**
 * The cap of a token for the window `asks`: null for an app's own frame; "viewer" for one that only shows a file, and
 * for any other window, which launch() doesn't run (a frame inside one of them, say).
 */
export function capOfWindow(asks: unknown): "viewer" | null {
  for (const [iframe, { shows }] of running) if (iframe.contentWindow === asks) return shows ? "viewer" : null;
  return "viewer";
}
// The broker, a page of this origin in a frame here, calls it with each window it is about to hand a token.
window.dbatCapOf = capOfWindow;
window.dbatScreenOf = screenOfWindow;

/** The view or locked screen the window `source` is in, if any. Other hosts' brokers get it from this page too (remote.ts). */
export function screenOfWindow(source: Window): Promise<ScreenFrame> | undefined {
  // A child of a screen belongs to the same launch.
  while (source.parent && source.parent !== window && source.parent !== source) source = source.parent;
  for (const [iframe, frame] of running) if (iframe.contentWindow === source) return frame.screen;
  // A window that no running frame holds (one that an app opened, say) can't tell whose it is: no token.
  throw new Error("no frame");
}
