// Shared sandbox iframe core for both Alto's shell and @alto-os/shell:
// boot-page document gating (AUI-874), direct-open + alto:empty fallback, hidden boot
// frames, color-scheme + pinch forwarding, external links, and offline-first background head checks.
//
// Shared by dashboard and @alto-os/shell, so it imports only from lightweight local/swbn/ helpers.
import { watchColorScheme, type ColorSchemePreference } from "./color-scheme.ts";
import { openExternal } from "./external-link.ts";
import { BOOT_PATH, BOOT_VERSION, OPEN_PATH, WARM_PATH } from "../../../workers/sandbox/src/config.ts";
import { forwardFramePinch } from "./frame-pinch.ts";
import { emptyReason, type EmptyReason } from "../../protocol/src/empty-reason.ts";
import { STORAGE_BLOCKED, STORAGE_BLOCKED_MESSAGE } from "../../protocol/src/storage-blocked.ts";
import { HttpRangeSource, KeptSource, rangeHash as rangeHashOf, readHead, verifyHead } from "../../app-bundle/src/swbn/range.ts";
import { hex } from "../../app-bundle/src/swbn/digest.ts";
import { checkIdentity, IdentityError, KEYS_RECHECK_MS, type Trust, type VerifiedIdentity } from "../../app-bundle/src/swbn/identity.ts";

/**
 * The iframe's sandbox flags: shared by Alto app frames, hidden boot frames, and @alto-os/shell embeds.
 * `allow-downloads`: an app hands the person a file (a link with `download`), e.g. a file kept in its blob storage.
 * `allow-popups-to-escape-sandbox`: a popup the app opens (a developer's own sign-in page) runs as that site does
 * anywhere. `allow-storage-access-by-user-activation`: a developer's frame in the app may
 * ask for its own cookies on a click (the redirect sign-in, AUI-917). Sandbox flags pass down to every frame inside.
 */
const SANDBOX_FLAGS = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-popups-to-escape-sandbox allow-storage-access-by-user-activation";

export type FramePost = (msg: unknown, transfer?: Transferable[]) => void;

export interface BootLoadedData {
  hash?: string;
  primaryPath?: string;
  bundleHash?: string;
  identity?: unknown;
  trust?: unknown;
  version?: unknown;
  build?: unknown;
}

/**
 * The sandbox's verified quick-open URL (quickOpen): opens `path` directly without boot.html
 * only if the sandbox's service worker serves `bundleHash`, signed by one of `keys` (the keys the parent's own record
 * says the app's DID lists: its origin's storage is the app's to write, so the parent's word is the one checked), else
 * answers the empty page (alto:empty) so the host boots.
 */
export function directOpenUrl(origin: string, bundleHash: string, path: string, keys: readonly string[] = []): string {
  const key = keys.map((k) => `&key=${encodeURIComponent(k)}`).join("");
  return `${origin}${OPEN_PATH}?bundle=${encodeURIComponent(bundleHash)}&path=${encodeURIComponent(path)}${key}`;
}

const warmedOrigins = new Set<string>();

/** How long the boot page has to say it is ready. */
export const READY_TIMEOUT_MS = 15_000;

/** A backgrounded phone can suspend a frame. Give it a full turn in view when the page returns. */
export function watchBoot(ms: number, silent: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", arm);
  };
  const arm = () => {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    timer = setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      stop();
      silent();
    }, ms);
  };
  document.addEventListener("visibilitychange", arm);
  arm();
  return stop;
}

/**
 * Warms a shared TLS/H2 connection to the sandbox's wildcard domain in the browser's subframe socket partition.
 * Because `*.auiusercontent.com` is on the Public Suffix List, each `<label>.apps.auiusercontent.com` is its own site,
 * cross-site to the host page: a top-level `<link rel="preconnect">` lands in the top-frame socket partition
 * (`is_cross_site = false`) and misses iframe navigations (`is_cross_site = true`). Navigating a hidden subframe to
 * `/__alto/warm` (204 No Content, so no document commits and no renderer process spawns)
 * warms the exact H2 pool app frames coalesce onto.
 */
