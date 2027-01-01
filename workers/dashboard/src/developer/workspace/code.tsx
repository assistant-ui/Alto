import { saveName } from "alto-ui/save-name";
import { byName } from "alto-ui/files";
import { nameMatch } from "alto-ui/find";
import { waited } from "../../platform/browser/stale-chunks";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { fromTable } from "alto-ui/from-table";
import { Button, IconButton } from "../../components/button";
import { ConfirmDialog } from "../../components/home-sheets";
import { Icon, type IconName } from "../../components/icon";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu";
import { Split } from "../../components/panels";
import { NARROW } from "../../components/under-panel";
import { createFile, deleteFile, draftToZip, FileChanged, getDevApp, readFile, renameFile } from "../dev-apps";
import { codeKey, type DevApp } from "../dev-store";
import { canSaveKey } from "../../apps/install/signing";
import { failed, say } from "../../shell/panels/say";
import { useKept } from "../../platform/storage/use-kept";
import { shown, nameOf } from "./file-paths";
import { Tool } from "./tool";
import { Editor } from "./editor";

export const devEmpty = "dev-empty flex-1 flex flex-col items-center justify-center gap-1 p-4 text-center text-muted-foreground [&_b]:font-book [&_b]:text-foreground [&_.button]:mt-3";

const devFilesNone = "dev-files-none py-1 px-2 text-muted-foreground";

const devFileOpen = "dev-file-open [.dev_&]:flex-1 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:flex [.dev_&]:items-center [.dev_&]:gap-1.5 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:text-ink [.dev_&]:no-underline [&>span:last-child]:min-w-0 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap [&>svg]:flex-none [&>svg]:text-ink-secondary hover:bg-hover [&.dev-file-open]:[&[aria-current]]:bg-fill-selected [&&.dev-file-open]:[&[aria-current]]:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev-file:is(:hover,_:focus-within)_&:not(:only-child)]:pr-8";

const devFile = "dev-file relative flex [&_input:focus-visible]:[outline:none] [&_input:focus-visible]:border-focus-line [&_input]:flex-1 [&_input]:h-7 [&_input]:my-px [&_input]:mx-0 [&_input]:py-0 [&_input]:px-1.5 [&_input]:text-ui [.dev_&_input[aria-invalid]]:border-danger";

// --- Code: the file tree beside the open files.

// A file's glyph and colour by its kind, coloured as the examples app's source tree is (@pierre/trees' palette; the
// colours are --file-*, set on the code panel).
const web: [IconName, string] = ["html-5", "orange"];

const script: [IconName, string] = ["java-script", "yellow"];

const typed: [IconName, string] = ["java-script", "blue"];

const react: [IconName, string] = ["java-script", "cyan"];

const data: [IconName, string] = ["source-code", "orange"];

const picture: [IconName, string] = ["image-01", "pink"];

const KINDS: Record<string, [IconName, string]> = {
  html: web, htm: web, css: ["css-3", "indigo"],
  js: script, mjs: script, cjs: script, ts: typed, mts: typed, jsx: react, tsx: react,
  json: data, webmanifest: data, map: data, xml: data, svg: data,
  md: ["file-01", "green"],
  png: picture, jpg: picture, jpeg: picture, gif: picture, webp: picture, avif: picture, ico: picture,
};

function FileIcon({ path, size }: { path: string; size?: number }) {
  const [name, color] = fromTable(KINDS, path.slice(path.lastIndexOf(".") + 1).toLowerCase()) ?? ["file-01", "gray"];
  return <Icon name={name} size={size} color={`var(--file-${color})`} />;
}

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: string[];
}

function treeOf(paths: string[]): Folder {
  const root: Folder = { name: "", path: "", folders: new Map(), files: [] };
  for (const path of paths) {
    let folder = root;
    for (const part of shown(path).split("/").slice(0, -1)) {
      let next = folder.folders.get(part);
      if (!next) folder.folders.set(part, (next = { name: part, path: `${folder.path}/${part}`, folders: new Map(), files: [] }));
      folder = next;
    }
    folder.files.push(path);
  }
  return root;
}

const inset = (depth: number) => ({ paddingInlineStart: 8 + depth * 16 });

