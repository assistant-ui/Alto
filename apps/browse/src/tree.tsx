// The sidebar's tree: each location, with its folders and files under it. A press goes to where the thing is, its arrow
// shows what is in it, and a double press opens a file.
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Tree, TreeGroup, TreeItem, TreeItemIndicator, TreeItemLabel } from "@ui-sdk/react/tree";
import type { FileIndex } from "@alto-os/sdk";
import { pathTo } from "alto-ui/files";
import { Icon, Skeleton } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { awaited, entryOf, folderId, folderInOrder, isCounted, wayTo, type Entry, type Place } from "./files";
import { Glyph, placeIcon, useBrowse } from "./pane";

const nodeOf = (place: Place) => (place.at === "folder" ? folderId(place.host, place.folder) : place.at);
const isInside = (entry: Entry) => "folder" in entry;
const foldersFirst = (entries: Entry[]) => [...entries.filter(isInside), ...entries.filter((e) => !isInside(e))];

/** The branches the person left open: kept in the page's own storage, which is only a cache. */
function useOpened() {
  const [opened, set] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("browse:tree") ?? "") as string[];
    } catch {
      return [];
    }
  });
  const keep = (next: string[]) => {
    set(next);
    try {
      localStorage.setItem("browse:tree", JSON.stringify(next));
    } catch {
      // A private window: for this visit only.
    }
  };
  return [opened, keep] as const;
}

/** One row, and under it what is in it. `children` draws that only once it is open. */
function Branch({ id, label, icon, note, inside, row, children }: { id: string; label: string; icon: ReactNode; note?: ReactNode; inside?: boolean; row?: HTMLAttributes<HTMLElement>; children?: ReactNode }) {
  return (
    <TreeItem value={id} label={label}>
      <div className="tree-row" {...row}>
        <span className="tree-arrow">
          {inside && (
            <TreeItemIndicator>
              <Icon name={ArrowRight01Icon} size={14} />
            </TreeItemIndicator>
          )}
        </span>
        {icon}
        <TreeItemLabel className="tree-name">{label}</TreeItemLabel>
        {note != null && <small>{note}</small>}
      </div>
      {inside && (
        <TreeGroup className="tree-group">
          <div>{children}</div>
        </TreeGroup>
      )}
    </TreeItem>
  );
}

function Things({ entries }: { entries: Entry[] }) {
  const b = useBrowse();
  const index = b.index!;
  return entries.map((entry) => {
    const id = entry.id;
    const row: HTMLAttributes<HTMLElement> & { "data-over"?: true } = { ...b.dragOf(entry) };
    if (entry.kind !== "folder") return <Branch key={id} id={id} label={entry.name} icon={<Glyph entry={entry} size={20} />} row={{ ...row, onDoubleClick: () => b.open(entry) }} />;
    const { host, id: folder } = entry.folder;
    const over = `tree:${id}`;
    const within = foldersFirst(folderInOrder(index, host, folder, { by: "name", back: false }));
    return (
      <Branch key={id} id={id} label={entry.name} icon={<Glyph entry={entry} size={20} />} inside={within.length > 0} row={{ ...row, ...b.dropOn(over, host, folder), "data-over": b.over === over || undefined } as HTMLAttributes<HTMLElement>}>
        <Things entries={within} />
      </Branch>
    );
  });
}

export function PlaceTree({ index }: { index: FileIndex }) {
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const [opened, setOpened] = useOpened();
  const place = nodeOf(b.place);
  // What is selected in the place shown, where the tree has it in sight: else the place.
  const seen = b.picked && !isInside(b.picked) && opened.includes(place) ? b.picked.id : place;

  // Going into a folder, from anywhere, opens the tree down to it, once its host has listed it. What is in a closed branch isn't drawn, so the tree can't find it itself.
  const listed = entryOf(index, place) !== undefined;
  useEffect(() => {
    if (b.place.at !== "folder" || !listed) return;
    const { host, folder } = b.place;
    const above = folder ? [folderId(host, ""), ...pathTo(index, host, folder).slice(0, -1).map((d) => folderId(host, d.id))] : [];
    if (above.some((id) => !opened.includes(id))) setOpened([...new Set([...opened, ...above])]);
  }, [place, listed]);

  /** A press: a place opens, and a file is shown where it is. */
  function press(id: string) {
    const entry = entryOf(index, id);
    if (entry) b.go(...wayTo(index, entry));
    closeSheet();
  }

  return (
    <Tree className="tree" aria-label="Locations" mode="none" expandOnPress={false} current={b.query ? null : seen} expanded={opened} onExpandedChange={setOpened} onAction={press}>
      {index.hosts.map((h) => {
        const top: Place = { at: "folder", host: h.id, folder: "" };
        const over = `tree:${h.id}`;
        const within = foldersFirst(folderInOrder(index, h.id, "", { by: "name", back: false }));
        return (
          <Branch
            key={h.id}
            id={nodeOf(top)}
            label={h.label}
            icon={<Icon name={placeIcon(top)} />}
            note={awaited(index, top, "").length ? <Skeleton width={14} /> : (isCounted(index, h.id) && within.length) || undefined}
            inside={within.length > 0}
            row={{ ...b.dropOn(over, h.id, ""), "data-over": b.over === over || undefined } as HTMLAttributes<HTMLElement>}
          >
            <Things entries={within} />
          </Branch>
        );
      })}
    </Tree>
  );
}