export function warmSandboxOrigin(keepOrigin: string): void {
  if (typeof document === "undefined" || !keepOrigin.startsWith("https://") || warmedOrigins.has(keepOrigin)) return;
  const root = document.body ?? document.documentElement;
  if (!root) return;
  warmedOrigins.add(keepOrigin);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin");
  iframe.setAttribute("aria-hidden", "true");
  iframe.referrerPolicy = "no-referrer";
  iframe.tabIndex = -1;
  iframe.hidden = true;
  iframe.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  const cleanup = () => {
    clearTimeout(timer);
    iframe.removeEventListener("load", cleanup);
    iframe.removeEventListener("error", cleanup);
    iframe.remove();
  };
  const timer = setTimeout(cleanup, 5_000);
  iframe.addEventListener("load", cleanup, { once: true });
  iframe.addEventListener("error", cleanup, { once: true });
  iframe.src = `${keepOrigin}${WARM_PATH}`;
  root.append(iframe);
}

/**
 * How long a document that loaded has to answer as one with Alto's script in it, before it counts as one without
 * (onPageLeft). The script answers at once, but a page busy with its own start answers when that is done: a call of a
 * page that is gone ending this much later costs little, one of a live page broken off costs trust.
 */
const NO_SCRIPT_MS = 10_000;
/** How often in a row a frame may answer that its origin holds no app, before it is an error (createSandboxFrame). */
const MAX_EMPTY = 4;
/** The error then, in words for any page that frames an app (@alto-os/shell too): the browser's doing only where the files were gone. */
const stuck = (reason: EmptyReason | "unknown"): BootErrorData & { code: StuckCode } =>
  reason === "missing"
    ? { code: "not-kept", message: "This browser window isn't keeping the app's files, so the app can't open here. Private windows can do that. Open this page in a normal window, or reload it to try again." }
    : { code: "not-opened", message: "This app couldn't be opened. Reload the page to try again." };
export type StuckCode = "not-kept" | "not-opened";

export interface BootErrorData {
  message?: string;
  code?: string;
}

type DocState = "app" | "navigating" | "boot";
type OpenRefusal = { error: string; message: string };

// The boot page's messages, from any other document (the app's own page, on the same origin and window): ignored.
// Its alto:ready may come before its load (it waits for it), and so may an error (an origin that can't run apps). Its
// alto:go comes after alto:loaded, when the frame counts as the app's: one from the app's page opens that app's page again.
const BOOT_STATES: Record<string, readonly DocState[]> = {
  "alto:ready": ["navigating", "boot"],
  "alto:error": ["navigating", "boot"],
  "alto:need-bundle": ["boot"],
  "alto:loaded": ["boot"],
  "alto:go": ["app"],
};

