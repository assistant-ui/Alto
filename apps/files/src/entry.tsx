// File/folder tile and list row, icons, drag-and-drop helpers, and roving-tabindex keyboard navigation.
import { alto, type IndexedFile } from "@alto-os/sdk";
import { Button, cn } from "alto-ui";
import { nameParts } from "alto-ui/file-kinds";
import { dropMoves, sharedHow } from "alto-ui/files";
import { firstLetter } from "alto-ui/first-letter";
import { Cloud, Ellipsis, Folder, Monitor, Server, Users } from "lucide-react";
import type { ReactNode } from "react";
import { getShown, openMenu, run, selectEntry, setOver, type Item } from "./state";

const touch = matchMedia("(hover: none)").matches;

// --- Dragging a file or folder onto a folder (or a crumb, or the open folder's empty space).

const DRAG = "application/x-alto-file";

/** What makes `node` take a dragged file or folder into `folder`; `id` names it while one is over it. */
export function dropProps(id: string, host: string, folder: string) {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      if (getShown().over !== id) setOver(id);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (getShown().over === id && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOver("");
    },
    onDrop: (e: React.DragEvent) => {
      setOver("");
      const raw = e.dataTransfer.getData(DRAG);
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();
      const { kind, key } = JSON.parse(raw) as { kind: "file" | "folder"; key: string };
      const index = getShown().index;
      if (!index || !dropMoves(index, { kind, key }, host, folder)) return;
      if (kind === "file") void run(() => alto.files.move(key, folder), "Couldn't move it");
      else void run(() => alto.files.folders.move(host, key, folder), "Couldn't move the folder");
    },
  };
}
export const dragProps = (kind: "file" | "folder", key: string) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => e.dataTransfer.setData(DRAG, JSON.stringify({ kind, key })),
});
export const DROP = "ring-2 ring-inset ring-brand/60";

// --- Drawing

/** An icon: big on a tile, small on a list row. */
const ICON = "size-6 group-data-[layout=grid]/pane:size-11";

export function AppIcon({ name, icon }: { name: string; icon?: string }) {
  if (icon) return <img className={cn(ICON, "rounded-md object-cover group-data-[layout=grid]/pane:rounded-surface")} src={icon} alt="" />;
  return (
    <span aria-hidden className={cn(ICON, "grid place-items-center rounded-md bg-muted-foreground text-11 text-background group-data-[layout=grid]/pane:rounded-surface group-data-[layout=grid]/pane:text-xl")}>
      {firstLetter(name)}
    </span>
  );
}

export function HostIcon({ id }: { id: string }) {
  const Icon = id === "device" ? Monitor : id === "cloud" ? Cloud : Server;
  return <Icon aria-hidden strokeWidth={1.25} className={cn(ICON, "text-muted-foreground")} />;
}

export const FolderIcon = () => <Folder aria-hidden strokeWidth={1.25} className={cn(ICON, "fill-brand/10 text-brand")} />;

export function SharedMark({ f }: { f: IndexedFile }) {
  if (!f.shared) return null;
  const label = f.role && f.role !== "owner" ? "Shared with you" : sharedHow(f) === "shared by link" ? "Shared by link" : "Shared";
  return (
    <span role="img" aria-label={label} title={label} className="inline-grid shrink-0 text-muted-foreground">
      <Users className="size-3.5" />
    </span>
  );
}

/** The one option in the tab order (a roving tabindex): the selected one, else the first. */
export const lead = (ids: string[], selected: string) => (ids.includes(selected) ? selected : ids[0]);

/** The option an arrow, Home or End goes to from `from`, as the pane lays them out: on tiles, up and down go a row. */
function optionFrom(from: HTMLElement, key: string): HTMLElement | undefined {
  if (!key.startsWith("Arrow") && key !== "Home" && key !== "End") return;
  const pane = from.closest<HTMLElement>("[role=listbox]");
  if (!pane) return;
  const all = [...pane.querySelectorAll<HTMLElement>("[role=option]")];
  const at = all.indexOf(from);
  const row = (key === "ArrowDown" || key === "ArrowUp") && pane.dataset.layout === "grid" ? getComputedStyle(pane).gridTemplateColumns.split(" ").length : 1;
  const to: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - row, ArrowDown: at + row, Home: 0, End: all.length - 1 };
  return key in to ? all[to[key]!] : undefined;
}

/**
 * One thing in the pane: selects on click or focus, opens on double-click (a tap on touch), menu on right-click or "…".
 * Arrows, Home and End move through the pane; only the one that's `tabbable` is in the tab order.
 */
