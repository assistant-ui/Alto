import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  embedApp,
  type Capability,
  type Embed,
  EmbedError,
  type EmbedOptions,
  type EmbeddedApp,
  type PermissionRequest,
} from "./embed.ts";
import { shownName } from "../../protocol/src/shown-name.ts";
import { STORAGE_BLOCKED, STORAGE_BLOCKED_MESSAGE } from "../../protocol/src/storage-blocked.ts";

export interface AltoAppProps extends Omit<EmbedOptions, "src"> {
  /** The bundle: a signed .wbn (URL or bytes) or an unsigned .wbn URL on this site. A new value reloads the app. */
  src: EmbedOptions["src"];
  className?: string;
  style?: CSSProperties;
  /** The frame's accessible name. Default: the app's name. */
  title?: string;
}

const LABELS: Record<Capability, string> = { ai: "use AI", clipboard: "read your clipboard" };
/** The errors a visitor can do something about, in words for them. */
const SHOWN: Partial<Record<string, string>> = {
  [STORAGE_BLOCKED]: STORAGE_BLOCKED_MESSAGE,
  "network-not-limited": "This browser can't keep this app from other servers, so it isn't opened here. A current Chrome can.",
  "network-not-checked": "This app couldn't be checked, so it isn't opened. Look at your connection, then try again.",
  framed: "This app doesn't open inside another site's page. Open this page by itself.",
  "too-many": "This app is open too often on this site. Close it in another place or tab, then try again.",
};
/** How long Allow waits after the question shows, so a click meant for the app can't land on it. */
const ALLOW_DELAY_MS = 600;

/** What `src` names, for the frame's effect: a URL by its href, an app from a URL by its URL and start path. */
const srcKey = (src: EmbedOptions["src"]) =>
  src instanceof URL ? src.href : typeof src === "object" && src !== null && "remote" in src ? `remote:${String(src.remote)} ${src.start ?? ""}` : src;

/**
 * An Alto app in a sandboxed frame. Changing `path` opens a new frame.
 * This page acts as its shell. `services`
 * answer its capability calls; `permissions` are the defaults ("prompt" when
 * missing). Without onPermissionRequest, a "prompt" shows a small built-in
 * question over the frame. `colorScheme` ("light", "dark", default
 * "system") is the app's light or dark; pass the site's theme to have the
 * app follow it. Changing `data`, `services`, `colorScheme` or callbacks
 * such as `onAnswer` or `onHeight` doesn't reload the app. Taking away a clipboard grant can.
 * Changing `src`, `did`, `sandbox`, `salt` or `unstable_network` does.
 */