export interface SandboxFrameOptions {
  /** The iframe's sandbox flags, in place of SANDBOX_FLAGS. */
  flags?: string;
  /** Initial color scheme preference for the frame's CSS color-scheme. Default "system". */
  colorScheme?: ColorSchemePreference;
  /**
   * After a boot the app's page opens in a new window of the frame, where the boot page asks for it (alto:go: in Chrome, and
   * boot.ts navigate says why). The frame is empty for a moment then: only for one that nobody sees until the app shows.
   */
  renews?: boolean;
  /** Boot page has loaded and announced alto:ready; send the open/load command now. */
  onBootReady: (post: FramePost) => void;
  /** Boot page asked for the whole bundle bytes (alto:need-bundle). */
  onNeedBundle?: (post: FramePost) => void;
  /** Boot page verified the bundle and is navigating to the app (alto:loaded:reply is sent automatically). */
  onBootLoaded: (data: BootLoadedData, post: FramePost) => void;
  /** Boot page reported an error (alto:error). */
  onBootError: (data: BootErrorData, post: FramePost) => void;
  /**
   * Direct open found nothing stored (or Firefox, whose ancestorOrigins doesn't name this page), or the browser came back to
   * the boot page, where the app was; fall back to booting. The MAX_EMPTY-th time in a row, with no word from the app
   * between, it is onStuck instead: booting again would go on for ever.
   */
  onEmpty?: () => void;
  onStuck: (error: BootErrorData & { code: StuckCode }, reason: EmptyReason | "unknown") => void;
  /** Fired on every iframe load event (before onAppLoad). */
  onDocumentLoad?: () => void;
  /**
   * The page the frame had is gone, and what it had open with this one can end: the next page said so before anything of
   * the app's ran there (alto:hello with preflight), or a document loaded that has no script of Alto's in it (the app's
   * own PDF, picture or text file, a page the frame refused): asked at its load, it doesn't answer in NO_SCRIPT_MS. Not
   * on every load: a page's own calls can start before its load event, and its hello may come after it.
   */
  onPageLeft?: () => void;
  /** Fired when the app's own document finishes loading (direct open or after alto:loaded). */
  onAppLoad?: () => void;
  /** Why the app may not open a page now (alto:open-external), asked as its message comes; undefined when it may. */
  refuseOpen?: () => OpenRefusal | undefined;
  /** Opens the link at once (true when opened), or passes it up and waits for a refusal or nothing. */
  openExternal?: (url: unknown) => boolean | Promise<OpenRefusal | void>;
  /** All app-level messages from this frame's origin (after boot messages and alto:open-external). */
  onMessage?: (type: string, data: Record<string, unknown>, event: MessageEvent, post: FramePost) => void;
}

export interface SandboxFrame {
  readonly origin: string;
  /** Set or change the sandbox origin this frame talks to (re-wires pinch forwarding). */
  setOrigin(next: string): void;
  /** Update the color scheme preference applied to the frame. */
  setColorScheme(next: ColorSchemePreference): void;
  /** Open the app's document directly on its sandbox origin, skipping boot.html. */
  openDirect(url: string, options?: { allow?: string }): void;
  /** Navigate to the sandbox boot page. */
  openBoot(bootUrl: string, options?: { allow?: string }): void;
  /** Reset to "app" state (no boot messages accepted) and optionally navigate to `src` (or remove `src` if null). */
  clear(src?: string | null): void;
  /** Post a message to this frame's current sandbox origin. */
  post: FramePost;
  /** Remove all listeners and restore frame attributes. */
  dispose(): void;
}

/**
 * Whether a refusal from the page at `url` may be a stale boot page's: the boot page (BOOT_PATH; never another page,
 * such as the erase page), whose alto:ready said a `boot` below BOOT_VERSION or none (a page from before Dec 16, 2026).
 * The origin's service worker served it from its cache and fetches the current page as it serves the old one, so it is
 * opened once more, a second later (createSandboxFrame, hiddenBootFrame), and what was sent goes again to the fresh one.
 */
const staleBootPage = (url: string, boot: number | undefined) => new URL(url, location.href).pathname === BOOT_PATH && (boot ?? 0) < BOOT_VERSION;
/** How long after a stale boot page's refusal it is opened again: its worker's fetch of the current page lands first. */
const STALE_RETRY_MS = 1000;

/**
 * Asked as a secret of the frame's would go to the page in `iframe` (dbat.ts, FrameOf), and only then: whether that
 * page said, in its first hello, that it passes one on (`secrets`: the sandbox's script does, in a page its service
 * worker served since it learned to). A page that didn't would keep the secret to itself, and the host's broker hands a
 * window without one no token: so the frame is loaded once more, as the caller opened it, and the answer (no) waits
 * until then, so that page asks no broker meanwhile. Once for each frame, whatever its pages send; after that a page
 * without the word gets no secret at once, and its app says that it can't reach its file.
 *
 * The word decides this and nothing else. An app's own code can send that hello too: it gets its own frame's secret,
 * which says nothing about what its token may do, or leaves it out and gets no token.
 */
