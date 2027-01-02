import { Add01Icon, ArrowRight01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { Icon, Item, Menu } from "alto-ui/kit";
import { FilesSplit, type FilesAt } from "alto-ui/kit/code-files";
import { FolderIcon, KindIcon } from "alto-ui/kit/file-kind";
import { keep, kept } from "alto-ui/kept";
import { onSigningOut } from "alto-ui/on-page-away";
import { escapes } from "alto-ui/keys";
import type { UnsavedWords } from "../use-unsaved";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { pathProblem, SANDBOX, type SandboxFile } from "./files";
import { CodeField, SharedCode, unsaved } from "./code-field";
import "./editor.css";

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
  useEffect(() => onSigningOut(() => setPath(was ?? "")), [was]);
  return (
    <form
      className="tree-row is-field"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(path.trim());
      }}
    >
      <span className="tree-chevron" />
      <KindIcon path={path} />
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
 * Code as files: their tree beside the text of the one that is open, to change, add, rename and delete. `name`: what
 * this person's divider is kept under. `most`: how many files there is room for. `onChange`: the files as they were
 * just made; false where they can't be kept, once the person was told why. `onText`: what is typed in one goes there
 * instead, for files that others may type in at the same time, with the text it was changed from.
 * `words` keeps what the file refuses of it.
 */
export function FileEditor({ name, files, most, canEdit, dark, onChange, onText, words, onProblem }: { words?: UnsavedWords; onText?: (path: string, text: string, from: string) => Promise<boolean>; name: string; files: SandboxFile[]; most: number; canEdit: boolean; dark: boolean; onChange: (files: SandboxFile[]) => boolean; onProblem: (text: string) => void }) {
  /** The file whose text shows: the one picked, or the page itself until one is, and again once that one is gone. */
  const [picked, setPicked] = useState<string>();
  /** The one last shown. Until one is picked it stays while it is there: an index.html added meanwhile doesn't take the field from under the person typing. */
  const [shown, setShown] = useState<string>();
  const open = files.find((f) => f.path === picked) ?? files.find((f) => f.path === shown) ?? files.find((f) => f.path === "index.html") ?? files[0]!;
  if (open.path !== shown) setShown(open.path);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = treeOf(files, closed);
  /** The file whose path is being typed again, or "" for a new one's. */
  const [naming, setNaming] = useState<string>();

  /** Takes a path typed for a new file, or for the one being renamed. With no path, or the same one, nothing changes. */
  const take = (path: string | undefined) => {
    const was = naming;
    if (!path || path === was) return setNaming(undefined);
    const problem = pathProblem(path) ?? (files.some((f) => f.path === path) ? `There is a file at ${path} already.` : !was && files.length >= most ? `There is room for ${most} files at most.` : undefined);
    if (problem) return onProblem(problem);
    if (!onChange(was ? files.map((f) => (f.path === was ? { path, text: (onText && unsaved.get(was)?.text) ?? f.text } : f)) : [...files, { path, text: "" }])) return;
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

  /** Where this person left the line between the files and the code. */
  const [split, setSplit] = useState<FilesAt>(() => kept(`sandbox:${name}`) ?? { beside: 24 });
  const drag = (now: FilesAt) => {
    const next = { ...split, ...now };
    setSplit(next);
    keep(`sandbox:${name}`, next);
  };

  const type = (written: string) => onChange(files.map((f) => (f.path === open.path ? { ...f, text: written } : f)));

  return (
    <FilesSplit at={split} onAt={drag}>
      <div ref={tree} className="tree" role="tree" aria-label="Files" onKeyDown={keys}>
        {rows.map((row) =>
          naming === row.path ? (
            <PathField key={row.path} was={row.path} onDone={take} />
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
                {row.folder ? <FolderIcon open={!closed.has(row.path)} /> : <KindIcon path={row.path} />}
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
                  <Item icon={Delete02Icon} danger disabled={files.length < 2} onSelect={() => onChange(files.filter((f) => f.path !== row.path))}>
                    Delete
                  </Item>
                </Menu>
              )}
            </div>
          ),
        )}
        {naming === "" && <PathField onDone={take} />}
        {canEdit && naming !== "" && files.length < most && (
          <button type="button" className="tree-row tree-add" onClick={() => setNaming("")}>
            <span className="tree-chevron" />
            <Icon name={Add01Icon} size={16} />
            <span className="tree-label">New file</span>
          </button>
        )}
      </div>
      {onText ? (
        <SharedCode key={open.path} kept={words} path={open.path} text={open.text} dark={dark} canEdit={canEdit} onSave={(text, from) => onText(open.path, text, from)} />
      ) : (
        <CodeField key={open.path} path={open.path} text={open.text} dark={dark} canEdit={canEdit} onType={type} />
      )}
    </FilesSplit>
  );
}
