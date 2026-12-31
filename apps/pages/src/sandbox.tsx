// A sandbox in a page: a small web page in files, shown running over them. Its head has two tabs, Preview and Code.
// Code is the files as a tree beside the text of the one that is open, as Library shows an app's code, but to type in
// (apps/shared/sandbox/code-field.tsx); Preview is the files' page drawn in a frame, or the React app they are (apps/shared/sandbox/react.ts). What it holds is
// the block's text (doc.ts's sandboxText), which main.tsx hands it and takes back whole at every change.
import { ArrowLeft02Icon, ArrowRight02Icon, CursorRectangleSelection02Icon, Globe02Icon, MoreHorizontalIcon, PlayIcon, ReloadIcon, SourceCodeIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Line, Menu, Segments } from "alto-ui/kit";
import { radioKeys } from "alto-ui/keys";
import { fromTable } from "alto-ui/from-table";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { SANDBOX, type SandboxFile } from "../../shared/sandbox/files";
import { MAX, sandboxText } from "../shared/doc";
import { filesOf } from "./clip";
import { appOf, reactPage, waiting } from "../../shared/sandbox/react";
import { FileEditor } from "../../shared/sandbox/file-editor";
import { LATER, namesOthers, needsRun } from "../../shared/sandbox/still";
import { Frame } from "../../shared/sandbox/frame";
import "./sandbox.css";

/** What a file is served as, by how its path ends: for the ones a page names as a picture or an icon. */
const TYPES: Record<string, string> = { svg: "image/svg+xml", css: "text/css", js: "text/javascript", mjs: "text/javascript", json: "application/json", html: "text/html" };

/**
 * The files as the one page a frame can show: index.html, or the first page there is, with what it names among the
 * files written into it. A stylesheet it links becomes a style element, a script it names becomes that script, and
 * anything else it names (a picture, an icon) becomes the file itself as a data: address. A path is read from the
 * page's own folder, as a browser reads it. A script's `import` of another file isn't followed: a frame that is
 * written into has no folder to import from.
 */