export const reloadUnlessSecretGoes = (iframe: HTMLIFrameElement): Promise<boolean> => secretAsks.get(iframe)?.() ?? Promise.resolve(false);
const secretAsks = new WeakMap<HTMLIFrameElement, () => Promise<boolean>>();
/**
 * How long after such an ask the frame is loaded again: the origin's service worker has the script that says the word
 * by then. A browser looks for a newer worker only about a second after a page's load, and takes it a moment later.
 */
const SECRETS_RETRY_MS = 4000;

/**
 * Mounts the shared sandbox iframe lifecycle onto `iframe`: sandbox attributes, color-scheme, pinch forwarding,
 * AUI-874 boot-page gating, direct-open + alto:empty fallback, and alto:open-external. A stale boot page's refusal
 * (staleBootPage) isn't the caller's: the frame opens that boot URL once more, and the fresh page's alto:ready calls
 * onBootReady again, so the caller sends again as it does for any boot.
 */
export function createSandboxFrame(iframe: HTMLIFrameElement, options: SandboxFrameOptions): SandboxFrame {
  let origin = "";
  let doc: DocState = "app";
  let readyWaits = false;
  let readyBoot = 0;
  let expectAppLoad = false;
  let disposed = false;
  let empties = 0;
  /** The document that loaded last was asked whether Alto's script is in it (alto:use, which that answers at once): the ask's id, and its wait, which runs out as onPageLeft. */
  let asked = "";
  let asks = 0;
  let noScript: ReturnType<typeof setTimeout> | undefined;
  /** The boot URL the caller opened last, whether its stale refusal reopened it already, and each open's turn. */
  let bootUrl: string | undefined;
  let staleRetried = false;
  let opens = 0;
  /** The URL the caller opened straight into the app last (openDirect), when that was its last open. */
  let directUrl: string | undefined;
  /**
   * Whether the document in the frame said `secrets` in its first hello (reloadUnlessSecretGoes): each such hello's own
   * word, and none once the caller opens something else. And whether the frame was loaded once more for a page that
   * didn't, which nothing a page sends, and no later open, sets back.
   */
  let saysSecrets = false;
  let loadedAgain = false;

  const flags = options.flags ?? SANDBOX_FLAGS;
  iframe.setAttribute("sandbox", flags);
  iframe.referrerPolicy = "no-referrer";

  let preference: ColorSchemePreference = options.colorScheme ?? "system";
  const setScheme = (next: string) => {
    iframe.style.colorScheme = next;
  };
  let unwatchScheme = watchColorScheme(preference, setScheme);
  let offPinch = () => {};

  const post: FramePost = (msg, transfer = []) => {
    if (!origin) return;
    iframe.contentWindow?.postMessage(msg, origin, transfer);
  };

  const applyAllow = (allow: string | undefined) => {
    if (allow !== undefined) iframe.allow = allow;
  };

  /**
   * A new browsing context for what loads next, before it loads (AUI-888): the document there now (the app's) is
   * gone at once, so it can't answer as the boot page, win the boot page's navigation, rewrite its own URL to look
   * like it, or hold a takedown with beforeunload, and what it already posted comes from a window that is no longer
   * the frame's. Set src while detached so the new frame goes straight to it without an intervening about:blank
   * load. Reading contentDocument to distinguish those loads reports a cross-origin error in WebKit.
   */
  const renew = (src: string | null) => {
    const parent = iframe.parentNode;
    const next = iframe.nextSibling;
    iframe.remove();
    if (src === null) iframe.removeAttribute("src");
    else iframe.src = src;
    parent?.insertBefore(iframe, next);
  };

  /** The caller points the frame elsewhere: what the page before said or didn't is over, and the caller ends what it held. */
  const pointed = () => {
    clearTimeout(noScript);
    asked = "";
  };

  /** Opens what the caller opened last once more, `ms` later, unless it opened something else meanwhile or `unless` says so then. */
  const openAgain = (ms: number, unless?: () => boolean) => {
    const boot = bootUrl;
    const url = boot ?? directUrl;
    const turn = opens;
    return new Promise<void>((done) =>
      setTimeout(() => {
        if (url !== undefined && !disposed && turn === opens && !unless?.()) {
          saysSecrets = false;
          doc = boot === undefined ? "app" : "navigating";
          readyWaits = false;
          expectAppLoad = boot === undefined;
          renew(url);
        }
        done();
      }, ms),
    );
  };
  /** reloadUnlessSecretGoes for this frame. While the second load waits, every ask waits with it; a page that said the word meanwhile (the app loaded its own again) stays. */
  let again: Promise<boolean> | undefined;
  const asksSecret = (): Promise<boolean> => {
    if (again) return again;
    if (disposed || saysSecrets || loadedAgain) return Promise.resolve(!disposed && saysSecrets);
    loadedAgain = true;
    const wait = (again = openAgain(SECRETS_RETRY_MS, () => saysSecrets).then(() => !disposed && saysSecrets)).finally(() => (again = undefined));
    return wait;
  };
  secretAsks.set(iframe, asksSecret);

  const onLoad = () => {
    if (disposed) return;
    // A document without Alto's script may have taken the page's place: nothing said so, and nothing will. Not told by
    // its hello, which comes by another way than its load, before or after it. The boot page is no page of the app's.
    pointed();
    if (doc === "app" && options.onPageLeft) {
      asked = `left-${++asks}`;
      post({ type: "alto:use", id: asked });
      noScript = setTimeout(() => ((asked = ""), !disposed && options.onPageLeft?.()), NO_SCRIPT_MS);
    }
    options.onDocumentLoad?.();
    if (doc === "navigating") {
      doc = "boot";
      if (readyWaits) {
        readyWaits = false;
        options.onBootReady(post);
      }
    }
    if (expectAppLoad) {
      expectAppLoad = false;
      options.onAppLoad?.();
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (disposed || !origin || event.origin !== origin || event.source !== iframe.contentWindow) return;
    const raw = event.data;
    const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const type = typeof data.type === "string" ? data.type : "";
    if (!type) return;

    if (Object.hasOwn(BOOT_STATES, type)) {
      if (!BOOT_STATES[type].includes(doc)) return;
      switch (type) {
        case "alto:ready":
          readyBoot = typeof data.boot === "number" ? data.boot : 0;
          if (doc === "navigating") readyWaits = true;
          else options.onBootReady(post);
          return;
        case "alto:need-bundle":
          options.onNeedBundle?.(post);
          return;
        case "alto:loaded":
          // The boot page navigates to the app once it hears back, or says alto:go: from here on the frame is the app's.
          doc = "app";
          expectAppLoad = true;
          post({ type: "alto:loaded:reply", ...(options.renews && { goes: true }) });
          options.onBootLoaded(
            {
              hash: typeof data.hash === "string" ? data.hash : undefined,
              primaryPath: typeof data.primaryPath === "string" ? data.primaryPath : undefined,
              bundleHash: typeof data.bundleHash === "string" ? data.bundleHash : undefined,
              identity: data.identity,
              trust: data.trust,
              version: data.version,
              build: data.build,
            },
            post,
          );
          return;
        case "alto:go":
          if (options.renews && expectAppLoad && typeof data.url === "string" && data.url.startsWith(`${origin}/`)) renew(data.url);
          return;
        case "alto:error":
          if (bootUrl && !staleRetried && staleBootPage(bootUrl, readyBoot)) {
            staleRetried = true;
            void openAgain(STALE_RETRY_MS);
            return;
          }
          // The browser's refusal in this page's own words: the frame's are the app's to write.
          if (data.code === STORAGE_BLOCKED) options.onBootError({ message: STORAGE_BLOCKED_MESSAGE, code: STORAGE_BLOCKED }, post);
          else
            options.onBootError(
              {
                message: typeof data.message === "string" ? data.message : undefined,
                code: typeof data.code === "string" ? data.code : undefined,
              },
              post,
            );
          return;
      }
    }

    // Alto's script is in the document that loaded: a page of the app's, which said so itself.
    if (type === "alto:use:reply" && asked && data.id === asked) return pointed();

    if (type === "alto:empty") {
      if (doc !== "app") return;
      expectAppLoad = false;
      if (++empties < MAX_EMPTY) options.onEmpty?.();
      else {
        empties = 0;
        const reason = emptyReason(data.reason);
        options.onStuck(stuck(reason), reason);
      }
      return;
    }

    if (type === "alto:open-external") {
      const id = typeof data.id === "string" ? data.id : "";
      const reply = (failure?: OpenRefusal | void) => {
        if (!disposed && event.source === iframe.contentWindow && event.origin === origin) post({ type: "alto:open-external:reply", id, ...failure });
      };
      const refused = options.refuseOpen?.();
      if (refused) return reply(refused);
      // Open here while the tap still counts. Only a link passed up waits for an answer.
      const opened = (options.openExternal ?? openExternal)(data.url);
      if (typeof opened !== "boolean") void opened.then(reply, () => reply({ error: "unavailable", message: "The link couldn't be opened." }));
      else if (opened) reply();
      else reply({ error: "bad-request", message: "Only https links with no name or password in front of the host can be opened, and of this page's own origin at most those a link may go to." });
      return;
    }

    // The app runs.
    empties = 0;
    // Alto's script says it first on each page of the app's, one the app itself loads again too.
    if (type === "alto:hello" && data.preflight === true) {
      // Whether this page passes a secret on: its own word, which an app can send too, so only reloadUnlessSecretGoes reads it.
      saysSecrets = data.secrets === true;
      // A page of the app's, by its own word: nothing waits for the answer of the document that loaded before it.
      pointed();
      options.onPageLeft?.();
    }
    options.onMessage?.(type, data, event, post);
  };

  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", onLoad);

  return {
    get origin() {
      return origin;
    },
    setOrigin(next) {
      if (disposed || next === origin) return;
      origin = next;
      offPinch();
      offPinch = origin ? forwardFramePinch(iframe, origin) : () => {};
    },
    setColorScheme(next) {
      if (disposed || next === preference) return;
      preference = next;
      unwatchScheme();
      unwatchScheme = watchColorScheme(preference, setScheme);
    },
    openDirect(url, opts) {
      if (disposed) return;
      opens++;
      pointed();
      bootUrl = undefined;
      directUrl = url;
      saysSecrets = false;
      doc = "app";
      readyWaits = false;
      expectAppLoad = true;
      iframe.setAttribute("sandbox", flags);
      iframe.referrerPolicy = "no-referrer";
      applyAllow(opts?.allow);
      iframe.src = url;
    },
    openBoot(url, opts) {
      if (disposed) return;
      opens++;
      pointed();
      bootUrl = url;
      directUrl = undefined;
      saysSecrets = false;
      staleRetried = false;
      readyBoot = 0;
      doc = "navigating";
      readyWaits = false;
      expectAppLoad = false;
      iframe.setAttribute("sandbox", flags);
      iframe.referrerPolicy = "no-referrer";
      applyAllow(opts?.allow);
      renew(url);
    },
    clear(src) {
      if (disposed) return;
      opens++;
      pointed();
      bootUrl = undefined;
      directUrl = undefined;
      saysSecrets = false;
      doc = "app";
      readyWaits = false;
      expectAppLoad = false;
      if (src !== undefined) renew(src);
    },
    post,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (secretAsks.get(iframe) === asksSecret) secretAsks.delete(iframe);
      clearTimeout(noScript);
      unwatchScheme();
      offPinch();
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
    },
  };
}

