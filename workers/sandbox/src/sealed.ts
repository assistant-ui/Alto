// A sealed copy (config.ts sealedHost): an app that reaches its own address and the page around it, and no server. A site asks for
// one with unstable_network: "none" (packages/shell/src/embed.ts). Its host name alone says so, to the sandbox's server
// (worker.ts) and to the service worker (sw.ts): both put `seal` on every answer they give there. Nothing stored decides it, since the app can
// write everything its origin stores.
//
// What holds it is the browser: `Connection-Allowlist` (https://wicg.github.io/connection-allowlists/) lets no fetch, navigation, worker, WebRTC,
// WebTransport or name lookup of the answer's page leave for another origin. A page of the address without the header would be a way out, as a page of the same origin
// can use its window: so no page there frames one (frame-src) or opens one (sandbox, without allow-popups). Cloudflare answers some paths of every
// address itself (/cdn-cgi/), without our headers. And no two open copies share an address (packages/shell/src/sealed.ts): one
// could send its own frame to such a page and the other use it.
//
// A browser that doesn't know the header lets everything through, so the boot page runs nothing before it has seen the
// browser hold it (`hold`).
import { KEEP_LABEL, PROBE_PATH, SEALED_FLAGS, WARM_PATH, originSuffix } from "./config.ts";

/** What a bundle's own headers may not say there: the browser itself connects for them, or they would loosen the seal. */
const DROPPED = ["connection-allowlist", "connection-allowlist-report-only", "link", "nel", "refresh", "report-to", "reporting-endpoints", "service-worker-allowed", "speculation-rules"];

/** `headers` of an answer on a sealed address: the bundle's or the sandbox's own, with the seal over them. */
export function seal(headers: Headers, own = false): Headers {
  if (!own) for (const name of DROPPED) headers.delete(name);
  headers.set("Connection-Allowlist", "(response-origin)");
  // A policy beside the answer's own: each holds.
  headers.append("Content-Security-Policy", `frame-src blob: data:; object-src 'none'; sandbox ${SEALED_FLAGS}`);
  headers.set("X-DNS-Prefetch-Control", "off");
  return headers;
}

/** An address of the sandbox's on another origin, which answers any page: what a sealed page must not reach. */
const elsewhere = (at: { protocol: string; hostname: string; port: string }) =>
  `${at.protocol}//${KEEP_LABEL}.${originSuffix(at.hostname)}${at.port ? `:${at.port}` : ""}${WARM_PATH}`;

/** The worker the boot page asks the same of (api.ts answers it at PROBE_PATH). */
export const PROBE = `onmessage=(e)=>fetch(e.data,{mode:"no-cors",cache:"no-store"}).then(()=>postMessage("out"),()=>postMessage("held"))`;

/**
 * What a look at the browser came to: "held", it keeps this address to itself; "open", it doesn't, or doesn't say it does; "unsure", no
 * look came off (no network, or too slow), which says nothing of the browser. Only "held" runs an app, and "unsure" is never kept.
 */
export type Hold = "held" | "open" | "unsure";

const LOOK_MS = 3000;
const within = <T>(promise: Promise<T>) => Promise.race([promise, new Promise<undefined>((r) => setTimeout(r, LOOK_MS))]);
/** Whether a request to `url` was answered; undefined when neither came in time. */
const answered = (url: string) =>
  within(
    fetch(url, { mode: "no-cors", cache: "no-store" }).then(
      () => true,
      () => false,
    ),
  );

/**
 * Whether requests from here to another origin are stopped. One fails without a network too, so the same is asked of this origin at the same
 * time: the network is there, and only the other one failed. Not answered from a cache for that reason, nor is PROBE_PATH's script.
 */
export async function stopped(): Promise<Hold> {
  const [out, here] = await Promise.all([answered(elsewhere(self.location)), answered(WARM_PATH)]);
  return out ? "open" : out === false && here ? "held" : "unsure";
}

/** The browser's own word: refusing a WebRTC connection, it reports the list it enforces, at once and without a network. */
function reported(): Promise<boolean | undefined> {
  type Report = { body?: { connection?: unknown; disposition?: unknown; allowlist?: unknown } };
  const Observer = (globalThis as { ReportingObserver?: new (cb: (reports: Report[]) => void, o: object) => { observe(): void; disconnect(): void } }).ReportingObserver;
  if (!Observer || typeof RTCPeerConnection !== "function") return Promise.resolve(false);
  return within(
    new Promise<boolean>((resolve) => {
      const observer = new Observer(
        (reports) => {
          for (const { body } of reports) {
            const list = body?.allowlist;
            if (body?.connection !== "webrtc" || body.disposition !== "enforce") continue;
            observer.disconnect();
            resolve(Array.isArray(list) && list.length === 1 && list[0] === location.origin);
            return;
          }
        },
        { types: ["connection-allowlist"], buffered: true },
      );
      observer.observe();
      try {
        new RTCPeerConnection().close();
      } catch {
        // Refused so: the report says by what.
      }
    }),
  );
}

/** Whether this browser holds this page to its address: it says so, and neither the page nor a worker of its gets out. */
export async function hold(): Promise<Hold> {
  // An address of its own each time: a browser has one request for an address wait for another that hangs.
  const worker = new Worker(`${PROBE_PATH}?${crypto.randomUUID()}`);
  try {
    const byWorker = within(
      new Promise<Hold>((resolve) => {
        worker.onmessage = (e) => resolve(e.data === "held" ? "held" : "open");
        // Its script didn't come.
        worker.onerror = () => resolve("unsure");
        worker.postMessage(elsewhere(location));
      }),
    );
    const looks = [stopped(), byWorker];
    // One that got out settles it, whatever the others are still waiting for.
    const out = new Promise<Hold>((resolve) => looks.forEach((look) => void look.then((saw) => saw === "open" && resolve(saw))));
    const all = Promise.all([reported(), ...looks]).then(([says, ...saw]): Hold => (saw.every((one) => one === "held") ? (says ? "held" : "open") : "unsure"));
    return await Promise.race([out, all]);
  } finally {
    worker.terminate();
  }
}