export function pageOf(files: SandboxFile[]): string {
  const index = files.find((f) => f.path === "index.html") ?? files.find((f) => /\.html?$/i.test(f.path));
  if (!index) return "";
  if (files.length === 1) return index.text;
  const doc = new DOMParser().parseFromString(index.text, "text/html");
  const folder = index.path.slice(0, index.path.lastIndexOf("/") + 1);
  const named = (ref: string | null) => {
    if (!ref || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return undefined;
    const parts: string[] = [];
    for (const part of (ref.startsWith("/") ? ref : folder + ref).split(/[?#]/)[0]!.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return files.find((f) => f.path === parts.join("/"));
  };
  for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
    const file = named(link.getAttribute("href"));
    if (!file) continue;
    const style = doc.createElement("style");
    style.textContent = file.text;
    link.replaceWith(style);
  }
  for (const script of doc.querySelectorAll("script[src]")) {
    const file = named(script.getAttribute("src"));
    if (!file) continue;
    script.removeAttribute("src");
    script.textContent = file.text;
  }
  for (const el of doc.querySelectorAll("[src], link[href]")) {
    const at = el.hasAttribute("src") ? "src" : "href";
    const file = named(el.getAttribute(at));
    if (file) el.setAttribute(at, `data:${fromTable(TYPES, file.path.split(".").pop()!.toLowerCase()) ?? "text/plain"};charset=utf-8,${encodeURIComponent(file.text)}`);
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** Preview and Code, for a sandbox and a grid's cell: the kit's Segments. `strip`: a browser's tabs instead. */
export function Tabs({ label, code, strip, onCode }: { label: string; code: boolean; strip?: boolean; onCode: (code: boolean) => void }) {
  if (!strip)
    return (
      <div className="view-tabs">
        <Segments label={label} value={code ? "code" : "preview"} options={[{ value: "preview", label: "Preview" }, { value: "code", label: "Code" }]} onChange={(to) => onCode(to === "code")} />
      </div>
    );
  return (
    <div className="sandbox-tabs" role="radiogroup" aria-label={label} onKeyDown={(e) => radioKeys(e, (i) => onCode(i === 1))}>
      {[false, true].map((is) => (
        <button key={String(is)} type="button" role="radio" tabIndex={is === code ? 0 : -1} aria-checked={is === code} onClick={() => onCode(is)}>
          <Icon name={is ? SourceCodeIcon : Globe02Icon} size={14} />
          {is ? "Code" : "Preview"}
        </button>
      ))}
    </div>
  );
}

/** What a sandbox page's bar goes between: its headings, `at` the one being read. */
export type Places = { all: { id: string; text: string }[]; at: string | undefined; onGo: (id: string) => void };
/** How wide what is previewed is, as the bar's menu names it: as wide as its place, or a device's. */
const WIDTHS: [string, number | undefined][] = [["Full width", undefined], ["Tablet", 768], ["Phone", 375]];
/**
 * The head of a sandbox and of a sandbox page, as a browser's: three dots and the two tabs over a bar with Run, what is
 * shown where the address is, and a menu. `scripted`: there is something to run. `places`: arrows to the one before and
 * after, and the address a menu of them all. `onAnnotate`: starts a comment on what is shown; `annotating` while the
 * person picks what about. `width`: how wide what is previewed is.
 */
export function SandboxHead({ label, name, code, edited, running, scripted, others, places, annotating, width, onWidth, onAnnotate, onCode, onRun, onStop }: { label: string; name: string; code: boolean; edited: boolean; running: boolean; scripted: boolean; /** It names something on another site. */ others?: boolean; places?: Places; annotating?: boolean; width: number | undefined; onWidth: (width: number | undefined) => void; onAnnotate?: () => void; onCode: (code: boolean) => void; onRun: () => void; onStop: () => void }) {
  const at = places ? places.all.findIndex((p) => p.id === places.at) : -1;
  const step = (by: -1 | 1) => places?.all[at + by];
  const address = <span className="sandbox-name">{places?.all[at]?.text || name}</span>;
  return (
    <div className="sandbox-head">
      <div className="sandbox-strip">
        <span className="sandbox-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <Tabs strip label={label} code={code} onCode={onCode} />
        <span className="sandbox-note">{running ? (edited ? "Edited since it ran" : "") : others ? LATER : scripted ? "Scripts are off" : ""}</span>
      </div>
      <div className="sandbox-bar">
        <div className="pill">
          <span className="sandbox-steps">
            <IconButton icon={ArrowLeft02Icon} label="Back" disabled={!step(-1)} onClick={() => places!.onGo(step(-1)!.id)} />
            <IconButton icon={ArrowRight02Icon} label="Forward" disabled={!step(1)} onClick={() => places!.onGo(step(1)!.id)} />
            <span className="pill-line" />
          </span>
          <IconButton icon={running ? ReloadIcon : PlayIcon} label={running ? "Reload" : "Run"} onClick={onRun} />
        </div>
        {onAnnotate && (
          <button type="button" className="pill sandbox-annotate" aria-label="Annotate" aria-pressed={!!annotating} onClick={onAnnotate}>
            <Icon name={CursorRectangleSelection02Icon} size={16} />
            <span>Annotate</span>
          </button>
        )}
        {places?.all.length ? (
          <Menu label="Go to" align="center" width={240} trigger={<button type="button" className="pill sandbox-address">{address}</button>}>
            {places.all.map((p) => (
              <Item key={p.id} onSelect={() => places.onGo(p.id)}>
                {p.text || "Untitled"}
              </Item>
            ))}
          </Menu>
        ) : (
          <div className="pill sandbox-address">{address}</div>
        )}
        <div className="pill">
          <Menu label="More" align="end" width={184} trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
            {WIDTHS.map(([name, px]) => (
              <Item key={name} checked={width === px} onSelect={() => onWidth(px)}>
                {name}
              </Item>
            ))}
            <Line />
            <Item icon={StopIcon} disabled={!running} onSelect={onStop}>
              Stop
            </Item>
          </Menu>
        </div>
      </div>
    </div>
  );
}

/**
 * `text`: the sandbox's files, as the file has them. `onWrite`: the files as this person just made them. `canEdit`: a
 * viewer's are only read, and run. `dark`: the page's own light or dark, which the frames take. `place`: tells the
 * block that the sandbox is drawn again. `onProblem`: a line for the person, about why a change wasn't made.
 *
 * The files are code this app doesn't trust (anyone who edits the page writes them, and so do agents), so their page
 * is written into the sandboxed frame inside /frame.html, which says why there are two. A frame has an origin of its
 * own but not a thread: a script that never ends holds this page up too. So the page is shown with no script,
 * following the files as they are typed, until the person presses Run; then it runs as it was, and goes on running
 * until they press Run again or Stop.
 */
export function Sandbox({ id, text, canEdit, dark, place, onAnnotate, onWrite, onProblem }: { onAnnotate?: () => void; id: string; text: string; canEdit: boolean; dark: boolean; place: () => void; onWrite: (text: string) => boolean; onProblem: (text: string) => void }) {
  // What is shown is this person's own, the moment they type it; what someone else changed meanwhile replaces it.
  const [files, setFiles] = useState(() => filesOf(text));
  const mine = useRef(text);
  useEffect(() => {
    if (text === mine.current) return;
    mine.current = text;
    setFiles(filesOf(text));
  }, [text]);
  /** Makes these the sandbox's files; false where they are more than the block or the page holds. */
  const change = (made: SandboxFile[]) => {
    const written = sandboxText(made);
    if (written.length > MAX.text) return onProblem(`A sandbox holds at most ${MAX.text.toLocaleString("en-US")} characters.`), false;
    const was = mine.current;
    mine.current = written;
    if (!onWrite(written)) return (mine.current = was), false;
    setFiles(filesOf(written));
    return true;
  };

  const [view, setView] = useState<"preview" | "code">("preview");
  useLayoutEffect(place, [view]);
  const [width, setWidth] = useState<number>();
  const app = appOf(files);
  const page = useMemo(() => (app ? waiting(app) : pageOf(files)), [files]);
  /** The page that is running since Run was pressed, and the files it was made of; undefined while it is only shown. `runs` counts the presses, so the same page starts again. */
  const [ran, setRan] = useState<{ html: string; files: SandboxFile[] }>();
  const [runs, setRuns] = useState(0);
  // Shown, it follows the files a moment after the last key: a frame drawn again at every key flickers.
  const [shown, setShown] = useState(page);
  useEffect(() => {
    const later = setTimeout(() => setShown(page), 300);
    return () => clearTimeout(later);
  }, [page]);
  const html = ran?.html ?? shown;
  const running = ran !== undefined;
  // What runs is there to be looked at.
  const run = async () => {
    setView("preview");
    try {
      const html = app ? await reactPage(files, app) : page;
      setRan({ html, files });
      setRuns((n) => n + 1);
    } catch (e) {
      onProblem(e instanceof Error ? e.message : String(e));
    }
  };
  const scripted = app || needsRun(page);

  return (
    <div className="sandbox" data-for={id} data-kind="sandbox" data-view={view} style={{ "--preview": width && `${width}px` } as CSSProperties}>
      <SandboxHead label="Sandbox" width={width} onWidth={(px) => (setWidth(px), setView("preview"))} onAnnotate={onAnnotate} name={(app ?? files.find((f) => /\.html?$/i.test(f.path)))?.path ?? "Preview"} code={view === "code"} edited={running && ran.files !== files} running={running} scripted={!!scripted} others={!app && namesOthers(page)} onCode={(code) => setView(code ? "code" : "preview")} onRun={run} onStop={() => setRan(undefined)} />
      {/* It stays, hidden, under the code: what runs goes on running. */}
      <Frame className="sandbox-frame" title="Sandbox preview" html={html} running={running} runs={runs} dark={dark} />
      <div className="sandbox-code">
        <FileEditor name={id} files={files} most={SANDBOX.files} canEdit={canEdit} dark={dark} onChange={change} onProblem={onProblem} />
      </div>
    </div>
  );
}
