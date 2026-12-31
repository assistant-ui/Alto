// Runs a signed Alto app in an iframe on the host's page, with the host as
// its shell. The same sandbox Alto uses: the app runs on an origin made for
// this page, labelIn(its id, this page's origin) (`{key}`), or
// labelInSalted(id, origin, salt) with `salt` (the salt never leaves this page), whose boot page checks every
// signature and the identity before it serves a byte. That origin is this
// page's copy of the app: no other page, same-site ones included, opens it. The host then answers the app's
// capability calls (alto:ai, alto:permission) with its own services and
// default permissions.
//
// A signed bundle at an https URL loads as Alto loads the apps their host
// serves (readBundleAt): this page reads its head and small files
// from one stream, seeking by Range when needed. The sandbox reads the rest
// from the same URL, file by file, each checked against its signed head.
// A bundle given as bytes, an unsigned one, or one whose host doesn't let
// the sandbox read it (CORS) goes whole, as before. A host without Range
// answers the whole file to each read: it works, slowly, and nothing is
// stored whole.
//
// When an Alto app's own page embeds another app, its AI calls and asks for AI
// permission go up to this page's parent as this page's own, so Alto asks the
// person and meters the spend.
//
// Booting it is the loader's (the bundle read, the direct open, trust, the build pin, the reveal at
// first paint); what is here is the embed's half, its answers to the app:
//   app  -> host  alto:ai [port], alto:permission { id, cap, request? }, alto:log …
//   app  -> host  alto:hello   answered with the app and `site: true` (no file, no shell chrome), and where the
//                 host's DBAT broker is with `unstable_dbat`
//   With a path, both the hello reply and data can also carry view: { path, actions, tools }.
//   app  -> host  alto:data   listening for changes to the data in the hello
//   host -> app   alto:data { data }   the whole value again
//   app  -> host  alto:embed-size { height }   the height of the page's content
//   app  -> host  alto:error-report { report }   filed to `forwardErrors`, when set
//   app  -> host  alto:open-settings, alto:voice
//   app  -> host  alto:open-external { id, url }   nested, passed up as this page's own
//   With unstable_network: "none" (sealed.ts) the app runs on a sealed address, and alto:open-external is refused.
//   app  -> host  alto:experimental-site   what the site offers of its own (tools.ts)
//   host -> frame alto:pinch-in { x, y, deltaY, deltaMode }  a trackpad pinch
//                 Chrome gave this page instead of the app (forwardFramePinch)
import { ownSandbox, stageBundle, EmbedError, type StageOptions, type TrustStore } from "./copies.ts";
import { loadApp, loadBundle, type EmbeddedApp, type RemoteSrc, type AppSource } from "./loader.ts";
import { BASE_FRAME_ALLOW, frameAllow, type FramePermission } from "../../app-bundle/src/swbn/manifest.ts";
import { type ColorSchemePreference } from "./color-scheme.ts";
import { aiBudget, browserSpendStore, pageSpendLimit, serveAiPort, type AiService, type SpendStore } from "./ai.ts";
import type { SpendLimit } from "../../ai/src/limits.ts";
import { errorFiler, type ErrorDest, type ErrorReport } from "../../protocol/src/error-reports.ts";
import { withKeepalive } from "../../protocol/src/keepalive.ts";
import { isPagePath, isActionNames, type EmbedActions } from "../../protocol/src/embed-actions.ts";
import { postToShell } from "../../protocol/src/shell-requests.ts";
import { brokerHello, type BrokerHello, type DbatBroker } from "./dbat.ts";
import { serveTools, type Tools } from "./tools.ts";
import { reloadUnlessSecretGoes } from "./sandbox-frame.ts";
import { externalUrl } from "./external-link.ts";

export { loadBundle, type EmbeddedApp, type LoadedBundle, type RemoteSrc } from "./loader.ts";
export { DEFAULT_SANDBOX, EmbedError, keepSalt, type KeepSaltOptions, type StageOptions, type TrustStore } from "./copies.ts";

/**
 * What a host can let an app do: "ai", served by `services.ai`, and "clipboard", reading the clipboard, for an app
 * that declares clipboard-read (alto.permissions) and asks for it (alto.permissions.request("clipboard")); the
 * frame may read once the app restarts (alto.restart()). The browser asks the visitor too, keyed on this page's origin.
 */
