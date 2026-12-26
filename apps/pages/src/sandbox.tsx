// A sandbox in a page: a small web page in files, shown running over them. Its head has two tabs, Preview and Code.
// Code is the files as a tree, after the tree of Base's IDE, beside the text of the one that is open; Preview is the
// files' page drawn in a frame. What it holds is the block's text (doc.ts's sandboxText), which main.tsx hands it and
// takes back whole at every change.
import { Add01Icon, ArrowRight01Icon, Delete02Icon, File01Icon, Folder01Icon, FolderOpenIcon, MoreHorizontalIcon, PencilEdit02Icon, PlayIcon, ReloadIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Menu } from "alto-ui/kit";
import { escapes, radioKeys } from "alto-ui/keys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MAX, pathProblem, SANDBOX, sandboxText, type SandboxFile } from "../backend/src/doc";
import { filesOf } from "./clip";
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
    if (file) el.setAttribute(at, `data:${TYPES[file.path.split(".").pop()!.toLowerCase()] ?? "text/plain"};charset=utf-8,${encodeURIComponent(file.text)}`);
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** A row of the tree: a folder or a file, by its whole path (a folder's ends in a stroke), and how deep it is. */
type Row = { path: string; name: string; depth: number; folder?: true };
/** The files as the tree's rows, top to bottom: in each folder its folders first and then its files, by their names. A closed folder's are left out. */
function treeOf(files: SandboxFile[], closed: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (dir: string, depth: number) => {
    const inside = files.map((f) => f.path).filter((path) => path.startsWith(dir)).map((path) => path.slice(dir.length));
    for (const name of [...new Set(inside.filter((rest) => rest.includes("/")).map((rest) => rest.slice(0, rest.indexOf("/"))))].sort()) {
      out.push({ path: `${dir}${name}/`, name, depth, folder: true });
      if (!closed.has(`${dir}${name}/`)) walk(`${dir}${name}/`, depth + 1);
    }
    for (const name of inside.filter((rest) => !rest.includes("/")).sort()) out.push({ path: dir + name, name, depth });
  };
  walk("", 0);
  return out;
}

/** A row of the tree that is a field: the path of a new file, or of one being renamed. Enter takes it, Escape or leaving it doesn't. */
function PathField({ was, onDone }: { was?: string; onDone: (path?: string) => void }) {
  const [path, setPath] = useState(was ?? "");
  return (
    <form
      className="tree-row is-field"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(path.trim());
      }}
    >
      <span className="tree-chevron" />
      <Icon name={File01Icon} size={16} />
      <input
        aria-label={was ? `New path for ${was}` : "The new file's path"}
        placeholder="src/name.js"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={SANDBOX.path}
        value={path}
        onChange={(e) => setPath(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => onDone()}
        onKeyDown={(e) => escapes(e) && (e.stopPropagation(), onDone())}
      />
    </form>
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
export function Sandbox({ id, text, canEdit, dark, place, onWrite, onProblem }: { id: string; text: string; canEdit: boolean; dark: boolean; place: () => void; onWrite: (text: string) => void; onProblem: (text: string) => void }) {
  // What is shown is this person's own, the moment they type it; what someone else changed meanwhile replaces it.
  const [files, setFiles] = useState(() => filesOf(text));
  const mine = useRef(text);
  useEffect(() => {
    if (text === mine.current) return;
    mine.current = text;
    setFiles(filesOf(text));
  }, [text]);
  /** Makes these the sandbox's files; false where they are more than a block holds. */
  const change = (made: SandboxFile[]) => {
    const written = sandboxText(made);
    if (written.length > MAX.text) return onProblem(`A sandbox holds at most ${MAX.text.toLocaleString("en-US")} characters.`), false;
    mine.current = written;
    setFiles(filesOf(written));
    onWrite(written);
    return true;
  };

  const [view, setView] = useState<"preview" | "code">("preview");
  useLayoutEffect(place, [view]);
  const views = ["preview", "code"] as const;
  /** The file whose text shows: the one picked, or the page itself until one is, and again once that one is gone. */
  const [picked, setPicked] = useState<string>();
  const open = files.find((f) => f.path === picked) ?? files.find((f) => f.path === "index.html") ?? files[0]!;
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = treeOf(files, closed);
  /** The file whose path is being typed again, or "" for a new one's. */
  const [naming, setNaming] = useState<string>();

  /** Takes a path typed for a new file, or for the one being renamed. With no path, or the same one, nothing changes. */
  const name = (path: string | undefined) => {
    const was = naming;
    if (!path || path === was) return setNaming(undefined);
    const problem = pathProblem(path) ?? (files.some((f) => f.path === path) ? `There is a file at ${path} already.` : !was && files.length >= SANDBOX.files ? `A sandbox holds at most ${SANDBOX.files} files.` : undefined);
    if (problem) return onProblem(problem);
    if (!change(was ? files.map((f) => (f.path === was ? { ...f, path } : f)) : [...files, { path, text: "" }])) return;
    setNaming(undefined);
    setPicked(path);
  };

  const tree = useRef<HTMLDivElement>(null);
  /** Up and Down go from row to row, and Left and Right close and open a folder, as a tree's keys do. */
  const keys = (e: KeyboardEvent) => {
    const all = [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const row = rows.find((r) => r.path === all[i]!.dataset.path);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), all[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus());
    else if (row?.folder && (e.key === "ArrowLeft") !== closed.has(row.path) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) (e.preventDefault(), fold(row.path));
  };
  const fold = (path: string) => setClosed((was) => new Set(was.has(path) ? [...was].filter((p) => p !== path) : [...was, path]));

  const lines = open.text.split("\n");
  const type = (written: string) => change(files.map((f) => (f.path === open.path ? { ...f, text: written } : f)));

  const page = useMemo(() => pageOf(files), [files]);
  /** The page that is running since Run was pressed; undefined while it is only shown. `runs` counts the presses, so the same page starts again. */
  const [ran, setRan] = useState<string>();
  const [runs, setRuns] = useState(0);
  // Shown, it follows the files a moment after the last key: a frame drawn again at every key flickers.
  const [shown, setShown] = useState(page);
  useEffect(() => {
    const later = setTimeout(() => setShown(page), 300);
    return () => clearTimeout(later);
  }, [page]);
  const html = ran ?? shown;
  const running = ran !== undefined;
  const outer = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const frame = loaded ? outer.current?.contentDocument : undefined;
    const inner = frame?.querySelector("iframe");
    if (!frame || !inner) return;
    // Both frames in the page's own light or dark, so the card shows through where the HTML sets no ground.
    const scheme = dark ? "dark" : "light";
    frame.documentElement.style.colorScheme = scheme;
    // Never with allow-same-origin: with scripts it would be no sandbox.
    inner.setAttribute("sandbox", running ? "allow-scripts allow-forms" : "");
    inner.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${scheme}">${html}`;
  }, [loaded, html, running, runs, dark]);
  // What runs is there to be looked at.
  const run = () => (setRan(page), setRuns(runs + 1), setView("preview"));
  const scripted = /<script[\s>]/i.test(page);

  return (
    <div className="sandbox" data-for={id} data-kind="sandbox" data-view={view}>
      <div className="sandbox-head">
        {/* The kit's Segments, with words where it has icons. */}
        <div className="seg" role="radiogroup" aria-label="Sandbox" onKeyDown={(e) => radioKeys(e, (i) => setView(views[i]!))}>
          {views.map((v) => (
            <button key={v} type="button" role="radio" tabIndex={v === view ? 0 : -1} aria-checked={v === view} onClick={() => setView(v)}>
              {v === "preview" ? "Preview" : "Code"}
            </button>
          ))}
        </div>
        <span className="sandbox-note">{running ? (ran === page ? "Running" : "Edited since it ran") : scripted ? "Scripts are off" : ""}</span>
        <IconButton icon={running ? ReloadIcon : PlayIcon} label={running ? "Run again" : "Run"} onClick={run} />
        {running && <IconButton icon={StopIcon} label="Stop" onClick={() => setRan(undefined)} />}
      </div>
      {/* It stays, hidden, under the code: what runs goes on running. */}
      <iframe ref={outer} className="sandbox-frame" title="Sandbox preview" src="/frame.html" onLoad={() => setLoaded(true)} />
      <div className="sandbox-code">
        <div ref={tree} className="tree" role="tree" aria-label="Files" onKeyDown={keys}>
          {rows.map((row) =>
            naming === row.path ? (
              <PathField key={row.path} was={row.path} onDone={name} />
            ) : (
              <div key={row.path} className="tree-item" role="none">
                <button
                  type="button"
                  className="tree-row"
                  role="treeitem"
                  data-path={row.path}
                  aria-level={row.depth + 1}
                  aria-expanded={row.folder ? !closed.has(row.path) : undefined}
                  aria-selected={row.folder ? undefined : row.path === open.path}
                  style={{ paddingLeft: 4 + row.depth * 16 }}
                  onClick={() => (row.folder ? fold(row.path) : setPicked(row.path))}
                >
                  <span className="tree-chevron">{row.folder && <Icon name={ArrowRight01Icon} size={12} />}</span>
                  <Icon name={row.folder ? (closed.has(row.path) ? Folder01Icon : FolderOpenIcon) : File01Icon} size={16} />
                  <span className="tree-label">{row.name}</span>
                </button>
                {canEdit && !row.folder && (
                  <Menu
                    label={row.name}
                    width={168}
                    align="start"
                    trigger={
                      <button type="button" className="tree-more" aria-label={`More for ${row.name}`}>
                        <Icon name={MoreHorizontalIcon} size={14} />
                      </button>
                    }
                  >
                    <Item icon={PencilEdit02Icon} onSelect={() => setNaming(row.path)}>
                      Rename
                    </Item>
                    {/* The last file stays: a sandbox with none is no sandbox. The page's Undo brings a deleted one back. */}
                    <Item icon={Delete02Icon} danger disabled={files.length < 2} onSelect={() => change(files.filter((f) => f.path !== row.path))}>
                      Delete
                    </Item>
                  </Menu>
                )}
              </div>
            ),
          )}
          {naming === "" && <PathField onDone={name} />}
          {canEdit && naming !== "" && files.length < SANDBOX.files && (
            <button type="button" className="tree-row tree-add" onClick={() => setNaming("")}>
              <span className="tree-chevron" />
              <Icon name={Add01Icon} size={16} />
              <span className="tree-label">New file</span>
            </button>
          )}
        </div>
        {/* The open file: its lines' numbers, and its text to type in, as wide as its longest line. */}
        <div className="sandbox-file">
          <div className="sandbox-lines" aria-hidden>
            {lines.map((_, i) => i + 1).join("\n")}
          </div>
          <textarea
            className="sandbox-text"
            aria-label={open.path}
            value={open.text}
            readOnly={!canEdit}
            rows={lines.length}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            style={{ width: `calc(${Math.max(...lines.map((line) => line.length)) + 1}ch + 18px)` }}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              // Tab is two spaces in code, not the way out of it.
              if (e.key !== "Tab" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || !canEdit) return;
              e.preventDefault();
              const field = e.currentTarget;
              field.setRangeText("  ", field.selectionStart, field.selectionEnd, "end");
              type(field.value);
            }}
          />
        </div>
      </div>
    </div>
  );
}
