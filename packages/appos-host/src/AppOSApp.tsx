import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  embedApp,
  type Capability,
  type Embed,
  type EmbedError,
  type EmbedOptions,
  type EmbeddedApp,
  type PermissionRequest,
} from "./embed.ts";
import { BASE_FRAME_ALLOW } from "../../../src/lib/swbn/manifest.ts";

export interface AppOSAppProps extends Omit<EmbedOptions, "src"> {
  /** The bundle: a signed .swbn (URL or bytes) or an unsigned .wbn URL on this site. A new value reloads the app. */
  src: EmbedOptions["src"];
  className?: string;
  style?: CSSProperties;
  /** The frame's accessible name. Default: the app's name. */
  title?: string;
}

const LABELS: Record<Capability, string> = { ai: "use AI", clipboard: "read your clipboard" };

/**
 * An appOS app in a sandboxed frame, with this page as its shell. `services`
 * answer its capability calls; `permissions` are the defaults ("prompt" when
 * missing). Without onPermissionRequest, a "prompt" shows a small built-in
 * question over the frame. `colorScheme` ("light", "dark", default
 * "system") is the app's light or dark; pass the site's theme to have the
 * app follow it. Changing services, permissions, colorScheme or callbacks
 * doesn't reload the app; changing `src` or `sandbox` does.
 */
export function AppOSApp({ src, sandbox, className, style, title, ...live }: AppOSAppProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const embed = useRef<Embed | null>(null);
  const [app, setApp] = useState<EmbeddedApp>();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<EmbedError>();
  const [prompt, setPrompt] = useState<{ request: PermissionRequest; answer: (yes: boolean) => void }>();

  const liveOptions = {
    ...live,
    onVerified: (a: EmbeddedApp) => {
      setApp(a);
      live.onVerified?.(a);
    },
    onLoad: (a: EmbeddedApp) => {
      setLoaded(true);
      live.onLoad?.(a);
    },
    onError: (e: EmbedError) => {
      setError(e);
      live.onError?.(e);
    },
    onPermissionRequest:
      live.onPermissionRequest ??
      ((request: PermissionRequest) => new Promise<boolean>((answer) => setPrompt({ request, answer }))),
  };
  const latest = useRef(liveOptions);
  latest.current = liveOptions;

  useEffect(() => {
    embed.current?.update(latest.current);
  });

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    setApp(undefined);
    setLoaded(false);
    setError(undefined);
    const e = embedApp(iframe, { ...latest.current, src, sandbox });
    embed.current = e;
    return () => {
      e.destroy();
      embed.current = null;
      setPrompt((p) => {
        p?.answer(false);
        return undefined;
      });
    };
  }, [src, sandbox]);

  const answer = (yes: boolean) => {
    prompt?.answer(yes);
    setPrompt(undefined);
  };

  return (
    <div
      className={className}
      // The loading, error and permission overlays follow the app's scheme too.
      style={{ position: "relative", colorScheme: live.colorScheme && live.colorScheme !== "system" ? live.colorScheme : undefined, ...style }}
      data-appos-app={app?.id}
    >
      <iframe
        ref={frame}
        title={title ?? app?.name ?? "appOS app"}
        allow={BASE_FRAME_ALLOW.join("; ")}
        style={{ border: 0, width: "100%", height: "100%", display: "block", visibility: loaded ? "visible" : "hidden" }}
      />
      {!loaded && !error && (
        <div role="status" style={overlay}>
          Loading {app?.name ?? "app"}…
        </div>
      )}
      {error && (
        <div role="alert" style={overlay}>
          <p style={{ maxWidth: 420, margin: 0 }}>{error.message}</p>
        </div>
      )}
      {prompt && (
        <div role="dialog" aria-label="Permission" style={{ ...overlay, background: "rgba(0,0,0,0.35)" }}>
          <div style={card}>
            <p style={{ margin: "0 0 12px" }}>
              <strong>{prompt.request.app.name}</strong> wants to {LABELS[prompt.request.capability]}.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" onClick={() => answer(false)}>
                Don't allow
              </button>
              <button type="button" onClick={() => answer(true)}>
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
