// Safari's way to alto dev, and only Safari's: a workaround, kept apart so nothing else depends on it.
//
// Why it exists: the shell's dev page (/dev/run) is https, and Safari refuses (or upgrades to https) its fetches to
// http://127.0.0.1, as mixed content, where Chrome and Firefox treat this computer as secure and let them through. So
// in Safari, after a click, the page opens this page as a small window of its own at
// http://127.0.0.1:<port>/safari-bridge#<key> (workers/dashboard/src/developer/dev-safari-bridge.ts). A window is a page of
// its own, not mixed content: it reads alto dev's builds from its own origin, as the page would, and posts each one to
// its opener. Its key comes in its #fragment, which never reaches a server; it tells only an allowed shell origin, and
// only its opener, and takes the shell's connect only with the same key.
//
// What would let us delete it: Safari letting an https page fetch http://127.0.0.1 (as Chrome does, behind its local
// network prompt), or alto dev serving https with a certificate this computer trusts.
import crypto from "node:crypto";

/** Where alto dev serves the bridge. */
export const SAFARI_BRIDGE_PATH = "/safari-bridge";

const SCRIPT = `
const ORIGINS = __ORIGINS__;
const key = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
const opener = window.opener;
const status = document.getElementById("status");
const say = (text) => (status.textContent = text);
let shell;
const post = (msg, transfer) => shell && opener && !opener.closed && opener.postMessage({ ...msg, key }, shell, transfer ?? []);
if (!opener || !key) say("Open the link alto dev printed. This window opens from it.");
else for (const origin of ORIGINS) opener.postMessage({ type: "alto-dev:hello", key }, origin);
addEventListener("message", (e) => {
  if (shell || e.source !== opener || !ORIGINS.includes(e.origin) || e.data?.key !== key || e.data.type !== "alto-dev:connect") return;
  shell = e.origin;
  void run();
});
addEventListener("pagehide", () => post({ type: "alto-dev:closed" }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function run() {
  let last;
  for (;;) {
    let res;
    try {
      res = await fetch("/events", { headers: { authorization: "Bearer " + key }, cache: "no-store" });
    } catch {
      res = undefined;
    }
    if (res?.status === 401) {
      say("This alto dev runs with another link.");
      return post({ type: "alto-dev:refused" });
    }
    if (res?.ok && res.body) {
      say("Connected. Keep this window open: it brings alto dev's builds to Alto.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          text += value;
          let at;
          while ((at = text.indexOf("\\n\\n")) >= 0) {
            const event = text.slice(0, at);
            text = text.slice(at + 2);
            const data = event.split("\\n").find((l) => l.startsWith("data: "));
            if (!data) continue;
            const said = JSON.parse(data.slice(6));
            if (said.error) post({ type: "alto-dev:error", message: said.error });
            else if (said.hash === last) post({ type: "alto-dev:recovered" });
            if (!said.hash) continue;
            post({ type: "alto-dev:running" });
            if (said.hash === last) continue;
            const got = await fetch("/bundle.wbn", { headers: { authorization: "Bearer " + key }, cache: "no-store" });
            if (!got.ok) continue;
            const bytes = await got.arrayBuffer();
            last = said.hash;
            post({ type: "alto-dev:build", hash: said.hash, bytes }, [bytes]);
          }
        }
      } catch {
        // The stream broke: alto dev stopped.
      }
    }
    say("alto dev stopped. This window picks up again when it runs.");
    post({ type: "alto-dev:stopped" });
    await wait(2000);
  }
}
`;

/** Answers GET /safari-bridge: the page, which may post to the shell origins `origins` only. */
export function serveSafariBridge(res, origins) {
  const script = SCRIPT.replace("__ORIGINS__", JSON.stringify(origins));
  const hash = crypto.createHash("sha256").update(script).digest("base64");
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // No Cross-Origin-Opener-Policy: the page must keep its opener.
    "content-security-policy": `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  });
  res.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>alto dev</title>` +
      `<style>body{font:14px/1.4 system-ui,sans-serif;margin:16px;color:#222;background:#fff}@media(prefers-color-scheme:dark){body{color:#eee;background:#1c1c1e}}</style>` +
      `<p><b>alto dev</b></p><p id="status">Connecting…</p><script>${script}</script>`,
  );
}