export function Entry(p: { id: string; optionId?: string; label: string; icon: ReactNode; meta: string; cols: string[]; open: () => void; items: () => Item[]; extra?: ReactNode; app?: IndexedFile["app"]; selected: boolean; tabbable: boolean; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  const { id, optionId, label, icon, meta, cols, open, items, extra, app, selected: on, tabbable, className, ...rest } = p;
  const { stem, ending, ext } = nameParts(app ?? {}, label);
  const menuAt = (x: number, y: number, back: HTMLElement) => openMenu(x, y, items(), back);
  return (
    <div
      {...rest}
      id={optionId}
      role="option"
      tabIndex={tabbable ? 0 : -1}
      // Its own name, so the "…" inside doesn't run on into it.
      aria-label={meta ? `${label}, ${meta}` : label}
      aria-selected={on}
      data-selected={on}
      className={cn(
        "group/item relative scroll-mt-32 cursor-default rounded-surface outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-foreground/[0.04] data-[selected=true]:bg-foreground/[0.07]",
        "group-data-[layout=grid]/pane:grid group-data-[layout=grid]/pane:content-start group-data-[layout=grid]/pane:justify-items-center group-data-[layout=grid]/pane:gap-2 group-data-[layout=grid]/pane:px-2 group-data-[layout=grid]/pane:pt-4 group-data-[layout=grid]/pane:pb-3 group-data-[layout=grid]/pane:text-center",
        "group-data-[layout=list]/pane:grid group-data-[layout=list]/pane:min-h-row group-data-[layout=list]/pane:grid-cols-subgrid group-data-[layout=list]/pane:col-span-full group-data-[layout=list]/pane:items-center group-data-[layout=list]/pane:rounded-control group-data-[layout=list]/pane:px-2 group-data-[layout=list]/pane:py-1",
        className,
      )}
      onClick={(e) => {
        if (touch) return open();
        selectEntry(id);
        e.currentTarget.focus();
      }}
      onFocus={(e) => {
        if (e.target !== e.currentTarget || getShown().selected === id) return;
        selectEntry(id);
      }}
      // On a touch screen its two taps did already.
      onDoubleClick={touch ? undefined : open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const to = e.metaKey || e.ctrlKey || e.altKey ? undefined : optionFrom(e.currentTarget, e.key);
        if (to) {
          e.preventDefault();
          to.focus();
        } else if (e.repeat) return; // Held down, a key acts once: by its next repeat the keyboard is on another row.
        else if (e.key === "Enter") open();
        else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) items().find((i) => i.danger)?.run();
        else if (e.key === "F2") items().find((i) => i.label === "Rename…")?.run();
        else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          menuAt(r.left + 16, r.top + 16, e.currentTarget);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        menuAt(e.clientX, e.clientY, e.currentTarget);
      }}
    >
      <span className="grid shrink-0 place-items-center">{icon}</span>
      <span className="grid w-full min-w-0 group-data-[layout=grid]/pane:justify-items-center">
        <span className="flex max-w-full min-w-0 items-center gap-1 group-data-[layout=grid]/pane:justify-center">
          {/* The extension is the app's, for show: dimmed, never part of the name. */}
          <span className="truncate text-13 font-medium group-data-[layout=grid]/pane:line-clamp-2 group-data-[layout=grid]/pane:whitespace-normal group-data-[layout=grid]/pane:break-words">
            {stem}
            {/* A list's row is one line, and a browser would break there all the same. */}
            <wbr className="group-data-[layout=list]/pane:hidden" />
            {ext ? <span className="font-normal text-muted-foreground">{ending}</span> : ending}
          </span>
          {extra}
        </span>
        {meta && <span className="max-w-full truncate text-meta text-muted-foreground group-data-[layout=list]/pane:hidden max-sm:group-data-[layout=list]/pane:block">{meta}</span>}
      </span>
      {cols.map((c, i) => (
        <span key={i} className="hidden truncate text-meta text-muted-foreground group-data-[layout=list]/pane:block max-sm:group-data-[layout=list]/pane:hidden">
          {c}
        </span>
      ))}
      {/* Out of the tab order: the menu key and Shift+F10 open the same menu. */}
      <Button
        variant="ghost"
        size="icon-sm"
        tabIndex={-1}
        aria-label={`More for ${label}`}
        className="text-muted-foreground opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 group-data-[selected=true]/item:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 group-data-[layout=grid]/pane:absolute group-data-[layout=grid]/pane:top-1 group-data-[layout=grid]/pane:right-1"
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          menuAt(r.left, r.bottom, e.currentTarget);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Ellipsis />
      </Button>
    </div>
  );
}
