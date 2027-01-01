// Top bar: breadcrumb path (with drop targets), host/folder/trash toolbar, and global file search.
import { alto } from "@alto-os/sdk";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Input,
  SEGMENT,
  SEGMENT_ON,
  SEGMENTS,
} from "alto-ui";
import { pathTo } from "alto-ui/files";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { ArrowUpDown, FilePlus, FolderPlus, LayoutGrid, List, Search as SearchIcon, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { DROP, dropProps } from "./entry";
import { emptyTrash, find, go, hostOf, newFolder, openFile, pickIn, run, selectEntry, setLayout, setSearchBox, setSort, type Found, type Snapshot, type View } from "./state";

export function Crumbs({ v }: { v: Snapshot }) {
  const crumb = (label: string, to: View | undefined, drop?: { host: string; folder: string }) => {
    if (!to)
      return (
        <span key={`here:${label}`} aria-current="page" title={label} className="truncate px-1.5 font-semibold">
          {label}
        </span>
      );
    const id = drop ? `crumb:${drop.folder}` : "";
    return (
      <Button key={`${label}:${JSON.stringify(to)}`} variant="ghost" size="sm" title={label} className={cn("min-w-0 px-1.5 text-body text-muted-foreground", to.level !== "hosts" && "shrink", v.over === id && id && DROP)} onClick={() => go(to)} {...(drop && dropProps(id, drop.host, drop.folder))}>
        <span className="truncate">{label}</span>
      </Button>
    );
  };
  const sep = (i: number) => (
    <span key={`sep${i}`} aria-hidden className="text-muted-foreground/70">
      ›
    </span>
  );
  const parts: ReactNode[] = [];
  const view = v.view;
  if (view.level === "hosts") parts.push(crumb("Files", undefined));
  else {
    const host = hostOf(view.host);
    parts.push(crumb("Files", { level: "hosts" }), sep(0));
    if (view.level === "trash") parts.push(crumb(host?.label ?? view.host, { level: "host", host: view.host, folder: "" }), sep(1), crumb("Trash", undefined));
    else {
      const at = view.host;
      const path = v.index ? pathTo(v.index, at, view.folder) : [];
      parts.push(crumb(host?.label ?? at, v.index && view.folder ? { level: "host", host: at, folder: "" } : undefined, { host: at, folder: "" }));
      path.forEach((p, i) => parts.push(sep(i + 1), crumb(p.name, i < path.length - 1 ? { level: "host", host: at, folder: p.id } : undefined, { host: at, folder: p.id })));
    }
  }
  return (
    <nav aria-label="Where you are" className="flex min-w-0 flex-1 items-center gap-0.5 text-body max-lg:min-h-bar max-lg:basis-full">
      {parts}
    </nav>
  );
}

/** A tool in the bar: its icon, and its name beside it on a wide screen. */
function Tool({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-label={label} title={label} onClick={onClick} className="max-sm:size-control max-sm:px-0">
      {icon}
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}

/** The bar's tools for what the pane shows: a host's, a folder's or Trash's; while searching, only Sort and the view. */
export function Tools({ v, finding }: { v: Snapshot; finding: boolean }) {
  const view = v.view;
  const out: ReactNode[] = [];
  if (!finding && view.level === "host") {
    const host = hostOf(view.host);
    // New file: the shell's New dialog, here; the user picks the app, and it opens there.
    if (view.host !== "device") out.push(<Tool key="new" label="New file" icon={<FilePlus />} onClick={() => void run(() => alto.files.newFile(view.host, view.folder), "Couldn't make the file")} />);
    if (host?.folders) out.push(<Tool key="folder" label="New folder" icon={<FolderPlus />} onClick={() => void newFolder(view.host, view.folder)} />);
    if (host?.trash)
      out.push(
        <Button key="trash" variant="ghost" size="icon-sm" aria-label="Trash" title="Trash" onClick={() => go({ level: "trash", host: view.host })}>
          <Trash2 />
        </Button>,
      );
  }
  if (finding || view.level === "host")
    out.push(
      <DropdownMenu key="sort">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Sort by" title="Sort by">
            <ArrowUpDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuRadioGroup value={v.sort} onValueChange={(s) => setSort(s === "date" ? "date" : "name")}>
            <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="date">Date opened</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
  if (!finding && view.level === "trash" && v.trash.length)
    out.push(
      <Button key="empty" variant="ghost" size="sm" onClick={() => void emptyTrash()}>
        Empty Trash
      </Button>,
    );
  if (finding || view.level !== "trash")
    out.push(
      <div key="view" role="group" aria-label="View" className={cn(SEGMENTS, "ml-1")}>
        {(
          [
            ["grid", "Icons", LayoutGrid],
            ["list", "List", List],
          ] as const
        ).map(([l, label, Icon]) => (
          <button key={l} type="button" aria-label={label} title={label} aria-pressed={v.layout === l} className={cn(SEGMENT, "px-1.5 pointer-coarse:px-2", v.layout === l && SEGMENT_ON)} onClick={() => setLayout(l)}>
            <Icon className="size-4" />
          </button>
        ))}
      </div>,
    );
  return <div className="flex shrink-0 items-center gap-0.5 max-lg:pb-1.5">{out}</div>;
}

/**
 * Search: every host's files by name, as the user types. ↑ and ↓ pick a result, Enter opens the picked one (the top
 * one until another is picked), Escape clears it.
 */
export function Search({ v, found }: { v: Snapshot; found?: Found }) {
  const at = found ? pickIn(found, v.selected) : 0;
  const pick = (i: number) => {
    if (!found?.[i]) return;
    selectEntry(found[i].file.key);
    document.getElementById(`found-${i}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    // Last in the bar on a wide screen, so it stays put as the tools beside it change; first under the path on a narrower one.
    <div role="search" className="w-60 shrink-0 lg:order-last max-lg:w-auto max-lg:min-w-0 max-lg:flex-1 max-lg:pb-1.5">
      <div className="relative">
        <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={(el) => setSearchBox(el)}
          type="search"
          role="combobox"
          aria-label="Search files by name"
          aria-autocomplete="list"
          aria-expanded={!!found?.length}
          aria-controls="pane"
          aria-activedescendant={found?.length ? `found-${at}` : undefined}
          placeholder="Search files"
          autoComplete="off"
          spellCheck={false}
          value={v.query}
          className="h-control pl-8"
          onChange={(e) => find(e.currentTarget.value)}
          onKeyDown={(e) => {
            // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
            if (composing(e)) return;
            // A search field empties itself at Esc, which here only ends what is being composed.
            if (e.key === "Escape" && !escapes(e)) return e.preventDefault();
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (found) pick(Math.min(found.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter") {
              if (commitFirst(e)) return;
              e.preventDefault();
              const r = found?.[at];
              if (r) openFile(r.file);
            } else if (escapes(e)) {
              e.preventDefault();
              if (v.query) find("");
              else e.currentTarget.blur();
            }
          }}
        />
      </div>
    </div>
  );
}
