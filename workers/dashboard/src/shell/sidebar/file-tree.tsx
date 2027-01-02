// The sidebar's Files: the person's folders and files as a tree, as Notion's sidebar has its pages (the sidebar's sections). A press
// of a folder folds it open, folders in folders too, and one of a file opens it. A folder has New and More at its end, and a file or a
// folder of the person's own is dragged into another, or out to the top.
import { lazy, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { byName, moveTargets } from "alto-ui/files";
import { folderChange, folderPicture, type FolderLook } from "alto-ui/folder";
import { SidebarFolder, SidebarItem, SidebarNote } from "alto-ui/kit/sidebar";
import { IconButton } from "../../components/button";
import { LazyPart } from "../../components/error-boundary";
import { Icon } from "../../components/icon";
import { MenuItem, MenuSeparator, MenuSub } from "../../components/menu";
import { PinItem } from "../../components/pin-button";
import { canMove, changeFile, changeFolder, dropFolder } from "../../files/change-file";
import type { HomeFile, HostFolder } from "../../files/listing/entries";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { folderPin, setPinned, usePinned } from "./pinned";
import { failed } from "../panels/say";
import { More } from "./row-more";

const FolderDialog = lazy(() => import("../../components/folder-dialog").then((m) => ({ default: m.FolderDialog })));

/** How many files a folder shows until all are asked for. */
const FILES = 30;
/** Marks a drag of one of these rows. One whose row left the page meanwhile ends without a dragend here, and a file from the computer may come next. */
const ROW = "application/x-alto-row";
/** How long something dragged rests on a folded folder before that opens. */
const OPENS_MS = 600;
/** The top of the tree, where a drop is in no folder. */
const TOP = "";

export const folderKey = (d: Pick<HostFolder, "host" | "id">) => folderPin(d.host, d.id);

/** A folder's picture, whose front tips toward you, on its lower edge, while the folder is open. */
const FolderPicture = ({ look, open }: { look: FolderLook; open: boolean }) => (
  <span className="grid *:[grid-area:1/1]">
    <img src={folderPicture(look, "back")} alt="" width={16} height={16} draggable={false} />
    <img
      className={`origin-[50%_88%] motion-safe:[transition:transform_200ms_var(--kit-ease)] ${open ? "[transform:skewX(-18deg)_scaleY(0.74)]" : ""}`}
      src={folderPicture(look, "front", true)}
      alt=""
      width={16}
      height={16}
      draggable={false}
    />
  </span>
);

/** Puts the file in a folder of the cloud ("" its top). */
export const moveFile = (file: HomeFile, folder: string) => void changeFile(file, "move", { folder }).catch(failed);

/** Move to, in a file's menu or a folder's (`except`: itself, which can't go in itself): the top, and every folder by its path. `at`: where it is. */
export function MoveTo({ folders, at = TOP, except, onPick }: { folders: readonly HostFolder[]; at?: string; except?: string; onPick: (folder: string) => void }) {
  return (
    <MenuSub icon="folder-open" label="Move to">
      {moveTargets({ folders }, CLOUD, except).map((t) => (
        <MenuItem key={t.id} disabled={t.id === at} onClick={() => onPick(t.id)}>
          {t.path.join(" / ") || "Top of your files"}
        </MenuItem>
      ))}
    </MenuSub>
  );
}

/** New folder and a folder's Edit: `ask` opens the dialog, for a folder or for a new one in `parent`, and `dialog` is where it is drawn. `made`: a folder was made in this one. */
export function useFolderAsk(folders: readonly HostFolder[], made: (parent: string) => void) {
  const [asked, ask] = useState<{ folder?: HostFolder; parent: string }>();
  const save = (name: string, look: FolderLook) =>
    asked!.folder ? changeFolder({ op: "folder", id: asked!.folder.id, ...folderChange(asked!.folder, { name, ...look }) }) : changeFolder({ op: "mkdir", name, parent: asked!.parent, ...look }).then(() => made(asked!.parent));
  return {
    ask,
    dialog: asked && (
      <LazyPart name="folder" title="The dialog" onFail={() => ask(undefined)}>
        <FolderDialog folder={asked.folder} parent={folders.find((d) => d.host === CLOUD && d.id === asked.parent)?.name} onClose={() => ask(undefined)} onSave={save} />
      </LazyPart>
    ),
  };
}

interface Tree {
  files: readonly HomeFile[];
  folders: readonly HostFolder[];
  /** Not every file is in yet, so a folder with none may have some. */
  coming: boolean;
  /** Only some of the files are in it, by a filter, so a folder with none of them is left out. */
  filtered: boolean;
  sort: "name" | "changed";
  changed: (f: HomeFile) => number;
  /** The folders that are open, by folderKey. */
  open: readonly string[];
  onOpen: (key: string, open: boolean) => void;
  row: (file: HomeFile, drag?: string) => ReactNode;
  onNewFile: (folder: string) => void;
  onNewFolder: (parent: string) => void;
  onEdit: (folder: HostFolder) => void;
  onShow: (folder: HostFolder) => void;
}

export function FileTree({ files, folders, coming, filtered, sort, changed, open, onOpen, row, onNewFile, onNewFolder, onEdit, onShow }: Tree) {
  const pins = usePinned();
  /** What is in each folder, by its key, and at the top: also what is in one its host doesn't list, such as someone else's. */
  const inside = useMemo(() => {
    const known = new Set(folders.map(folderKey));
    const all = new Map<string, { folders: HostFolder[]; files: HomeFile[] }>();
    const at = (host: string, id: string | undefined) => {
      const key = id && known.has(folderPin(host, id)) ? folderPin(host, id) : TOP;
      if (!all.has(key)) all.set(key, { folders: [], files: [] });
      return all.get(key)!;
    };
    for (const d of [...folders].sort((a, b) => byName(a.name, b.name))) at(d.host, d.parent).folders.push(d);
    for (const f of [...files].sort((a, b) => (sort === "changed" ? changed(b) - changed(a) : 0) || byName(a.title, b.title))) at(f.host, f.folder).files.push(f);
    if (filtered) {
      const holds = (d: HostFolder): boolean => {
        const its = all.get(folderKey(d));
        return !!its && (its.files.length > 0 || its.folders.some(holds));
      };
      for (const its of [...all.values()].map((its) => ({ its, left: its.folders.filter(holds) }))) its.its.folders = its.left;
    }
    return all;
  }, [files, folders, filtered, sort, changed]);

  // What is dragged, by its row's name: a folder's key, or a file's.
  const dragged = useRef<{ file?: HomeFile; folder?: HostFolder }>(undefined);
  const opens = useRef<{ key: string; timer: ReturnType<typeof setTimeout> }>(undefined);
  const [over, setOver] = useState<string>();
  /** The row that is dragged here now. */
  const held = (e: DragEvent) => (e.dataTransfer.types.includes(ROW) ? dragged.current : undefined);
  /** The folder a drop here is in, by its key, TOP for none; undefined where it can't go, or is already. */
  const place = (e: DragEvent): string | undefined => {
    const it = held(e);
    if (!it) return undefined;
    const to = (e.target as Element).closest<HTMLElement>("[data-folder]")?.dataset.folder ?? TOP;
    const folder = folders.find((d) => folderKey(d) === to);
    if (to && folder?.host !== CLOUD) return undefined;
    const id = folder?.id ?? "";
    if (!moveTargets({ folders }, CLOUD, it.folder?.id).some((t) => t.id === id)) return undefined;
    const now = it.folder ? it.folder.parent : it.file!.folder;
    return (now ?? "") === id && !it.file?.draft ? undefined : to;
  };
  const rest = (key?: string) => {
    if (opens.current?.key === key) return;
    clearTimeout(opens.current?.timer);
    opens.current = key ? { key, timer: setTimeout(() => onOpen(key, true), OPENS_MS) } : undefined;
  };
  const end = () => {
    dragged.current = undefined;
    rest();
    setOver(undefined);
  };

  /** The folders that have been open. Only theirs are drawn: a tree has many more that stay folded, and one folded again keeps its rows while they fold away. */
  const drawn = useRef(new Set<string>()).current;
  for (const key of open) drawn.add(key);
  const rows = (key: string): ReactNode => {
    const { folders: its = [], files: here = [] } = inside.get(key) ?? {};
    if (key && !its.length && !here.length) return !coming && <SidebarNote>No files inside</SidebarNote>;
    return (
      <>
        {its.map(folderRow)}
        <Files files={here} row={(f) => row(f, canMove(f) ? f.key : undefined)} />
      </>
    );
  };
  const folderRow = (d: HostFolder): ReactNode => {
    const key = folderKey(d);
    const own = d.host === CLOUD;
    return (
      <SidebarFolder
        key={key}
        id={key}
        label={d.name}
        media={<FolderPicture look={d} open={open.includes(key)} />}
        open={open.includes(key)}
        over={over === key}
        onFold={() => onOpen(key, !open.includes(key))}
        drag={own ? key : undefined}
        end={
          <>
            <More name={d.name}>
              {own && (
                <MenuItem icon="folder-01" onClick={() => onNewFolder(d.id)}>
                  New folder inside
                </MenuItem>
              )}
              <MenuItem icon="arrow-up-right-01" onClick={() => onShow(d)}>
                Open in Library
              </MenuItem>
              <PinItem pinned={pins.includes(key)} onChange={(on) => setPinned(key, on)} />
              {own && (
                <>
                  <MenuSeparator />
                  <MenuItem icon="pencil-edit-02" onClick={() => onEdit(d)}>
                    Edit…
                  </MenuItem>
                  <MoveTo folders={folders} at={d.parent} except={d.id} onPick={(parent) => void changeFolder({ op: "folder", id: d.id, parent }).catch(failed)} />
                  <MenuSeparator />
                  <MenuItem icon="delete-02" danger onClick={() => void dropFolder(d.id).catch(failed)}>
                    Delete
                  </MenuItem>
                </>
              )}
            </More>
            {own && <IconButton size="md" icon="add-01" label={`New file in ${d.name}`} tip="New file" onClick={() => onNewFile(d.id)} />}
          </>
        }
      >
        {drawn.has(key) && rows(key)}
      </SidebarFolder>
    );
  };
  return (
    <div
      className="sidebar-tree"
      data-over={over === TOP || undefined}
      onDragStart={(e) => {
        const name = (e.target as Element).closest<HTMLElement>("[data-drag]")?.dataset.drag;
        const folder = folders.find((d) => folderKey(d) === name);
        const file = folder ? undefined : files.find((f) => f.key === name);
        if (!folder && !file) return;
        dragged.current = { folder, file };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(ROW, name!);
        e.dataTransfer.setData("text/plain", folder?.name ?? file!.title);
      }}
      onDragOver={(e) => {
        const to = place(e);
        setOver(to);
        const on = held(e) && (e.target as Element).closest<HTMLElement>("[data-folder]")?.dataset.folder;
        rest(on && !open.includes(on) ? on : undefined);
        if (to === undefined) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        rest();
        setOver(undefined);
      }}
      onDrop={(e) => {
        const to = place(e);
        const { file, folder } = held(e) ?? {};
        end();
        if (to === undefined) return;
        e.preventDefault();
        const id = folders.find((d) => folderKey(d) === to)?.id ?? "";
        if (folder) void changeFolder({ op: "folder", id: folder.id, parent: id }).catch(failed);
        else moveFile(file!, id);
      }}
      onDragEnd={end}
    >
      {rows(TOP)}
    </div>
  );
}

/** The files of a folder, an app or a connection, the first of them until all are asked for. */
export function Files({ files, first = FILES, row }: { files: readonly HomeFile[]; first?: number; row: (file: HomeFile) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? files : files.slice(0, first)).map((f) => row(f))}
      {!all && files.length > first && (
        <SidebarItem media={<Icon name="more-horizontal" />} onClick={(e) => (e.stopPropagation(), setAll(true))}>
          Show {files.length - first} more
        </SidebarItem>
      )}
    </>
  );
}