interface HiddenBootOptions {
  /** Give a suspended page another turn in view. Probes and moves must time out even while hidden. */
  inView?: boolean;
  timeoutMs?: number;
  onOther?: (data: Record<string, unknown>) => void;
  makeError?: (code: string, message: string) => Error;
}

const DEFAULT_HIDDEN_TIMEOUT_MS = 15_000;

/**
 * Opens a sandbox boot page at `url` in a hidden frame, sends what `start` posts once it is ready, and resolves with
 * the first message whose type is in `until` (an alto:error rejects). Shared by the dashboard and
 * @alto-os/shell.
 *
 * A stale boot page's refusal (staleBootPage) opens the frame once more, a second later, and `start` sends again to
 * the fresh page (to the stale one its transfers were copies, so they still hold). Any other page's is the answer.
 */
export function hiddenBootFrame(
  url: string,
  start: (post: FramePost) => void,
  until: string[],
  options: HiddenBootOptions = {},
): { done: Promise<Record<string, unknown>>; cancel: () => void } {
  const origin = new URL(url).origin;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HIDDEN_TIMEOUT_MS;
  // By default an error keeps the frame's code: "no-sandbox" (no answer in time), "cancelled", or the sandbox's own.
  const makeError = options.makeError ?? ((code: string, message: string) => Object.assign(new Error(message), { code }));
  const iframe = document.createElement("iframe");
  let cancel = () => {};
  const done = new Promise<Record<string, unknown>>((resolve, reject) => {
    iframe.setAttribute("sandbox", SANDBOX_FLAGS);
    iframe.setAttribute("aria-hidden", "true");
    iframe.referrerPolicy = "no-referrer";
    iframe.tabIndex = -1;
    iframe.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    let loaded = false;
    let readyWaits = false;
    /** Its BOOT_VERSION as its alto:ready says (none: a page from before it said), and whether it was reopened already. */
    let boot: number | undefined;
    let staleRetried = false;
    const stale = () => !staleRetried && staleBootPage(url, boot);
    // To a stale page, what `start` would transfer is copied instead: kept here, so the send to the fresh page has it.
    const post: FramePost = (msg, transfer = []) => iframe.contentWindow?.postMessage(msg, origin, stale() ? [] : transfer);
    const finish = (error?: Error, value?: Record<string, unknown>) => {
      stopWaiting();
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      iframe.remove();
      if (error) reject(error);
      else resolve(value!);
    };
    const silent = () => finish(makeError("no-sandbox", `The sandbox at ${origin} did not answer.`));
    const timer = options.inView ? undefined : setTimeout(silent, timeoutMs);
    const stopWaiting = options.inView ? watchBoot(timeoutMs, silent) : () => clearTimeout(timer);
    cancel = () => finish(makeError("cancelled", "Cancelled."));
    const onLoad = () => {
      loaded = true;
      if (readyWaits) {
        readyWaits = false;
        start(post);
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      const type = typeof data?.type === "string" ? data.type : "";
      if (type === "alto:ready") {
        boot = typeof data!.boot === "number" ? data!.boot : undefined;
        if (loaded) start(post);
        else readyWaits = true;
      } else if (loaded && until.includes(type)) finish(undefined, data!);
      else if (type === "alto:error") {
        if (stale()) {
          staleRetried = true;
          loaded = false;
          readyWaits = false;
          // Setting src navigates again even to the same URL; the worker serves the page it fetched meanwhile.
          setTimeout(() => iframe.isConnected && (iframe.src = url), STALE_RETRY_MS);
          return;
        }
        const code = typeof data!.code === "string" ? data!.code : "sandbox";
        finish(makeError(code, String(data!.message ?? "The sandbox refused.")));
      } else if (loaded && data) options.onOther?.(data);
    };
    window.addEventListener("message", onMessage);
    iframe.addEventListener("load", onLoad);
    iframe.src = url;
    document.body.append(iframe);
  });
  return { done, cancel };
}


/**
 * Offline-first background check for a URL-hosted signed bundle: reads only the 64 KiB head range and checks whether
 * the published build changed from what the host cached. Offline/unreachable/corrupt responses return "offline" so a
 * working cached copy is never invalidated.
 */
export async function checkHostedHead(
  url: string,
  expected: { did: string; hash?: string; rangeHash?: string },
  options?: { signal?: AbortSignal },
): Promise<{ status: "same" | "offline" | "changed" }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { status: "offline" };
  try {
    const fetcher: typeof fetch = (input, init) => fetch(input, { ...init, signal: options?.signal ?? init?.signal });
    const http = new HttpRangeSource(url, fetcher);
    const head = await readHead(new KeptSource(http)).finally(() => http.stop());
    const did = head.signed.did;
    const hash = hex(head.list.hash);
    const rangeHash = await rangeHashOf(head.block);
    const sameDid = did === expected.did;
    const sameHash =
      (expected.hash === undefined || hash === expected.hash) &&
      (expected.rangeHash === undefined || rangeHash === expected.rangeHash);
    if (sameDid && sameHash) return { status: "same" };
    // Only report a newer/changed build if its head signature checks out, so a broken origin never wipes local cache.
    await verifyHead(head);
    return { status: "changed" };
  } catch {
    return { status: "offline" };
  }
}