/** A path typed in place of a row: a rename, or a new file. */
function PathInput({ initial, depth, onCommit, onCancel }: {
  initial: string;
  depth: number;
  /** Rejects with why the path can't be taken. */
  onCommit: (value: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);
  // Taken or let go once: the blur that comes as the input goes mustn't commit it a second time.
  const settled = useRef(false);
  const cancel = () => {
    if (settled.current) return;
    settled.current = true;
    onCancel();
  };
  const commit = (leaving: boolean) => {
    if (settled.current) return;
    const path = value.trim();
    if (!path || path === initial) return cancel();
    settled.current = true;
    onCommit(path).catch((e: Error) => {
      settled.current = false;
      // Focus has gone: nobody is there to fix the name.
      if (leaving) cancel();
      else setInvalid(e.message);
    });
  };
  return (
    <li className={devFile} style={inset(depth)}>
      <input
        autoFocus
        aria-label={initial ? `Rename ${initial}` : "New file"}
        aria-invalid={invalid ? true : undefined}
        title={invalid ?? undefined}
        placeholder="name.js"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={value}
        onFocus={(e) => {
          // The name, not its ending or its folders.
          const from = e.target.value.lastIndexOf("/") + 1;
          const dot = e.target.value.lastIndexOf(".");
          e.target.setSelectionRange(from, dot > from ? dot : e.target.value.length);
        }}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(null);
        }}
        onBlur={() => commit(true)}
        onKeyDown={(e) => {
          if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
          if (e.key === "Enter") commit(false);
          else if (escapes(e)) cancel();
        }}
      />
    </li>
  );
}

/** Narrower than this, the Code panel shows its files or the one open, not both. */
const TIGHT = 480;

const CODE_LEFT = { tabs: [] as string[], picked: null as string | null, shut: [] as string[] };

/** The file tree's width when it opens, its smallest and its largest. */
const FILES = ["220px", "140px", "50%"] as const;

