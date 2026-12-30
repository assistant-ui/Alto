import { useEffect, useRef, useState } from "react";
import { stillOf } from "./still";

/** HTML this app doesn't trust, drawn in the sandboxed frame inside /frame.html: with no script and nothing from another site unless it is `running`. `runs`: a new number starts the same HTML again. `onHeight`: how high what React draws in it is, which is only ever taken as a number. */
export function Frame({ html, running, runs, dark, title, className, onHeight }: { html: string; running: boolean; runs?: number; dark: boolean; title: string; className: string; onHeight?: (height: number) => void }) {
  const outer = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!onHeight) return;
    const heard = (e: MessageEvent) => {
      const height = (e.data as { sandboxHeight?: unknown } | null)?.sandboxHeight;
      if (typeof height === "number" && Number.isFinite(height) && e.source && e.source === outer.current?.contentDocument?.querySelector("iframe")?.contentWindow) onHeight(height);
    };
    addEventListener("message", heard);
    return () => removeEventListener("message", heard);
  }, [onHeight]);
  // Counted: a frame moved to another place on the page loads again, empty.
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    const frame = loads ? outer.current?.contentDocument : undefined;
    const inner = frame?.querySelector("iframe");
    if (!frame || !inner) return;
    // Both frames in the page's own light or dark, so the card shows through where the HTML sets no ground.
    const scheme = dark ? "dark" : "light";
    frame.documentElement.style.colorScheme = scheme;
    // Never with allow-same-origin: with scripts it would be no sandbox.
    inner.setAttribute("sandbox", running ? "allow-scripts allow-forms" : "");
    inner.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${scheme}">${running ? html : stillOf(html)}`;
  }, [loads, html, running, runs, dark]);
  return <iframe ref={outer} className={className} title={title} src="/frame.html" onLoad={() => setLoads((n) => n + 1)} />;
}