export type KeysCheck = { revoked: true; message: string } | { revoked: false; identity?: VerifiedIdentity };

/**
 * Refresh the parent's record alongside a cached open. Only a publisher that no longer lists a signer confirms
 * revocation. An outage leaves the original timestamp in force. Boot and the service worker enforce its expiry.
 */
export async function checkKeys(trust: Trust | undefined): Promise<KeysCheck> {
  const identity = trust?.identity;
  if (!identity || identity.method === "key" || (typeof navigator !== "undefined" && !navigator.onLine)) return { revoked: false };
  // A check time not yet come counts as never (asTrust clamps it the same way).
  const age = Date.now() - identity.verifiedAt;
  if (age >= 0 && age < KEYS_RECHECK_MS) return { revoked: false };
  try {
    const next = await checkIdentity(identity.id, identity.signers);
    return { revoked: false, identity: next };
  } catch (error) {
    return error instanceof IdentityError ? { revoked: true, message: error.message } : { revoked: false };
  }
}

/** Keep checking while the frame is alive, including when a device comes back online. */
export function watchKeys(trust: Trust | undefined, changed: (next: Trust, revoked: boolean) => void): () => void {
  if (!trust?.identity || trust.identity.method === "key") return () => {};
  let current = trust;
  let stopped = false;
  let checking = false;
  const read = async () => {
    if (stopped || checking) return;
    checking = true;
    const result = await checkKeys(current);
    checking = false;
    if (stopped || (!result.revoked && !result.identity)) return;
    // An open after a confirmed revocation must check with the publisher even if now offline.
    current = { ...current, identity: result.revoked ? { ...current.identity!, verifiedAt: 0 } : result.identity };
    if (result.revoked) stop();
    changed(current, result.revoked);
  };
  const timer = setInterval(read, KEYS_RECHECK_MS);
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener("online", read);
  };
  window.addEventListener("online", read);
  void read();
  return stop;
}

