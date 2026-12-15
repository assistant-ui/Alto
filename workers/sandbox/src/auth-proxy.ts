// appOS's auth proxy: a page on its own fixed origin (config.ts AUTH_PROXY_URL, appos-auth.apps.auiusercontent.com)
// that an app frames to sign in to its developer's service. It
// speaks for an app only after checking the app's proof against the origin the browser reports (provesOrigin), so a
// developer trusts this page's word "verified app <did> asks" and nothing the host says.
//
//   app   -> proxy  appos-auth:connect { did, chain, provider, label? } [port]   from the frame's direct parent only;
//                    label (up to 40 characters, "Connect Google") is the button's words, beside the provider's host
//   proxy -> app    (port) refused { reason } | ready | signed-in { result } | rejected | blocked (no popup: the
//                    browser blocked it; the app may sign in by redirect instead, liveWorker.oauth)
//   proxy -> popup  appos-auth:request { did }            once the popup says appos-auth:ready, to its origin only
//   popup -> proxy  appos-auth:result { did, result? , error? }   from that popup and origin only
//
// The button opens the popup straight from the click, with nothing awaited in between, so browsers allow it. The popup
// is the developer's page: it shows its own consent naming the app, runs the code flow with PKCE, and posts the result
// back here, never through a URL the host sees.
import { provesOrigin } from "../../dashboard/src/lib/swbn/identity.ts";
import { LOCAL_HTTP_HOSTS } from "./config.ts";

/**
 * The sandboxes whose origins this proxy accepts as apps': the hosted one, and on a local proxy (the sign-in example's,
 * `pnpm sandbox`'s) the local sandbox too. The hosted proxy never takes a localhost origin for an app.
 */
const local = LOCAL_HTTP_HOSTS.includes(location.hostname) || location.hostname.endsWith(".localhost");
const SANDBOXES = ["https://{key}.apps.auiusercontent.com", ...(local ? ["http://{key}.localhost:10032"] : [])];

const button = document.getElementById("signin") as HTMLButtonElement;
const say = (text: string) => (document.getElementById("status")!.textContent = text);

interface App {
  did: string;
  origin: string;
  port: MessagePort;
  provider: URL;
}
let app: App | undefined;

/** A sign-in page: https, or http on localhost or 127.0.0.1 for dev; no credentials or fragment. */
function providerUrl(raw: unknown): URL | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const u = new URL(raw);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return undefined;
    if (u.username || u.password || u.hash) return undefined;
    return u;
  } catch {
    return undefined;
  }
}

addEventListener("message", async (e) => {
  // One app per frame: the page right around this frame, nobody else.
  if (app || e.source !== window.parent || e.source === window) return;
  const d = e.data as { type?: unknown; did?: unknown; chain?: unknown; provider?: unknown; label?: unknown } | null;
  const port = e.ports[0];
  if (d?.type !== "appos-auth:connect" || !port) return;
  const provider = providerUrl(d.provider);
  if (!provider) {
    port.postMessage({ type: "refused", reason: "The sign-in page must be https (or http on localhost or 127.0.0.1), with no credentials or fragment." });
    return;
  }
  if (!(await provesOrigin(e.origin, { did: d.did, chain: d.chain }, SANDBOXES))) {
    say(`Refused: ${e.origin} doesn't prove it is ${String(d.did)}.`);
    document.body.dataset.state = "refused";
    port.postMessage({ type: "refused", reason: `${e.origin} doesn't prove it is ${String(d.did)}.` });
    return;
  }
  app = { did: d.did as string, origin: e.origin, port, provider };
  const label = typeof d.label === "string" ? d.label.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  button.textContent = label || `Sign in with ${provider.host}`;
  button.hidden = false;
  document.body.dataset.state = "verified";
  // The page it opens, always named: the app picks the words, never where they go.
  say(label ? `via ${provider.host}` : "");
  port.postMessage({ type: "ready" });
});

button.addEventListener("click", () => {
  if (!app) return;
  const { did, port, provider } = app;
  // Straight from the click: no await before window.open.
  const popup = window.open(provider.href, "_blank", "popup,width=520,height=680");
  if (!popup) {
    say("The browser blocked the sign-in window.");
    port.postMessage({ type: "blocked" });
    return;
  }
  say("Finish signing in in the window that opened.");
  const onMessage = (e: MessageEvent) => {
    if (e.source !== popup || e.origin !== provider.origin) return;
    const d = e.data as { type?: unknown; did?: unknown; result?: unknown; error?: unknown } | null;
    if (d?.type === "appos-auth:ready") {
      popup.postMessage({ type: "appos-auth:request", did }, provider.origin);
    } else if (d?.type === "appos-auth:result" && d.did === did) {
      removeEventListener("message", onMessage);
      if (d.error) {
        say("Sign-in didn't finish. Try again.");
        port.postMessage({ type: "rejected" });
      } else {
        say("Signed in.");
        port.postMessage({ type: "signed-in", result: d.result });
      }
    }
  };
  addEventListener("message", onMessage);
});
