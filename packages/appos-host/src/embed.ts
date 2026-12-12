// Runs a signed appOS app in an iframe on the host's page, with the host as
// its shell. The same sandbox appOS uses: the bundle goes to the app's own
// origin (`{key}` = the hash of its DID), whose boot page checks every
// signature and the identity before it stores or serves a byte. The host
// then answers the app's capability calls (appos:ai, appos:permission) with
// its own services and default permissions.
//
// A host page that is itself framed (an appOS app's page, or a site inside
// another) runs the app on an origin of its own for this page, labelIn(id,
// this page's origin) (sandbox/src/frame-policy.ts and frame-policy.md), and
// answers none of its asks: appos:ai and appos:permission go up to this page's
// own parent as this page's, so appOS asks the person and meters the spend.
//
// Wire (sandbox/src/boot.ts has the boot side, src/lib/sandbox.ts appOS's):
//   boot -> host  appos:ready
//   host -> boot  appos:open { hash, ack }   the origin may hold it already
//   boot -> host  appos:need-bundle
//   host -> boot  appos:load { bundle, hash, ack }   (unsigned: appos:load-url { bundle, url, hash, ack })
//   boot -> host  appos:loaded { identity }
//   host -> boot  appos:loaded:reply         `ack`: the boot page waits for it, then navigates to the app
//   app  -> host  appos:ai [port], appos:permission { id, cap, request? }, appos:log …
//   app  -> host  appos:error-report { report }   filed to `forwardErrors`, when set (src/lib/error-reports.ts)
//   host -> frame appos:pinch-in { x, y, deltaY, deltaMode }  a trackpad pinch
//                 Chrome gave this page instead of the app (src/lib/frame-pinch.ts)
import { bundleUrlId, labelForId, labelForUrl, labelIn, parseDid } from "../../../src/lib/swbn/identity.ts";
import { isSigned, isWebBundle, parseSignedBundle, verifySignatures } from "../../../src/lib/swbn/integrity.ts";
import { readBundleMeta } from "../../../src/lib/bundle-meta.ts";
import { frameAllow, readManifest, type FramePermission } from "../../../src/lib/swbn/manifest.ts";
import { watchColorScheme, type ColorScheme, type ColorSchemePreference } from "../../../src/lib/color-scheme.ts";
import { forwardFramePinch } from "../../../src/lib/frame-pinch.ts";
import { openExternal } from "../../../src/lib/external-link.ts";
import { aiBudget, browserSpendStore, serveAiPort, type AiService, type SpendStore } from "./ai.ts";
import { DEFAULT_LIMIT, parseLimit, type SpendLimit } from "../../../src/lib/ai-spend.ts";
import { errorFiler, type ErrorDest, type ErrorReport } from "../../../src/lib/error-reports.ts";
import { withKeepalive } from "../../../src/lib/keepalive.ts";

/** The hosted sandbox: one origin per app identity. */
export const DEFAULT_SANDBOX = "https://{key}.apps.auiusercontent.com";

/** The capabilities a host can serve. */
export type Capability = "ai";
export type PermissionState = "granted" | "denied" | "prompt";
/** Default answers. Missing means "prompt". */
export type Permissions = Partial<Record<Capability, PermissionState>>;

/** What the host provides. A capability with no service is unavailable to the app. */
export interface Services {
  ai?: AiService;
}

/** The app as the host knows it once the bundle's signatures check out. */
export interface EmbeddedApp {
  /** The app's identity: the signed bundle's DID, or an unsigned bundle's URL. */
  id: string;
  /** Signed (.swbn): its keys decide what runs. Unsigned (.wbn): its URL does. */
  signed: boolean;
  name: string;
  /** data: URL, if the bundle has an icon. */
  icon?: string;
  /** The sandbox origin it runs on. */
  origin: string;
}

export interface PermissionRequest {
  capability: Capability;
  app: EmbeddedApp;
}

export class EmbedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EmbedError";
    this.code = code;
  }
}

