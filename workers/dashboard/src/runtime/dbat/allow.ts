import { useLayoutEffect, useSyncExternalStore, createElement } from "react";
import { remoteBroker, currentAllow, onAllow, allowNotNow } from "./remote";

/** Whether a host's broker waits for its Allow tap: Layout steps Settings aside meanwhile, as a modal keeps the tap out. */
export function useAllowWanted(): boolean {
  return useAllowing() !== undefined;
}
/** The host whose broker waits for its Allow tap, if any. */
function useAllowing(): { host: string } | undefined {
  return useSyncExternalStore(onAllow, currentAllow);
}
const FRAME_HIDDEN = "position:fixed;width:0;height:0;border:0;visibility:hidden";
const browserName = () => (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Android/.test(navigator.userAgent) ? "Safari" : "Your browser");

/**
 * "Safari needs your OK for Alto to reach home.example.com.": a strip at the foot of the page, never in an app's area,
 * since reaching a host is the shell's business, not any app's. A host's broker waits for a tap for storage access (only
 * where the browser wants one, once per browser and host: after it, its refresh cookie carries on), and only a tap in
 * its own frame counts. That frame draws what it likes, so it is never in one of Alto's dialogs, where it would pass for
 * Alto's: it lies below Alto's words, across the page, under a line that says whose it is. Not now hides both; the app's
 * ask then times out as it would.
 */
export function AllowSheet() {
  const want = useAllowing();
  useLayoutEffect(() => {
    const frame = want && remoteBroker(want.host)?.frame;
    if (!frame) return;
    frame.style.cssText = `position:fixed;left:0;right:0;bottom:0;width:100%;height:${ALLOW_FRAME_PX}px;border:0;z-index:2147483647;background:Canvas;color-scheme:light dark`;
    return () => void (frame.style.cssText = FRAME_HIDDEN);
  }, [want]);
  if (!want) return null;
  const host = new URL(want.host).host;
  return createElement(
    "div",
    { className: "allow-sheet fixed inset-x-0 z-2147483646 border-t border-t-line bg-background text-ui leading-ui", role: "region", "aria-label": `Allow ${host}`, style: { bottom: ALLOW_FRAME_PX } },
    createElement(
      "div",
      { className: "flex items-center gap-3 py-2 px-4" },
      createElement("p", { className: "m-0 flex-1 min-w-0 wrap-anywhere" }, `${browserName()} needs your OK for Alto to reach ${host}.`),
      createElement("button", { type: "button", className: "secondary", onClick: allowNotNow }, "Not now"),
    ),
    createElement("p", { className: "m-0 py-1 px-4 border-t border-t-line text-muted-foreground wrap-anywhere" }, `Below is a page of ${host}, not Alto's:`),
  );
}
/** The height of a host's own page in AllowSheet. */
const ALLOW_FRAME_PX = 64;
