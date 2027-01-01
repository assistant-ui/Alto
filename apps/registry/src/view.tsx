// A component somebody added, running from its files as they are given. It is code this app doesn't trust, so it runs in
// the shared sandboxed frame, and only once a person asked for it.
import { errorText } from "alto-ui/error-text";
import { BENDS } from "alto-ui/kit";
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import geistUrl from "../../../packages/ui/fonts/geist-latin-wght-normal.woff2?url";
import { componentsOf, examplePage } from "../../shared/sandbox/react";
import { Frame } from "../../shared/sandbox/frame";
import { EXAMPLE, type SandboxFile } from "../shared/item";
import type { GlassNote } from "./frame-glass";
import { useGlass } from "./glass";

/** What it stands on and is written in, where it says nothing else: the kit's, as its pieces beside it have. */
const LOOK = "<style>html { background: light-dark(#fafafa, #181818); } body { font: 400 13px/18px Geist, system-ui, sans-serif; -webkit-font-smoothing: antialiased; color: light-dark(#171717, #f3f3f3); }</style>";
let font: Promise<string> | undefined;
/** Geist, written into the page: the frame has no origin, so the app's own files don't load as a font there. Without it the text is the system's. */
const geist = () =>
  (font ??= fetch(geistUrl)
    .then(async (answer) => `<style>@font-face { font-family: Geist; font-weight: 100 900; src: url(data:font/woff2;base64,${(new Uint8Array(await answer.arrayBuffer()) as Uint8Array & { toBase64(): string }).toBase64()}) format("woff2"); }</style>`)
    .catch(() => ((font = undefined), "")));

/** Trying again changes nothing about this one. */
const NONE = "Export a component from a .tsx file to see it here.";
/** The component as a page: its example.tsx, or with none its first component by itself. */
export async function pageOf(files: SandboxFile[]): Promise<string> {
  const own = files.filter((f) => f.path !== EXAMPLE);
  const example = files.find((f) => f.path === EXAMPLE)?.text.trim();
  const first = componentsOf(own)[0]?.name;
  if (!example && !first) throw new Error(NONE);
  return examplePage(own, example || `<${first} />`, LOOK);
}

/** The list needs its last measured heights before it restores the scroll position after editing. */
export const PreviewHeights = createContext<Map<string, number> | null>(null);

/** `fill`: as high as where it is, not as what it draws. */
export function View({ id, files, dark, title, runs, fill }: { id?: string; files: SandboxFile[]; dark: boolean; title: string; runs?: number; fill?: boolean }) {
  const [html, setHtml] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  const heights = useContext(PreviewHeights);
  const [height, setHeight] = useState(() => (id ? heights?.get(id) : undefined) ?? 144);
  const box = useRef<HTMLDivElement>(null);
  /** It starts as it comes near the screen: one press runs every component there is, and each loads all of React. */
  const [near, setNear] = useState(false);
  useEffect(() => {
    const look = new IntersectionObserver((told) => told.some((at) => at.isIntersecting) && (setNear(true), look.disconnect()), { root: box.current!.closest(".page"), rootMargin: "200px" });
    look.observe(box.current!);
    return () => look.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let gone = false;
    setProblem(undefined);
    Promise.all([pageOf(files), geist()]).then(
      (made) => !gone && setHtml(made.join("")),
      (e: unknown) => !gone && setProblem(errorText(e)),
    );
    return () => void (gone = true);
  }, [files, runs, tries, near]);
  const glass = useGlass();
  /** Tells the frame whether glass is on. */
  const tell = useEffectEvent(() => {
    const look = getComputedStyle(document.documentElement);
    const note: GlassNote = { glass, bends: BENDS, surface: look.getPropertyValue("--kit-surface"), shadow: look.getPropertyValue("--shadow-glass") };
    box.current?.querySelector("iframe")?.contentDocument?.querySelector("iframe")?.contentWindow?.postMessage(note, "*");
  });
  useEffect(() => tell(), [glass]);
  // It says how high it is as it starts, so then it is there to be told. Told the same again, it does nothing.
  const tall = useCallback((said: number) => {
    const next = Math.min(480, Math.max(88, Math.ceil(said)));
    if (id) heights?.set(id, next);
    setHeight(next);
    tell();
  }, [heights, id]);
  if (problem)
    return (
      <div className="view-problem" role="alert">
        <p>{problem}</p>
        {problem !== NONE && (
          <button type="button" className="outline-btn" onClick={() => setTries((n) => n + 1)}>
            Try again
          </button>
        )}
      </div>
    );
  return <div ref={box} className="view" style={{ height: fill ? "100%" : height }}>{html && <Frame className="view-frame" title={title} html={html} running runs={runs} dark={dark} onHeight={tall} />}</div>;
}