export interface EmbedOptions {
  /**
   * The bundle: a signed .swbn (a URL or its bytes), or an unsigned .wbn at
   * a URL on this page's own origin, https or http on localhost, *.localhost or 127.0.0.1.
   */
  src: string | URL | ArrayBuffer | Uint8Array;
  services?: Services;
  permissions?: Permissions;
  /**
   * The app's daily AI spend limit in US dollars, per UTC day, as in appOS:
   * $5 (DEFAULT_LIMIT) when missing, null for none, at most $10,000. Metered in this page per
   * visitor (localStorage, per app), from each call's token usage and the
   * model's list price. It stops a runaway app; it doesn't protect your
   * gateway from callers that skip the page.
   */
  spendLimit?: SpendLimit;
  /** Where spend is kept. Default: localStorage. */
  spendStore?: SpendStore;
  /**
   * Light or dark for the app. "system" (the default) follows this page's
   * prefers-color-scheme. Pass your site's own theme to have the app follow
   * your toggle. Sets the iframe's CSS color-scheme, which the app's page
   * sees as its own prefers-color-scheme, from its first paint.
   */
  colorScheme?: ColorSchemePreference;
  /**
   * The sandbox origin template, with `{key}` for the app's label. Default
   * DEFAULT_SANDBOX, or, in an app's own page, the sandbox that page runs in
   * (ownSandbox). The host's origin must be one of the sandbox's allowed
   * parents (sandbox/src/config.ts).
   */
  sandbox?: string;
  /** Answers a "prompt" permission. Without it, "prompt" is a no. */
  onPermissionRequest?: (request: PermissionRequest) => boolean | Promise<boolean>;
  /** The bundle verified; the frame is booting it. */
  onVerified?: (app: EmbeddedApp) => void;
  /** The app's own document has loaded. */
  onLoad?: (app: EmbeddedApp) => void;
  onError?: (error: EmbedError) => void;
  /** The app's console output and errors. */
  onLog?: (entry: { level: string; text: string; time: number }) => void;
  /**
   * A URL the app's error reports go to, as appOS's shell files them: this page POSTs
   * `{ app, reports: [{ code, message, route?, count }] }` (`app` the app's id), batched, each code and message once
   * and its repeats as a count, at most 20 reports and 32 KB a request. What is still held goes when the page hides or
   * closes, or the embed is destroyed, as keepalive requests that outlive the page while the page's 64 KiB of them,
   * shared with the page's own sendBeacon and keepalive fetches, has room; otherwise, or when one fails, as plain
   * requests, which a closing page may lose. A batch whose answer was lost after it arrived may arrive twice.
   * Missing: nothing is sent.
   * `readErrorReports` (@assistant-ui/appos-host/server) checks a body.
   */
  forwardErrors?: string | URL;
}

/** What embedApp's handle can change without reloading the app. */
export type LiveOptions = Omit<EmbedOptions, "src" | "sandbox" | "spendStore">;

export interface Embed {
  /** Swaps services, permissions or callbacks; the app keeps running. */
  update(options: LiveOptions): void;
  /** Stops listening, aborts open calls and blanks the frame. */
  destroy(): void;
}

/**
 * In an app's own page (an origin `<52-character label>.<sandbox host>`), the sandbox it runs in, as a template: its
 * apps run beside it, in a local or test sandbox too, not in the hosted one.
 */
export function ownSandbox(at: Pick<Location, "protocol" | "hostname" | "port"> = location): string | undefined {
  const m = /^[a-z2-7]{52}\.(.+)$/.exec(at.hostname);
  return m ? `${at.protocol}//{key}.${m[1]}${at.port ? `:${at.port}` : ""}` : undefined;
}

/** The iframe's sandbox flags: the same as appOS's app frames. */
export const SANDBOX_FLAGS = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";

/** The app's origin for a sandbox template. */
export function sandboxOrigin(template: string, key: string): string {
  if (!template.includes("{key}")) throw new EmbedError("bad-sandbox", `The sandbox "${template}" has no {key}.`);
  const origin = new URL(template.replace("{key}", key)).origin;
  return origin;
}

