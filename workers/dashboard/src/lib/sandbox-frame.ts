// Shared sandbox iframe core for both appOS's shell (sandbox.ts, origins.ts) and @assistant-ui/appos-host
// (embed.ts, copies.ts): boot-page document gating (AUI-874), direct-open + appos:empty fallback, hidden boot
// frames, color-scheme + pinch forwarding, external links, and offline-first background head checks.
//
// Shared by dashboard and @assistant-ui/appos-host, so it imports only from lightweight local/swbn helpers.
import { watchColorScheme, type ColorSchemePreference } from "./color-scheme.ts";
import { openExternal } from "./external-link.ts";
import { forwardFramePinch } from "./frame-pinch.ts";
import { HEAD_READ, hex, HttpRangeSource, readHead, sha256, verifyHead, type RangeHead } from "./swbn/range.ts";

/** The iframe's sandbox flags: shared by appOS app frames, hidden boot frames, and @assistant-ui/appos-host embeds. */
export const SANDBOX_FLAGS = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";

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
 * The sandbox's verified quick-open URL (workers/sandbox/src/sw.ts quickOpen): opens `path` directly without boot.html
 * only if the sandbox's service worker serves `bundleHash`, else answers the empty page (appos:empty) so the host boots.
 */
export function directOpenUrl(origin: string, bundleHash: string, path: string): string {
  return `${origin}/__appos/open?bundle=${encodeURIComponent(bundleHash)}&path=${encodeURIComponent(path)}`;
}

export interface BootErrorData {
  message?: string;
  code?: string;
}

type DocState = "app" | "navigating" | "boot";

// The boot page's messages, from any other document (the app's own page, on the same origin and window): ignored.
// Its appos:ready may come before its load (it waits for it), and so may an error (an origin that can't run apps).
const BOOT_STATES: Record<string, readonly DocState[]> = {
  "appos:ready": ["navigating", "boot"],
  "appos:error": ["navigating", "boot"],
  "appos:need-bundle": ["boot"],
  "appos:loaded": ["boot"],
};