export type Capability = "ai" | "clipboard";
export type PermissionState = "granted" | "denied" | "prompt";
/** Default answers. Missing means "prompt". */
export type Permissions = Partial<Record<Capability, PermissionState>>;

/** What the host provides. A capability with no service is unavailable to the app. */
export interface Services {
  ai?: AiService;
  /**
   * Experimental. Your own data and actions, by the names the app calls them (alto.experimental.site in @alto-os/sdk), each
   * made with unstable_tool. The app reaches these and nothing else of your page's. A tool named here needs no permission
   * besides; leave out, or take out with update(), what this app or this person shouldn't have. When somebody else signs in
   * or out on your site, destroy() the embed and embed the app again: update() alone lets an answer for the person before
   * through, and `shown` keeps their ids.
   */
  unstable_tools?: Tools;
}

export interface PermissionRequest {
  capability: Capability;
  app: EmbeddedApp;
}

export interface EmbedOptions {
  /** The app page to open, e.g. "/reply.html". Omit to open the app's start page. */
  path?: string;
  /**
   * Experimental. The actions the app should show on this page, keyed by exact path. Changes go
   * with data, without reloading. Omit for none. Grant site tools separately in services.
   */
  unstable_actions?: Readonly<Record<string, readonly string[]>>;
  /**
   * A signed .wbn (URL or bytes), an unsigned .wbn on the embedding page's own origin, or a remote app.
   * Serve the surrounding site over HTTPS, or HTTP on localhost or 127.0.0.1 during development.
   * A sandboxed app can itself embed another app from its own origin, including in the local sandbox.
   */
  src: string | URL | ArrayBuffer | Uint8Array | RemoteSrc;
  /**
   * Experimental. JSON for the app (alto.onData), at most 64 KB in UTF-8. Each change replaces the whole value.
   * embedApp and update throw a TypeError if it can't be written as JSON, a RangeError if it's too large.
   */
  data?: unknown;
  /**
   * The signed bundle's DID, if you know it: only a bundle signed as this DID runs (one that isn't fails with
   * "wrong-app"), and a cold visit starts the sandbox boot page at once, beside the bundle read.
   */
  did?: string;
  /**
   * A secret of this page (keepSalt makes and keeps one): the app then runs on labelInSalted(its id, this page's
   * origin, salt), an origin that names neither the app nor this page to anyone without the salt, the app included,
   * as Alto's own salt does. Still this page's alone: the sandbox checks the page's origin too. Changing it gives the
   * page new, empty copies. Not for an app from a URL. Off by default.
   */
  salt?: string;
  /**
   * Experimental. "none": the app reaches no server, only this page, through what `services` offers it. Chrome 159 and later hold it to that
   * (by Connection-Allowlist; Edge has the same engine, not tested). In a browser that can't, the app doesn't open and `onError` gets
   * "network-not-limited" (or "network-not-checked", where a look at the browser didn't come off: offline, say); embed it without this
   * option to run it there all the same. It runs on an address of its own, with
   * storage apart from the same app without the limit, and apart for each copy open at once. It opens no links or windows and has
   * no microphone, and an app from a URL can't be opened so. What your own tools, `forwardErrors` and onLog pass on is
   * yours to see to, and other frames on your page can take messages from it. Missing: the app may reach any server.
   */
  unstable_network?: "none";
  services?: Services;
  permissions?: Permissions;
  /**
   * The app's daily AI spend limit in US dollars, per UTC day, as in Alto:
   * $5 (DEFAULT_LIMIT) when missing, null for none, 0 for no AI spend at all, at most $10,000.
   * Anything else (negative, NaN, over $10,000) throws a RangeError from embedApp and update. Metered in this page per
   * visitor (localStorage, per app), from each call's token usage and the
   * model's list price. It stops a runaway app; it doesn't protect your
   * gateway from callers that skip the page.
   */
  spendLimit?: SpendLimit;
  /** Where spend is kept. Default: localStorage. */
  spendStore?: SpendStore;
  /**
   * Where this page keeps what the sandbox checks its copy of a signed app against (TrustStore): the DID's keys as last read,
   * and when the app's DID was last read. Sent with every open and kept from each answer.
   * Default: localStorage.
   */
  trustStore?: TrustStore;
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
   * (ownSandbox). Any https page (or http on localhost or 127.0.0.1) may frame
   * it.
   */
  sandbox?: string;
  /** Answers a "prompt" permission. Without it, "prompt" is a no. */
  onPermissionRequest?: (request: PermissionRequest) => boolean | Promise<boolean>;
  /** The bundle verified; the frame is booting it. */
  onVerified?: (app: EmbeddedApp) => void;
  /** The app's page is ready to show: painted (or loaded, in a frame you hide), with any alto.delayShow() holds released. */
  onLoad?: (app: EmbeddedApp) => void;
  /** Experimental. The height of the app's content in CSS pixels, as a page given `data` reports it. */
  onHeight?: (height: number) => void;
  onError?: (error: EmbedError) => void;
  /** The app's console output and errors. */
  onLog?: (entry: { level: string; text: string; time: number }) => void;
  /**
   * A URL the app's error reports go to, as Alto's shell files them: this page POSTs
   * `{ app, reports: [{ code, message, route?, count }] }` (`app` the app's id), batched, each code and message once
   * and its repeats as a count, at most 20 reports and 32 KB a request. What is still held goes when the page hides or
   * closes, or the embed is destroyed, as keepalive requests that outlive the page while the page's 64 KiB of them,
   * shared with the page's own sendBeacon and keepalive fetches, has room; otherwise, or when one fails, as plain
   * requests, which a closing page may lose. A batch whose answer was lost after it arrived may arrive twice.
   * Missing: nothing is sent.
   * `readErrorReports` (@alto-os/shell/server) checks a body.
   */
  forwardErrors?: string | URL;
  /**
   * Experimental. The person's Alto host's DBAT broker on this page (unstable_dbatBroker): the app gets a token of its
   * own from it (backend.token()), for its own backend, and this page never holds it. Missing: the app has none.
   */
  unstable_dbat?: DbatBroker;
}

