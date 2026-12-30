// Safari's way to alto dev, and only Safari's: a workaround, kept apart so the dev page's own way (dev-server.ts
// connectDevServer, a straight fetch) knows nothing of it. dev-run.ts loads this module only once that fetch was
// blocked.
//
// Why it exists: the dev page is https, and Safari refuses (or upgrades to https) its fetches to http://127.0.0.1 as
// mixed content. So after a click (a browser opens a window only for one) the page opens alto dev's bridge as a small
// window of its own, http://127.0.0.1:<port>/safari-bridge#<key> (packages/cli/dev/safari-bridge.mjs). Being a page of
// its own, it reads the builds from its own origin and posts each one here. A message counts only from that window,
// from exactly http://127.0.0.1:<port>, with the link's key; each build is then checked as any other (dev-run.ts).
//
// What would let us delete it: Safari letting an https page fetch http://127.0.0.1 (as Chrome does, behind its local
// network prompt), or alto dev serving https with a certificate this computer trusts.
import type { DevEvent, DevLink, DevTransport } from "./dev-server";

/** What the page says before the click, and on its button. */
export const SAFARI_ASK = {
  heading: "Connect to alto dev",
  text: "Safari doesn't let a page reach alto dev on this computer directly. Connect opens a small alto dev window that brings each build here: keep it open while you work.",
  button: "Connect to alto dev",
};

/** How long alto dev's bridge has to say hello once its window opens. */
const HELLO_MS = 10_000;

/** Opens the bridge. Call it from the click itself. The window is named for the port, so connecting again reuses it. */
export function connectSafariBridge(link: DevLink, emit: (e: DevEvent) => void): DevTransport {
  const origin = `http://127.0.0.1:${link.port}`;
  const win = window.open(`${origin}/safari-bridge#${link.key}`, `alto-dev-${link.port}`, "popup,width=380,height=200");
  if (!win) {
    emit({ type: "stopped", again: true, message: "Safari blocked Alto's window to alto dev. Allow pop-ups for this site, then connect again." });
    return { stop() {} };
  }
  let hello = false;
  const onMessage = (e: MessageEvent) => {
    const data = e.data as { type?: unknown; key?: unknown; bytes?: unknown; message?: unknown } | null;
    if (e.origin !== origin || e.source !== win || !data || data.key !== link.key) return;
    switch (data.type) {
      case "alto-dev:hello":
        hello = true;
        return win.postMessage({ type: "alto-dev:connect", key: link.key }, origin);
      case "alto-dev:running":
        return emit({ type: "running" });
      case "alto-dev:build":
        if (data.bytes instanceof ArrayBuffer) emit({ type: "build", bytes: data.bytes });
        return;
      case "alto-dev:error":
        return emit({ type: "failed", message: String(data.message) });
      case "alto-dev:recovered":
        return emit({ type: "recovered" });
      case "alto-dev:stopped":
        return emit({ type: "stopped" });
      case "alto-dev:refused":
        stop();
        return emit({ type: "refused" });
      case "alto-dev:closed":
        return closed();
    }
  };
  const closed = () => {
    stop();
    emit(hello ? { type: "stopped", again: true, message: "The alto dev window closed, so new builds don't come here." } : { type: "unreachable" });
  };
  addEventListener("message", onMessage);
  const timer = setTimeout(() => {
    if (hello) return;
    stop();
    win.close();
    emit({ type: "unreachable" });
  }, HELLO_MS);
  const watch = setInterval(() => win.closed && closed(), 1000);
  const stop = () => {
    removeEventListener("message", onMessage);
    clearTimeout(timer);
    clearInterval(watch);
  };
  return {
    stop() {
      stop();
      win.close();
    },
  };
}