export interface SandboxFrameOptions {
  /** Initial color scheme preference for the frame's CSS color-scheme. Default "system". */
  colorScheme?: ColorSchemePreference;
  /** When true, trackpad pinches over the frame aren't forwarded into it (dashboard canvas mode). */
  pinchBlocked?: () => boolean;
  /** Preserve the iframe's original `allow` attribute and restore it on dispose(). */
  restoreAllow?: boolean;
  /** Boot page has loaded and announced appos:ready; send the open/load command now. */
  onBootReady: (post: FramePost) => void;
  /** Boot page asked for the whole bundle bytes (appos:need-bundle). */
  onNeedBundle?: (post: FramePost) => void;
  /** Boot page verified the bundle and is navigating to the app (appos:loaded:reply is sent automatically). */
  onBootLoaded: (data: BootLoadedData, post: FramePost) => void;
  /** Boot page reported an error (appos:error). */
  onBootError: (data: BootErrorData, post: FramePost) => void;
  /** Direct open found nothing stored (or Firefox without ancestorOrigins); fall back to booting. */
  onEmpty?: () => void;
  /** Fired on every iframe load event (before onAppLoad). */
  onDocumentLoad?: () => void;
  /** Fired when the app's own document finishes loading (direct open or after appos:loaded). */
  onAppLoad?: () => void;
  /** All app-level messages from this frame's origin (after boot messages and appos:open-external). */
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
 * Mounts the shared sandbox iframe lifecycle onto `iframe`: sandbox attributes, color-scheme, pinch forwarding,
 * AUI-874 boot-page gating, direct-open + appos:empty fallback, and appos:open-external.
 */
export function createSandboxFrame(iframe: HTMLIFrameElement, options: SandboxFrameOptions): SandboxFrame {
  let origin = "";
  let doc: DocState = "app";
  let readyWaits = false;
  let expectAppLoad = false;
  let disposed = false;

  const ownAllow = iframe.allow;
  iframe.setAttribute("sandbox", SANDBOX_FLAGS);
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

  const onLoad = () => {
    if (disposed) return;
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
        case "appos:ready":
          if (doc === "navigating") readyWaits = true;
          else options.onBootReady(post);
          return;
        case "appos:need-bundle":
          options.onNeedBundle?.(post);
          return;
        case "appos:loaded":
          // The boot page navigates to the app once it hears back: from here on the frame is the app's.
          doc = "app";
          expectAppLoad = true;
          post({ type: "appos:loaded:reply" });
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
        case "appos:error":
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

    if (type === "appos:empty") {
      if (doc !== "app") return;
      expectAppLoad = false;
      options.onEmpty?.();
      return;
    }

    if (type === "appos:open-external") {
      // Synchronous, so the tap that sent it still counts as a gesture (external-link.ts).
      const id = typeof data.id === "string" ? data.id : "";
      if (openExternal(data.url)) post({ type: "appos:open-external:reply", id });
      else post({ type: "appos:open-external:reply", id, error: "bad-request", message: "Only https links can be opened." });
      return;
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
      offPinch = origin ? forwardFramePinch(iframe, origin, options.pinchBlocked) : () => {};
    },
    setColorScheme(next) {
      if (disposed || next === preference) return;
      preference = next;
      unwatchScheme();
      unwatchScheme = watchColorScheme(preference, setScheme);
    },
    openDirect(url, opts) {
      if (disposed) return;
      doc = "app";
      readyWaits = false;
      expectAppLoad = true;
      iframe.setAttribute("sandbox", SANDBOX_FLAGS);
      iframe.referrerPolicy = "no-referrer";
      applyAllow(opts?.allow);
      iframe.src = url;
    },
    openBoot(bootUrl, opts) {
      if (disposed) return;
      doc = "navigating";
      readyWaits = false;
      expectAppLoad = false;
      iframe.setAttribute("sandbox", SANDBOX_FLAGS);
      iframe.referrerPolicy = "no-referrer";
      applyAllow(opts?.allow);
      iframe.src = bootUrl;
    },
    clear(src) {
      if (disposed) return;
      doc = "app";
      readyWaits = false;
      expectAppLoad = false;
      if (src === null) iframe.removeAttribute("src");
      else if (src !== undefined) iframe.src = src;
    },
    post,
    dispose() {
      if (disposed) return;
      disposed = true;
      unwatchScheme();
      offPinch();
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      if (options.restoreAllow) iframe.allow = ownAllow;
    },
  };
}

export interface HiddenBootOptions {
  timeoutMs?: number;
  onOther?: (data: Record<string, unknown>) => void;
  makeError?: (code: string, message: string) => Error;
}

const DEFAULT_HIDDEN_TIMEOUT_MS = 15_000;

/**
 * Opens a sandbox boot page at `url` in a hidden frame, sends what `start` posts once it is ready, and resolves with
 * the first message whose type is in `until` (an appos:error rejects). Shared by dashboard (origins.ts, sandbox.ts)
 * and @assistant-ui/appos-host (copies.ts).
 */
export function hiddenBootFrame(
  url: string,
  start: (post: FramePost) => void,
  until: string[],
  options: HiddenBootOptions = {},
): { done: Promise<Record<string, unknown>>; cancel: () => void } {
  const origin = new URL(url).origin;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HIDDEN_TIMEOUT_MS;
  const makeError = options.makeError ?? ((_code: string, message: string) => new Error(message));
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
    const post: FramePost = (msg, transfer = []) => iframe.contentWindow?.postMessage(msg, origin, transfer);
    const finish = (error?: Error, value?: Record<string, unknown>) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      iframe.remove();
      if (error) reject(error);
      else resolve(value!);
    };
    const timer = setTimeout(() => finish(makeError("no-sandbox", `The sandbox at ${origin} did not answer.`)), timeoutMs);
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
      if (type === "appos:ready") {
        if (loaded) start(post);
        else readyWaits = true;
      } else if (loaded && until.includes(type)) finish(undefined, data!);
      else if (type === "appos:error") {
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

export type HostedHeadCheck =
  | { status: "same" | "offline" }
  | { status: "changed"; head: RangeHead; did: string; hash: string; rangeHash: string };

/**
 * Offline-first background check for a URL-hosted signed bundle: reads only the 64 KiB head range and checks whether
 * the published build changed from what the host cached. Offline/unreachable/corrupt responses return "offline" so a
 * working cached copy is never invalidated.
 */
export async function checkHostedHead(
  url: string,
  expected: { did: string; hash?: string; rangeHash?: string },
  options?: { signal?: AbortSignal; fetcher?: typeof fetch },
): Promise<HostedHeadCheck> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { status: "offline" };
  try {
    const baseFetch = options?.fetcher ?? fetch;
    const fetcher: typeof fetch = (input, init) => baseFetch(input, { ...init, signal: options?.signal ?? init?.signal });
    const head = await readHead(new HttpRangeSource(url, fetcher), HEAD_READ);
    const did = head.signed.webBundleId;
    const hash = hex(head.list.wbn);
    const rangeHash = `range:${hex(await sha256(head.block))}`;
    const sameDid = did === expected.did;
    const sameHash =
      (expected.hash === undefined || hash === expected.hash) &&
      (expected.rangeHash === undefined || rangeHash === expected.rangeHash);
    if (sameDid && sameHash) return { status: "same" };
    // Only report a newer/changed build if its head signature checks out, so a broken origin never wipes local cache.
    await verifyHead(head);
    return { status: "changed", head, did, hash, rangeHash };
  } catch {
    return { status: "offline" };
  }
}