export function AltoApp({ src, path, did, sandbox, salt, unstable_network, className, style, title, ...live }: AltoAppProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const embed = useRef<Embed | null>(null);
  const [app, setApp] = useState<EmbeddedApp>();
  const [loaded, setLoaded] = useState(false);
  /** Set once mounted: a server renders the same markup for every browser. */
  const [firefox, setFirefox] = useState(false);
  const [error, setError] = useState<EmbedError>();
  /** How often the person pressed Try again: each starts a new embed. */
  const [tries, setTries] = useState(0);
  const [prompt, setPrompt] = useState<{ request: PermissionRequest; answer: (yes: boolean) => void }>();
  // Armed for one prompt: a prompt that replaces another starts its own delay, from its first render.
  const [armedFor, setArmedFor] = useState<typeof prompt>();
  const armed = !!prompt && armedFor === prompt;
  useEffect(() => {
    if (!prompt) return;
    const t = setTimeout(() => setArmedFor(prompt), ALLOW_DELAY_MS);
    return () => clearTimeout(t);
  }, [prompt]);

  const liveOptions = {
    ...live,
    onVerified: (a: EmbeddedApp) => {
      setApp(a);
      live.onVerified?.(a);
    },
    onLoad: (a: EmbeddedApp) => {
      setLoaded(true);
      // A slow boot can load after the no-sandbox timer said it failed: the app runs, so its error goes.
      setError(undefined);
      live.onLoad?.(a);
    },
    onError: (e: EmbedError) => {
      // The site's visitors get plain words; the detail is the developer's (onError, and here the console).
      console.error(e);
      setError(e);
      live.onError?.(e);
    },
    onPermissionRequest:
      live.onPermissionRequest ??
      // One question shows at a time: one it replaces is answered no, so the app's earlier ask settles.
      ((request: PermissionRequest) =>
        new Promise<boolean>((answer) =>
          setPrompt((prev) => {
            prev?.answer(false);
            return { request, answer };
          }),
        )),
  };
  const latest = useRef(liveOptions);
  latest.current = liveOptions;

  const invalidOptions = (cause: unknown) => {
    if (!(cause instanceof TypeError || cause instanceof RangeError)) throw cause;
    setLoaded(false);
    latest.current.onError(new EmbedError("invalid-options", cause.message));
  };
  useEffect(() => {
    try {
      embed.current?.update(latest.current);
    } catch (cause) {
      // An invalid replacement must not leave the previous site's tools callable.
      embed.current?.destroy();
      embed.current = null;
      invalidOptions(cause);
    }
  });

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    setFirefox(navigator.userAgent.includes("Firefox/"));
    setApp(undefined);
    setLoaded(false);
    setError(undefined);
    try {
      embed.current = embedApp(iframe, { ...latest.current, src, path, did, sandbox, salt, unstable_network });
    } catch (cause) {
      invalidOptions(cause);
    }
    return () => {
      embed.current?.destroy();
      embed.current = null;
      setPrompt((p) => {
        p?.answer(false);
        return undefined;
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a URL or an app from a URL by what it names, not the object
  }, [srcKey(src), path, did, sandbox, salt, unstable_network, tries]);

  const answer = (yes: boolean) => {
    prompt?.answer(yes);
    setPrompt(undefined);
  };

  return (
    <div
      className={className}
      // The loading, error and permission overlays follow the app's scheme too.
      style={{ position: "relative", colorScheme: live.colorScheme && live.colorScheme !== "system" ? live.colorScheme : undefined, ...style }}
      data-alto-app={app?.id}
    >
      <iframe
        key={typeof path === "string" ? path : undefined}
        ref={frame}
        title={title ?? app?.name ?? "Alto app"}
        // Until the app is shown its frame can't be seen or reached, but it is painted: the app is shown at its first
        // paint, and Chrome reports none for a hidden frame. Firefox lets an app in a painted frame take the focus from
        // this page, inert or not, so there it is hidden, and the app's page says when it has something to show.
        inert={!loaded}
        style={{ border: 0, width: "100%", height: "100%", display: "block", opacity: loaded ? undefined : 0.001, visibility: firefox && !loaded ? "hidden" : undefined }}
      />
      {!loaded && !error && (
        <div role="status" style={overlay}>
          Loading {app?.name ?? "app"}…
        </div>
      )}
      {error && (
        <div role="alert" style={{ ...overlay, flexDirection: "column", gap: 12 }}>
          <p style={{ maxWidth: 420, margin: 0 }}>{SHOWN[error.code] ?? "This app couldn't load."}</p>
          <button type="button" onClick={() => setTries((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {prompt && (
        <div role="dialog" aria-label="Permission" style={{ ...overlay, background: "rgba(0,0,0,0.35)" }}>
          <div style={card}>
            <p style={{ margin: "0 0 12px" }}>
              <strong>{shownName(prompt.request.app.name, prompt.request.app.id)}</strong> wants to {LABELS[prompt.request.capability]}.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" onClick={() => answer(false)}>
                Don't allow
              </button>
              <button type="button" disabled={!armed} onClick={() => armed && answer(true)}>
                Allow
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const overlay: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  textAlign: "center",
  font: "14px/1.4 system-ui, sans-serif",
};

const card: CSSProperties = {
  background: "Canvas",
  color: "CanvasText",
  borderRadius: 10,
  padding: 16,
  maxWidth: 360,
  boxShadow: "0 8px 30px rgba(0,0,0,0.25)",
  textAlign: "left",
};