/** Only this path's choices travel. A change in order doesn't change what the person can do. */
function viewText(path: string | undefined, { unstable_actions: actions, services }: LiveOptions) {
  if (actions !== undefined) {
    if (
      !path ||
      !actions ||
      typeof actions !== "object" ||
      Array.isArray(actions) ||
      !Object.entries(actions).every(([key, names]) => isPagePath(key) && isActionNames(names))
    ) {
      throw new TypeError('Set path and give unstable_actions a list of action names per path, e.g. { "/reply.html": ["saveDraft"] }.');
    }
  }
  if (!path) return;
  const allow = actions && Object.hasOwn(actions, path) ? actions[path] : [];
  const view: EmbedActions = { path, actions: [...new Set(allow)].sort(), tools: Object.keys(services?.unstable_tools ?? {}).sort() };
  return dataText(view);
}

/** What embedApp's handle can change without reloading the app. */
export type LiveOptions = Omit<EmbedOptions, "src" | "did" | "sandbox" | "spendStore" | "trustStore" | "salt" | "unstable_network" | "path">;

export interface Embed {
  /** Replaces the live options, including data and callbacks. */
  update(options: LiveOptions): void;
  /** Stops listening, aborts open calls and blanks the frame. */
  destroy(): void;
  /**
   * Erases this page's copy of the app: what it stored and the sandbox's copy of its bundle. The frame goes blank
   * first; embed it again to start over. Rejects before the app's bundle has checked out (no copy to name yet). With
   * `unstable_network`, every copy this site has of the app; rejects with "still-open" when one of them is open elsewhere and kept its data.
   */
  erase(): Promise<void>;
}

/**
 * Checks an update for this page's copy of the app at `src` (a signed .wbn, its URL or bytes) while the app runs, as
 * Alto checks its updates: every install check (signatures, the DID's keys now, the origin), and a higher build than
 * the copy holds. With `apply`, the copy stores it. The running frame stays on its original build. The next
 * online open still reads `src`, so point it at the new release or a later one. Rejects with the sandbox's reason.
 */
export async function stageApp(src: string | URL | ArrayBuffer | Uint8Array, options: StageOptions = {}): Promise<{ version: string; build?: number; applied: boolean }> {
  const bundle = await loadBundle(src);
  if (!bundle.signed) throw new EmbedError("unsigned", "Only a signed bundle is an update.");
  return stageBundle(bundle.id, bundle.bytes, options);
}

function dataText(data: unknown): string | undefined {
  if (data === undefined) return;
  let text: string | undefined;
  try {
    text = JSON.stringify(data);
  } catch (cause) {
    throw new TypeError("data must be JSON.", { cause });
  }
  if (text === undefined) throw new TypeError("data must be JSON.");
  if (new TextEncoder().encode(text).length > 64 * 1024) throw new RangeError("data must be at most 64 KB of JSON.");
  return text;
}