const sameKeys = (a: VerifiedIdentity, b: VerifiedIdentity) =>
  a.id === b.id && [a.signers, a.keys].every((list, i) => {
    const other = [b.signers, b.keys][i]!;
    return list.length === other.length && list.every((k, j) => k === other[j]);
  });

/**
 * The trust to keep from a boot page's answer (AUI-888). The boot page shares its origin with the app's code, which
 * can answer in its place, so its identity goes in only as the parent's own read of the DID confirms it (checkIdentity
 * against the keys the DID lists now, at the parent's clock); an answer for another DID, or one the parent can't
 * confirm, keeps what the parent had. The same keys as kept confirm nothing new: the kept read (and its time) stays,
 * and the parent's own checks (watchKeys) renew it.
 */
export async function confirmTrust(did: string, kept: Trust | undefined, answered: Trust | undefined): Promise<Trust | undefined> {
  const said = answered?.identity;
  const known = kept?.identity;
  if (!answered || !said || said.id !== did) return kept;
  // Only the identity, read here: nothing else the answer says is kept (its `highest` is the app's word; the parent's
  // own stays).
  const highest = kept?.highest ? { highest: kept.highest } : {};
  if (known && sameKeys(known, said)) return { ...highest, identity: known };
  try {
    const own = await checkIdentity(did, said.signers);
    return { ...highest, identity: own };
  } catch {
    return kept;
  }
}