export interface LoadedBundle {
  bytes: ArrayBuffer;
  /** SHA-256 of the bytes, hex: what the sandbox stores it under. */
  hash: string;
  /** The DID (signed) or the URL (unsigned). */
  id: string;
  signed: boolean;
  /** The origin label: hash of the DID or URL. */
  key: string;
  name: string;
  icon?: string;
  /** The manifest's appos.permissions: what the frame is delegated. */
  permissions?: FramePermission[];
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Fetches a bundle and checks it as far as the host can. Signed: a valid
 * integrity block, every signature valid, a DID the sandbox runs; the
 * sandbox checks it again, fully (keys for did:web/did:plc, the label,
 * downgrades), before it runs. Unsigned: a .wbn from this page's own
 * origin, whose URL becomes its identity; the sandbox checks that too.
 */
export async function loadBundle(src: EmbedOptions["src"], signal?: AbortSignal): Promise<LoadedBundle> {
  let bytes: ArrayBuffer;
  let url: string | undefined;
  if (typeof src === "string" || src instanceof URL) {
    url = new URL(src, location.href).href;
    const res = await fetch(url, { signal, credentials: "omit" });
    if (!res.ok) throw new EmbedError("fetch-failed", `Could not load ${url}: ${res.status} ${res.statusText}`);
    bytes = await res.arrayBuffer();
  } else {
    bytes = src instanceof Uint8Array ? (new Uint8Array(src).buffer as ArrayBuffer) : src.slice(0);
  }
  const view = new Uint8Array(bytes);
  const hash = await sha256Hex(bytes);
  if (!isSigned(view)) {
    if (!isWebBundle(view)) throw new EmbedError("not-a-bundle", "Not an app bundle (.wbn or .swbn).");
    const id = url ? bundleUrlId(url) : undefined;
    if (!url || !id) throw new EmbedError("unsigned", "An unsigned bundle (.wbn) needs an https URL (or http on localhost, *.localhost or 127.0.0.1).");
    if (new URL(id).origin !== location.origin) {
      throw new EmbedError("unsigned", `An unsigned bundle must come from this site (${location.origin}). Sign it (appos sign) to embed it from ${new URL(id).origin}.`);
    }
    return { bytes, hash, id, signed: false, key: await labelForUrl(id), ...nameOf(view) };
  }
  let signed;
  try {
    signed = parseSignedBundle(view);
    await verifySignatures(signed);
  } catch (e) {
    throw new EmbedError("bad-signature", `The bundle's signature does not check out: ${(e as Error).message}`);
  }
  if (!parseDid(signed.webBundleId)) {
    throw new EmbedError("bad-identity", `"${signed.webBundleId}" is not a DID appOS runs (did:key, did:web, did:plc).`);
  }
  return { bytes, hash, id: signed.webBundleId, signed: true, key: await labelForId(signed.webBundleId), ...nameOf(signed.bundle) };
}

function nameOf(wbn: Uint8Array): { name: string; icon?: string; permissions?: FramePermission[] } {
  try {
    const meta = readBundleMeta(wbn);
    return { name: meta.name ?? "This app", icon: meta.icon, permissions: readManifest(wbn).permissions };
  } catch {
    // The sandbox refuses a bundle it can't read; the name is cosmetic.
    return { name: "This app" };
  }
}

/** How long the boot page has to say it is ready. */
const READY_TIMEOUT_MS = 15_000;

/**
 * Runs the app at `src` in `iframe`. Returns at once; progress and errors
 * come through the callbacks.
 */
export function embedApp(iframe: HTMLIFrameElement, options: EmbedOptions): Embed {
  let live: LiveOptions = options;
  const abort = new AbortController();
  const cleanups: (() => void)[] = [];
  /** Answers given to prompts in this embed; a reload asks again. */
  const answered = new Map<Capability, boolean>();
  const asking = new Map<Capability, Promise<boolean>>();
  let destroyed = false;
  let preference = options.colorScheme ?? "system";
  const setScheme = (next: ColorScheme) => (iframe.style.colorScheme = next);
  let unwatch = watchColorScheme(preference, setScheme);

  // The app's error reports, held and sent as appOS's shell sends its own (src/lib/error-filing.ts); `host` is the
  // URL each was filed for. The site's own sendBeacon and keepalive fetches share the page's keepalive budget, which
  // withKeepalive can't count, so a keepalive request that fails goes once more as a plain one. That may send a batch
  // twice: a request that reached the site's server but whose answer was lost fails too.
  const sendReports = (dest: ErrorDest, reports: ErrorReport[]) => {
    const body = JSON.stringify({ app: dest.app, reports });
    const post = (keepalive: boolean) =>
      fetch(dest.host, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", keepalive });
    return withKeepalive(body, (keepalive) => (keepalive ? post(true).catch(() => post(false)) : post(false)));
  };
  const reports = errorFiler(sendReports);
  const onHidden = () => {
    if (document.visibilityState === "hidden") reports.flushNow();
  };
  window.addEventListener("pagehide", reports.flushNow);
  document.addEventListener("visibilitychange", onHidden);

  const fail = (error: unknown) => {
    if (destroyed) return;
    const e = error instanceof EmbedError ? error : new EmbedError("error", error instanceof Error ? error.message : String(error));
    live.onError?.(e);
  };

  const state = (cap: Capability): PermissionState => {
    const answer = answered.get(cap);
    if (answer !== undefined) return answer ? "granted" : "denied";
    return live.permissions?.[cap] ?? "prompt";
  };

  const allowed = (app: EmbeddedApp, cap: Capability): Promise<boolean> => {
    const now = state(cap);
    if (now !== "prompt") return Promise.resolve(now === "granted");
    let p = asking.get(cap);
    if (!p) {
      const ask = live.onPermissionRequest;
      p = Promise.resolve(ask ? ask({ capability: cap, app }) : false)
        .then((yes) => {
          answered.set(cap, yes === true);
          return yes === true;
        })
        .finally(() => asking.delete(cap));
      asking.set(cap, p);
    }
    return p;
  };

  /**
   * Nested: the app's ask for AI, sent up as this page's own. appOS (or the site on top) answers it, asking the person
   * there if it must; this page's permissions and onPermissionRequest never do.
   */
  const askUp = (request: boolean) =>
    new Promise<string>((resolve) => {
      const upId = `appos-host-${crypto.randomUUID()}`;
      const done = (state: string) => {
        window.removeEventListener("message", onReply);
        abort.signal.removeEventListener("abort", stop);
        resolve(state);
      };
      const onReply = (e: MessageEvent) => {
        const d = e.data as { type?: unknown; id?: unknown; state?: unknown } | null;
        if (e.source !== window.parent || d?.type !== "appos:permission:reply" || d.id !== upId) return;
        done(d.state === "granted" || d.state === "prompt" ? d.state : "denied");
      };
      const stop = () => done("denied");
      window.addEventListener("message", onReply);
      abort.signal.addEventListener("abort", stop);
      window.parent.postMessage({ type: "appos:permission", id: upId, cap: "ai", request }, "*");
    });

  void (async () => {
    const bundle = await loadBundle(options.src, abort.signal);
    if (destroyed) return;
    // Inside other pages, the app's asks go up as this page's own (askUp), and the app gets an origin for the chain.
    const nested = window.parent !== window;
    const origin = sandboxOrigin(options.sandbox ?? ownSandbox() ?? DEFAULT_SANDBOX, nested ? await labelIn(bundle.id, location.origin) : bundle.key);
    if (destroyed) return;
    const app: EmbeddedApp = { id: bundle.id, signed: bundle.signed, name: bundle.name, icon: bundle.icon, origin };
    // Not a limit (missing, NaN, over MAX_LIMIT): the default, never none.
    const limit = () => parseLimit(live.spendLimit) ?? DEFAULT_LIMIT;
    const budget = aiBudget(app.id, limit, options.spendStore ?? browserSpendStore());
    live.onVerified?.(app);
    let expectAppLoad = false;
    // A sandbox that refuses to be framed (frame-ancestors) or is down never says so.
    const silent = setTimeout(
      () => fail(new EmbedError("no-sandbox", `The sandbox at ${origin} did not answer. Check that it is reachable and lets ${location.origin} frame it.`)),
      READY_TIMEOUT_MS,
    );

    const send = (msg: unknown, transfer: Transferable[] = []) => iframe.contentWindow?.postMessage(msg, origin, transfer);
    const sendBundle = () => {
      const copy = bundle.bytes.slice(0);
      if (bundle.signed) send({ type: "appos:load", bundle: copy, hash: bundle.hash, ack: true }, [copy]);
      else send({ type: "appos:load-url", bundle: copy, url: bundle.id, hash: bundle.hash, ack: true }, [copy]);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      const data = event.data as { type?: unknown; id?: unknown; cap?: unknown; request?: unknown; url?: unknown } | null;
      const type = typeof data?.type === "string" ? data.type : "";
      const id = typeof data?.id === "string" ? data.id : "";
      switch (type) {
        case "appos:ready":
          clearTimeout(silent);
          send({ type: "appos:open", hash: bundle.hash, ack: true });
          return;
        case "appos:need-bundle":
          sendBundle();
          return;
        case "appos:loaded":
          expectAppLoad = true;
          send({ type: "appos:loaded:reply" });
          return;
        case "appos:error": {
          const d = event.data as { message?: unknown; code?: unknown };
          fail(new EmbedError(typeof d.code === "string" ? d.code : "sandbox", String(d.message ?? "The sandbox refused the app.")));
          return;
        }
        case "appos:error-report": {
          const to = live.forwardErrors;
          if (to) reports.file({ host: new URL(to, location.href).href, app: app.id }, (event.data as { report?: unknown }).report);
          return;
        }
        case "appos:log": {
          const d = event.data as { level?: unknown; text?: unknown; time?: unknown };
          live.onLog?.({ level: String(d.level ?? "log"), text: String(d.text ?? ""), time: Number(d.time) || Date.now() });
          return;
        }
        case "appos:ai": {
          const port = event.ports[0];
          if (!port) return;
          // Nested: the call goes up as this page's own, so appOS (or the site on top) asks and meters it.
          // To this page's parent, whichever origin it is: it holds this page's frame for as long as the page lives.
          if (nested) window.parent.postMessage({ type: "appos:ai" }, "*", [port]);
          else cleanups.push(serveAiPort(port, live.services?.ai, () => allowed(app, "ai"), budget));
          return;
        }
        case "appos:permission": {
          const reply = (body: Record<string, unknown>) => send({ type: "appos:permission:reply", id, ...body });
          if (data?.cap !== "ai") {
            reply({ state: "denied" });
            return;
          }
          if (nested) {
            void askUp(!!data.request).then((state) => reply({ state }));
            return;
          }
          if (!live.services?.ai) reply({ state: "denied" });
          else if (data.request) void allowed(app, "ai").then((yes) => reply({ state: yes ? "granted" : "denied" }));
          else reply({ state: state("ai") });
          return;
        }
        case "appos:open-settings":
          send({ type: "appos:open-settings:reply", id });
          return;
        case "appos:open-external":
          // Synchronous, so the tap that sent it still counts as a gesture (src/lib/external-link.ts).
          if (openExternal(data?.url)) send({ type: "appos:open-external:reply", id });
          else send({ type: "appos:open-external:reply", id, error: "bad-request", message: "Only https links can be opened." });
          return;
        case "appos:voice": {
          // Voice speaks in events (appos-client's transcribe).
          const port = event.ports[0];
          port?.postMessage({ event: "error", code: "unavailable", message: "This site doesn't offer voice to embedded apps." });
          port?.postMessage({ event: "end" });
          port?.close();
          return;
        }
      }
      // The cases above are what an embed serves. Anything else that waits
      // on an answer (a port, or an id: appos-client's requests) gets
      // "unavailable" at once, a request added to the SDK later too, so the
      // app never waits out its timeout.
      const port = event.ports[0];
      const message = "This site doesn't offer that to embedded apps.";
      if (port) {
        port.postMessage({ error: { code: "unavailable", message } });
        port.close();
      }
      if (type.startsWith("appos:") && id) send({ type: `${type}:reply`, id, error: "unavailable", message });
    };
    const onLoad = () => {
      if (!expectAppLoad) return;
      expectAppLoad = false;
      live.onLoad?.(app);
    };
    window.addEventListener("message", onMessage);
    iframe.addEventListener("load", onLoad);
    // Chrome's misrouted pinch over the frame goes to the app, and this page doesn't zoom.
    const offPinch = forwardFramePinch(iframe, origin);
    cleanups.push(() => {
      clearTimeout(silent);
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      offPinch();
    });
    iframe.setAttribute("sandbox", SANDBOX_FLAGS);
    // The app's first page needs no referrer: the boot page learns this page from its messages. (Browsers still
    // list the ancestors in the app's location.ancestorOrigins: frame-policy.md.)
    iframe.referrerPolicy = "no-referrer";
    // What the app declared (appos.permissions), before the frame loads: allow is read at navigation.
    const extra = frameAllow(bundle.permissions);
    if (extra.length) iframe.allow = [...new Set([...iframe.allow.split(";").map((f) => f.trim()).filter(Boolean), ...extra])].join("; ");
    iframe.src = `${origin}/__appos/boot.html`;
  })().catch((e) => {
    if (!abort.signal.aborted) fail(e);
  });

  return {
    update(next) {
      live = next;
      const nextPreference = next.colorScheme ?? "system";
      if (nextPreference !== preference) {
        preference = nextPreference;
        unwatch();
        unwatch = watchColorScheme(preference, setScheme);
      }
    },
    destroy() {
      destroyed = true;
      // What the app reported and this page still holds goes now: the app is gone.
      reports.flushNow();
      window.removeEventListener("pagehide", reports.flushNow);
      document.removeEventListener("visibilitychange", onHidden);
      unwatch();
      abort.abort();
      for (const c of cleanups.splice(0)) c();
      iframe.removeAttribute("src");
    },
  };
}