/**
 * Runs the app at `src` in `iframe`. Returns at once; progress and errors
 * come through the callbacks.
 */
export function embedApp(iframe: HTMLIFrameElement, options: EmbedOptions): Embed {
  let live: LiveOptions = options;
  const { path } = options;
  if (path !== undefined && !isPagePath(path)) throw new TypeError('Set path to a page in the app, e.g. "/reply.html".');
  let view = viewText(path, options);
  let spendLimit = pageSpendLimit(options.spendLimit);
  let text = dataText(options.data);
  const sealed = options.unstable_network === "none";
  if (options.unstable_network !== undefined && !sealed) throw new TypeError('unstable_network is "none", or left out.');
  const cleanups = new Set<() => void>();
  const closeCalls = () => {
    for (const close of cleanups) close();
    cleanups.clear();
  };
  /** Answers given to prompts in this embed; a reload asks again. */
  const answered = new Map<Capability, boolean>();
  const asking = new Map<Capability, Promise<boolean>>();
  let destroyed = false;
  const tools = serveTools(iframe, () => live.services?.unstable_tools, path !== undefined);
  // The sandbox can get the hello before the SDK listens. Keep what this page got until it says it's listening.
  let page: { sent?: string; view?: string; listening?: boolean } = {};
  const snapshot = (value: string | undefined) =>
    value === undefined ? {} : { data: JSON.parse(value), ...(view !== undefined && { view: JSON.parse(view) }) };
  const sendData = () => {
    // A site can change actions while leaving the open page’s last value in place.
    const value = text ?? page.sent;
    if (!page.listening || destroyed || value === undefined || (value === page.sent && view === page.view)) return;
    loader.post({ type: "alto:data", ...snapshot(value) });
    page.view = view;
    page.sent = value;
  };
  /** The app's page went: its calls end. */
  const left = () => {
    page = {};
    tools.left();
    closeCalls();
  };
  /**
   * Opens the AI call the app's page sent on `port`, and answers how to stop it. Nested, the call goes up as this page's
   * own, so Alto (or the site on top) asks and meters it: to this page's parent, whichever origin it is, which holds this
   * page's frame for as long as the page lives. Over a port of this page's, relayed: a port tells nobody that its other
   * end is gone, so the stop says it above.
   */
  const openAi = (port: MessagePort, app: EmbeddedApp): (() => void) => {
    if (!nested) return serveAiPort(port, live.services?.ai, () => allowed(app, "ai"), budgetOf(app));
    const { port1: up, port2: theirs } = new MessageChannel();
    port.onmessage = (e) => up.postMessage(e.data);
    up.onmessage = (e) => port.postMessage(e.data);
    postToShell({ type: "alto:pressed" }, "*");
    postToShell({ type: "alto:ai" }, "*", [theirs]);
    return () => {
      up.postMessage({ op: "abort" });
      up.close();
      port.close();
    };
  };
  /** The frame's allow as the site set it: this app's features go on top, and come off on destroy(), so an app shown next in it starts from the site's. */
  const ownAllow = iframe.allow;
  // Nested: this page is an app's own, in a sandbox, so the page above is its shell (Alto, or a site that embeds it).
  // Any other page framed by a site keeps its calls: the site above it is nobody it trusts.
  // A sealed app's calls stop here: this page answers them, or nobody.
  const nested = !sealed && window.parent !== window && ownSandbox() !== undefined;

  // The app's error reports, held and sent as Alto's shell sends its own; `host` is the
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

  // The page's own "granted" or "denied" wins, as it is now; the visitor's answer counts only while the page says "prompt".
  const state = (cap: Capability): PermissionState => {
    const set = live.permissions?.[cap] ?? "prompt";
    if (set !== "prompt") return set;
    const answer = answered.get(cap);
    return answer === undefined ? "prompt" : answer ? "granted" : "denied";
  };

  const allowed = (app: EmbeddedApp, cap: Capability): Promise<boolean> => {
    const now = state(cap);
    if (now !== "prompt") return Promise.resolve(now === "granted");
    let p = asking.get(cap);
    if (!p) {
      const ask = live.onPermissionRequest;
      // A host's answer that throws or rejects is a no: the app's ask is answered either way.
      p = new Promise<boolean>((resolve) => resolve(ask ? ask({ capability: cap, app }) : false))
        .catch(() => false)
        .then((yes) => {
          answered.set(cap, yes === true);
          // The page may have changed its setting while the visitor was answering.
          return state(cap) === "granted";
        })
        .finally(() => asking.delete(cap));
      asking.set(cap, p);
    }
    return p;
  };

  /**
   * Nested: send the app's ask up as this page's own. A press inside the app counts here too, but this page's
   * script never heard it. Alto checks for it before opening a link, and on first open before asking about AI.
   */
  const askUp = (ask: { type: "alto:open-external"; url: string } | { type: "alto:permission"; cap: "ai"; request: boolean }) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = `alto-host-${crypto.randomUUID()}`;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        clearTimeout(timer);
        window.removeEventListener("message", onReply);
        cleanups.delete(stop);
      };
      const onReply = (e: MessageEvent) => {
        const d = e.data as Record<string, unknown> | null;
        if (e.source !== window.parent || d?.type !== `${ask.type}:reply` || d.id !== id) return;
        stop();
        resolve(d);
      };
      // A link waits as long as the SDK does. A permission waits for the person.
      if (ask.type === "alto:open-external") timer = setTimeout(() => {
        stop();
        resolve({ error: "timeout", message: "Alto didn't answer. Try again." });
      }, 20_000);
      cleanups.add(stop);
      window.addEventListener("message", onReply);
      if (ask.type === "alto:open-external" || ask.request) postToShell({ type: "alto:pressed" }, "*");
      postToShell({ ...ask, id }, "*");
    });

  // A popup opened here inherits this page's sandbox, so a site with Cross-Origin-Opener-Policy won't show.
  const openUp = (value: unknown) => {
    const url = externalUrl(value);
    if (!url) return false;
    return askUp({ type: "alto:open-external", url }).then(({ error, message }) => {
      if (typeof error === "string") return { error, message: typeof message === "string" ? message : error };
    });
  };

  // What every app's frame gets (copying, the wake lock) and what the app declared (alto.permissions) go in before the
  // frame loads: allow is read at navigation. Reading the clipboard is the "clipboard" capability: in once granted,
  // never asked here.
  let declared: FramePermission[] | undefined;
  const allowFor = (permissions?: FramePermission[]) => {
    declared = permissions;
    const extra = frameAllow(permissions, (cap) => cap === "clipboard" && !nested && state("clipboard") === "granted");
    return [...new Set([...ownAllow.split(";").map((f) => f.trim()).filter(Boolean), ...BASE_FRAME_ALLOW, ...extra])].join("; ");
  };

  // The app's daily AI spend, metered per app.
  let budget: { id: string; meter: ReturnType<typeof aiBudget> } | undefined;
  const budgetOf = (app: EmbeddedApp) => {
    if (budget?.id !== app.id) {
      budget = { id: app.id, meter: aiBudget(app.id, () => spendLimit, options.spendStore ?? browserSpendStore()) };
    }
    return budget.meter;
  };

  const src = options.src;
  const bundle: AppSource =
    typeof src === "string" || src instanceof URL
      ? { url: src, ...(options.did && { did: options.did }) }
      : "remote" in src
        ? src
        : { bytes: src, ...(options.did && { did: options.did }) };

  const loader = loadApp(iframe, {
    bundle,
    path,
    trustStore: options.trustStore,
    sandbox: options.sandbox,
    salt: options.salt,
    unstable_network: options.unstable_network,
    colorScheme: options.colorScheme ?? "system",
    allow: allowFor,
    openExternal: nested ? openUp : undefined,
    onReady: (app) => live.onVerified?.(app),
    onPainted: (app) => live.onLoad?.(app),
    onError: (e) => live.onError?.(e),
    onUnload: left,
    onMessage: (type, data, event, post) => {
      const current = loader.app;
      if (!current || destroyed) return;
      const id = typeof data.id === "string" ? data.id : "";
      const declaresClipboard = !!declared?.includes("clipboard-read");
      switch (type) {
        case "alto:hello": {
          // A site's frame: no file, no shell chrome (markSpace 0), and the app can tell where it runs (alto.onSite).
          const reply = { type: "alto:hello:reply", id, did: current.id, ...(current.name !== "This app" && { name: current.name }), ...(current.release ?? { version: "0" }), site: true };
          const askedBy = page;
          const answer = (dbat?: BrokerHello) => {
            if (destroyed || askedBy !== page) return;
            post({ ...reply, ...(dbat && { dbat }), ...snapshot(text) });
            page.view = view;
            page.sent = text;
          };
          // An app on this page's own app (nested) has no broker here: its token is its shell's to give, above.
          // Nor has a sealed one: a token is for a server of the app's.
          const broker = nested || sealed ? undefined : live.unstable_dbat;
          if (!broker) answer();
          else void brokerHello(broker, event.source ? { frame: event.source as Window, origin: event.origin, reloadUnlessSecretGoes: () => reloadUnlessSecretGoes(iframe) } : undefined).then(answer);
          return;
        }
        case "alto:data":
          page.listening = true;
          sendData();
          return;
        case "alto:embed-size":
          if (typeof data.height === "number" && Number.isFinite(data.height) && data.height >= 0) live.onHeight?.(data.height);
          return;
        case "alto:error-report": {
          const to = live.forwardErrors;
          if (to) reports.file({ host: new URL(to, location.href).href, app: current.id }, data.report);
          return;
        }
        case "alto:log":
          live.onLog?.({ level: String(data.level ?? "log"), text: String(data.text ?? ""), time: Number(data.time) || Date.now() });
          return;
        case "alto:ai": {
          const port = event.ports[0];
          if (port) cleanups.add(openAi(port, current));
          return;
        }
        case "alto:permission": {
          const reply = (body: Record<string, unknown>) => post({ type: "alto:permission:reply", id, ...body });
          if (data.cap === "clipboard") {
            // Only for an app that declares it. Nested, no: the page above can't be asked to let this page's frame read.
            if (!declaresClipboard || nested) reply({ state: "denied" });
            else if (data.request) void allowed(current, "clipboard").then((yes) => reply({ state: yes ? "granted" : "denied" }));
            else reply({ state: state("clipboard") });
            return;
          }
          if (data.cap !== "ai") {
            reply({ state: "denied" });
            return;
          }
          if (nested) {
            void askUp({ type: "alto:permission", cap: "ai", request: !!data.request }).then(({ state }) =>
              reply({ state: state === "granted" || state === "prompt" ? state : "denied" }));
            return;
          }
          if (!live.services?.ai) reply({ state: "denied" });
          else if (data.request) void allowed(current, "ai").then((yes) => reply({ state: yes ? "granted" : "denied" }));
          else reply({ state: state("ai") });
          return;
        }
        case "alto:experimental-site":
          void tools.hear(data, event, (body) => post({ type: "alto:experimental-site:reply", id, ...body }));
          return;
        case "alto:open-settings":
          post({ type: "alto:open-settings:reply", id });
          return;
        case "alto:voice": {
          // Voice speaks in events (@alto-os/sdk's transcribe).
          const port = event.ports[0];
          port?.postMessage({ event: "error", code: "unavailable", message: "This site doesn't offer voice to embedded apps." });
          port?.postMessage({ event: "end" });
          port?.close();
          return;
        }
      }
      // The cases above are what an embed serves. Anything else that waits
      // on an answer (a port, or an id: @alto-os/sdk's requests) gets
      // "unavailable" at once, a request added to the SDK later too, so the
      // app never waits out its timeout.
      const port = event.ports[0];
      const message = "This site doesn't offer that to embedded apps.";
      if (port) {
        port.postMessage({ error: { code: "unavailable", message } });
        port.close();
      }
      if (type.startsWith("alto:") && id) post({ type: `${type}:reply`, id, error: "unavailable", message });
    },
  });

  return {
    update(next) {
      const nextText = dataText(next.data);
      const nextView = viewText(path, next);
      spendLimit = pageSpendLimit(next.spendLimit);
      text = nextText;
      view = nextView;
      live = next;
      tools.recheck();
      loader.setColorScheme(next.colorScheme ?? "system");
      // The frame may read the clipboard for as long as it holds the allow it loaded with: a page that stops granting it
      // loads the app again without it, where it was (as alto.restart() does), or, still booting, opens it without.
      loader.recheckAllow();
      sendData();
    },
    erase: () => loader.erase(),
    destroy() {
      destroyed = true;
      // What the app reported and this page still holds goes now: the app is gone.
      reports.flushNow();
      window.removeEventListener("pagehide", reports.flushNow);
      document.removeEventListener("visibilitychange", onHidden);
      tools.stop();
      closeCalls();
      loader.destroy();
      iframe.allow = ownAllow;
    },
  };
}