/** `readOnly`: the files are there to read (an installed app's build), with nothing to make, rename, delete or type. */
export function DevCode({ app, flush, onApp, readOnly = false }: {
  app: Pick<DevApp, "id" | "name" | "files" | "assets">;
  flush: { current: (mine?: boolean) => Promise<void> };
  onApp: (app: DevApp) => void;
  readOnly?: boolean;
}) {
  const id = app.id;
  const paths = useMemo(() => Object.keys(app.files).sort(), [app.files]);
  /** The files that aren't text (a forked or installed build's fonts and images): kept as they are, not shown. */
  const kept = Object.keys(app.assets ?? {}).length;
  // How the app's code was left, kept on this device (codeKey): the tabs that are open, the one shown, the folders shut.
  const [left, setLeft] = useKept(codeKey(id), CODE_LEFT);
  const open = left.tabs;
  const picked = left.picked ?? undefined;
  const shut = useMemo(() => new Set(left.shut), [left.shut]);
  const setOpen = (next: string[] | ((tabs: string[]) => string[])) => setLeft((l) => ({ ...l, tabs: typeof next === "function" ? next(l.tabs) : next }));
  const setPicked = (path: string | undefined) => setLeft((l) => ({ ...l, picked: path ?? null }));
  const setShut = (edit: (current: Set<string>) => Set<string>) => setLeft((l) => ({ ...l, shut: [...edit(new Set(l.shut))] }));
  // Tight (a phone, or the panels beside it drawn wide): the files are behind the one open until they're asked for.
  const root = useRef<HTMLDivElement>(null);
  // A phone's is, before it's measured.
  const [tight, setTight] = useState(() => matchMedia(NARROW).matches);
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setTight(el.clientWidth < TIGHT);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Hidden by hand where there is room for them stays hidden, for every app.
  const [hidden, setHidden] = useKept("alto:dev-code-files-hidden", false);
  const [folded, fold] = useState(tight || hidden);
  const [was, setWas] = useState(tight);
  if (was !== tight) {
    setWas(tight);
    fold(tight || hidden);
  }
  const setFolded = (next: boolean) => {
    fold(next);
    if (!tight) setHidden(next);
  };
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<{ path: string; anchor: HTMLElement } | null>(null);
  /** The file asked about, with its text as the person was asked. */
  const [deleting, setDeleting] = useState<{ path: string; text: string } | null>(null);
  const askDelete = async (path: string) => {
    // What is typed here is in the file first: saved later, it would read as somebody else's change.
    if (path === showing) await flush.current(false).catch(() => {});
    setDeleting({ path, text: await readFile(id, path) });
  };
  /** Drops the editor's unsaved text (set by the Editor): a file being deleted isn't written back. */
  const discard = useRef(() => {});

  /** Every file of the app, as a .zip: the text as it is now (the editor's saved first), the others as built. */
  const downloadZip = async () => {
    await flush.current();
    const now = readOnly ? app : ((await getDevApp(id)) ?? app);
    const { strToU8 } = await waited(import("fflate"));
    const entries = [...Object.entries(now.files).map(([path, text]) => [path, strToU8(text)] as const), ...Object.entries(now.assets ?? {})];
    const key = readOnly ? undefined : (await getDevApp(id))?.releaseKey;
    const zip = await draftToZip({ releaseKey: key }, Object.fromEntries(entries.map(([path, bytes]) => [shown(path), bytes])));
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = saveName(app.name, ".zip", "app");
    document.body.append(a);
    a.click();
    a.remove();
    // The app a draft becomes is signed with its release key, which the ZIP never has.
    if (!readOnly) say(!key || (await canSaveKey(key)) ? "This saves the source. To update the app from another computer, save its release key too, in More." : "This saves the source. The app you share from this browser can only be updated here.");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  // Nothing is picked at first, and a pick can name a file that's since gone: then it's the page the app starts on.
  const showing = picked && picked in app.files ? picked : "/index.html" in app.files ? "/index.html" : paths[0];
  const live = open.filter((p) => p in app.files);
  const tabs = !showing || live.includes(showing) ? live : [showing, ...live];
  const wanted = query.trim();
  const listed = wanted ? paths.filter((p) => nameMatch(shown(p), wanted) !== undefined) : paths;

  const openFile = (path: string) => {
    setOpen((o) => (o.includes(path) ? o : [...o, path]));
    setPicked(path);
    if (tight) setFolded(true);
  };
  const closeFile = (path: string) => {
    const at = tabs.indexOf(path);
    const next = tabs.filter((p) => p !== path);
    setOpen(next);
    if (path === showing) setPicked(next[Math.min(at, next.length - 1)]);
  };
  // A file made or moved into a shut folder is shown: its folders open.
  const reveal = (path: string) =>
    setShut((current) => {
      const next = new Set(current);
      const parts = shown(path).split("/").slice(0, -1);
      parts.forEach((_, at) => next.delete(`/${parts.slice(0, at + 1).join("/")}`));
      return next;
    });
  const toggle = (path: string) =>
    setShut((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const rows = (folder: Folder, depth: number): ReactNode[] => [
    ...[...folder.folders.values()].sort((a, b) => byName(a.name, b.name)).flatMap((child) => {
      // A search shows what it found, whatever is shut.
      const isOpen = Boolean(wanted) || !shut.has(child.path);
      return [
        <li key={`folder:${child.path}`} className={devFile}>
          <button type="button" className={devFileOpen} aria-expanded={isOpen} style={inset(depth)} onClick={() => toggle(child.path)}>
            <span className="dev-file-chevron inline-flex my-0 -mx-[3px] text-muted-foreground [transition:transform_150ms_ease-in-out] [.dev-file-open[aria-expanded='true']_&]:[transform:rotate(90deg)]">
              <Icon name="arrow-right-01" size={14} />
            </span>
            <Icon name={isOpen ? "folder-open" : "folder-01"} />
            <span translate="no">{child.name}</span>
          </button>
        </li>,
        ...(isOpen ? rows(child, depth + 1) : []),
      ];
    }),
    ...[...folder.files].sort((a, b) => byName(nameOf(a), nameOf(b))).map((path) =>
      renaming === path ? (
        <PathInput
          key={`file:${path}`}
          depth={depth}
          initial={shown(path)}
          onCancel={() => setRenaming(null)}
          onCommit={async (value) => {
            // What's being typed goes with the file, not back to its old name.
            if (path === showing) await flush.current();
            const moved = await renameFile(id, path, value);
            setOpen((o) => o.map((p) => (p === path ? moved : p)));
            if (path === showing) setPicked(moved);
            reveal(moved);
            setRenaming(null);
          }}
        />
      ) : (
        <li key={`file:${path}`} className={devFile}>
          <button type="button" className={devFileOpen} aria-current={path === showing ? "true" : undefined} style={inset(depth)} onClick={() => openFile(path)}>
            <FileIcon path={path} />
            <span translate="no">{nameOf(path)}</span>
          </button>
          {!readOnly && (
            <IconButton
              size="sm"
              icon="more-horizontal"
              label={`More for ${shown(path)}`}
              aria-haspopup="menu"
              aria-expanded={menu?.path === path}
              onClick={(e) => setMenu((m) => (m?.path === path ? null : { path, anchor: e.currentTarget }))}
            />
          )}
        </li>
      ),
    ),
  ];

  const files = (
    <div className="dev-tree flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="dev-tree-head flex-none h-10 flex items-center gap-1 py-0 pr-1.5 pl-3.5 [&_input]:flex-1 [&_input]:h-7 [&_input]:p-0 [&_input]:[border:none] [&_input]:[outline:none] [&_input]:[background:none] [&_input]:text-ui">
        {searching ? (
          <input
            autoFocus
            type="search"
            aria-label="Search files"
            placeholder="Search files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => !query && setSearching(false)}
            onKeyDown={(e) => {
              // A search field empties itself at Esc, which may only end what is being composed.
              if (e.key === "Escape" && !escapes(e)) e.preventDefault();
              if (!escapes(e)) return;
              setQuery("");
              setSearching(false);
            }}
          />
        ) : (
          <span className="dev-tree-title flex-1 min-w-0 text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap [&_b]:font-book [&_b]:text-foreground">
            <b translate="no">{app.name}</b> {paths.length}
          </span>
        )}
        <Tool
          icon="search-01"
          label="Search files"
          aria-pressed={searching}
          onClick={() => {
            setSearching(!searching);
            setQuery("");
          }}
        />
        <Tool icon="download-01" label="Download zip" onClick={() => void downloadZip()} />
        <Tool icon="sidebar-left" label="Hide files" onClick={() => setFolded(true)} />
      </div>
      <ul className="dev-files flex-1 min-h-0 flex flex-col gap-0.5 m-0 p-1.5 list-none overflow-y-auto" aria-label="Files">
        {rows(treeOf(listed), 0)}
        {wanted && listed.length === 0 && <li className={devFilesNone}>No files match.</li>}
        {!wanted && kept > 0 && (
          <li className={devFilesNone}>
            {kept === 1 ? "1 more file isn't text (a font, an image)" : `${kept} more files aren't text (fonts, images)`}: kept as built.
          </li>
        )}
        {readOnly ? null : adding ? (
          <PathInput
            depth={0}
            initial=""
            onCancel={() => setAdding(false)}
            onCommit={async (value) => {
              // An existing file opens; it isn't emptied. Shown with the record that has it, so the pick holds.
              const made = await createFile(id, value);
              onApp(made.app);
              openFile(made.path);
              reveal(made.path);
              setAdding(false);
            }}
          />
        ) : (
          <li className={devFile}>
            <button type="button" className="dev-file-open [.dev_&]:flex-1 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:flex [.dev_&]:items-center [.dev_&]:gap-1.5 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:no-underline [&>span:last-child]:min-w-0 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap [&>svg]:flex-none [&>svg]:text-ink-secondary hover:bg-hover [&.dev-file-open]:[&[aria-current]]:bg-fill-selected [&&[aria-current]]:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev-file:is(:hover,_:focus-within)_&:not(:only-child)]:pr-8 dev-file-new [&&.dev-file-new]:[.dev_&]:text-muted-foreground" style={inset(0)} onClick={() => setAdding(true)}>
              <Icon name="add-01" />
              <span>New file</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );

  return (
    // Code: the file tree in a panel of its own (panels.tsx Split) beside the open files, under a line from the
    // header.
    <div ref={root} className={`dev-code flex-1 min-w-0 min-h-0 flex border-t border-t-border [--file-blue:light-dark(#1a85d4,#69b1ff)] [--file-cyan:light-dark(#1ca1c7,#68cdf2)] [--file-gray:light-dark(#84848a,#adadb1)] [--file-green:light-dark(#199f43,#5ecc71)] [--file-indigo:light-dark(#693acf,#9d6afb)] [--file-orange:light-dark(#d47628,#ffa359)] [--file-pink:light-dark(#d32a61,#ff678d)] [--file-yellow:light-dark(#d5a910,#ffd452)] [.about-code_&]:border-t-0 ${tight ? " tight [&:not(.folded)_#dev-code-side]:[flex:1_1_0px]! [&:not(.folded)_:is(#dev-code-main,_.panel-handle)]:hidden!" : ""}${folded ? " folded" : ""}`}>
      <Split id="dev-code" size={FILES} open={!folded} onOpenChange={(open) => setFolded(!open)} side={files}>
        <div className="dev-editor flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="dev-file-tabs flex-none h-10 flex items-center gap-1 py-0 px-2 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Open files">
            {folded && <Tool icon="sidebar-left" label="Show files" onClick={() => setFolded(false)} />}
            {tabs.map((path) => (
              <div key={path} className="dev-file-tab [&_button:focus-visible]:[outline:2px_solid_var(--ring)] [&_button:focus-visible]:-outline-offset-2 flex-none h-7 flex items-center py-0 pr-1 pl-2.5 rounded-sm text-ink-subtle hover:text-foreground [&.dev-file-tab]:data-active:text-foreground data-active:bg-selected [.dev_&_[role='tab']]:flex [.dev_&_[role='tab']]:items-center [.dev_&_[role='tab']]:gap-1.5 [.dev_&_[role='tab']]:not-italic [.dev_&_[role='tab']]:font-normal [.dev_&_[role='tab']]:text-caption [.dev_&_[role='tab']]:leading-[18px] [.dev_&_[role='tab']]:font-mono [&_[role='tab']_span]:max-w-50 [&_[role='tab']_span]:overflow-hidden [&_[role='tab']_span]:text-ellipsis [&_[role='tab']_span]:whitespace-nowrap" data-active={path === showing ? "" : undefined}>
                <button type="button" role="tab" aria-selected={path === showing} title={shown(path)} onClick={() => openFile(path)}>
                  <FileIcon path={path} size={14} />
                  <span translate="no">{nameOf(path)}</span>
                </button>
                <button type="button" className="dev-file-tab-close [.dev_&]:w-5 [.dev_&]:h-5 [.dev_&]:grid [.dev_&]:place-items-center [.dev_&]:ml-1 [.dev_&]:rounded-[50%] [.dev_&]:text-muted-foreground [.dev_&]:opacity-0 [.dev-file-tab:is(:hover,_:focus-within,_[data-active])_&]:opacity-100 [.dev_&:hover]:bg-accent [.dev_&:hover]:text-foreground no-hover:[.dev_&]:opacity-100" data-many aria-label={`Close ${nameOf(path)}`} onClick={() => closeFile(path)}>
                  <Icon name="cancel-01" size={12} />
                </button>
              </div>
            ))}
          </div>
          {showing ? (
            <Editor key={showing} appId={id} path={showing} content={app.files[showing]} flush={flush} discard={discard} readOnly={readOnly} />
          ) : readOnly ? (
            <div className={devEmpty}>
              <b>No files to read</b>
            </div>
          ) : (
            <div className={devEmpty}>
              <b>No files yet</b>
              <span>An app starts from a page.</span>
              <Button className="secondary" onClick={() => void createFile(id, "index.html").then((made) => onApp(made.app))}>
                Add a page
              </Button>
            </div>
          )}
        </div>
      </Split>
      {menu && (
        <Menu label={shown(menu.path)} anchor={menu.anchor} align="end" onClose={() => setMenu(null)}>
          <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(menu.path)}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => void askDelete(menu.path).catch(failed)}>Delete</MenuItem>
        </Menu>
      )}
      {deleting && (
        <ConfirmDialog
          key={deleting.path}
          title={`Delete ${nameOf(deleting.path)}?`}
          text="This permanently deletes the file."
          action="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const { path, text } = deleting;
            setDeleting(null);
            void deleteFile(id, path, text).then(
              () => path === showing && discard.current(),
              (e) => failed(e instanceof FileChanged ? `${nameOf(path)} was changed elsewhere meanwhile, so it stays.` : e),
            );
          }}
        />
      )}
    </div>
  );
}
