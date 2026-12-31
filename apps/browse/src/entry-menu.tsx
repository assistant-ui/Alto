import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  Copy01Icon,
  CursorRectangleSelection01Icon,
  Delete02Icon,
  Download01Icon,
  Edit02Icon,
  PinIcon,
  FilterIcon,
  FolderExportIcon,
  GitForkIcon,
  Home01Icon,
  InformationCircleIcon,
  Link01Icon,
  Logout03Icon,
  SortByDown02Icon,
  SquareLock02Icon,
  Undo02Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { type FileIndex } from "@alto-os/sdk";
import { Item, LikeIcon, Line, Sub, useNarrow, type AnyIcon } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { Fragment, useState } from "react";
import { canMove, canShare, ownsFile } from "alto-ui/files";
import { backTo, opensInTrash, downloadsFiles, exportable, dropsNot, dropWord, dropWordOf, pinsIn, keepsLooks, homeable, moveSelection, onHome, takesOffHome, placeName, placeOf, samePlace, type Entry, type FileEntry } from "./files";
import { VIEWS, placeIcon, useBrowse } from "./browse-context";
import { ViewItems, SortItems, canFilter, FilterItems, NewItems } from "./view-menus";

/** Shows the Info panel about what is selected. */
function InfoItem({ select }: { select: string }) {
  const b = useBrowse();
  const panels = usePanels();
  return (
    <Item
      icon={InformationCircleIcon}
      onSelect={() => {
        b.select(select);
        b.showTab("");
        if (!panels.isOpen("right")) panels.toggle("right");
      }}
    >
      Get info
    </Item>
  );
}

function HomeItem({ entry, thing }: { entry: Entry; thing: object }) {
  const b = useBrowse();
  if (entry.kind === "app" && !homeable(b.index!, entry.app)) return null;
  const off = onHome(thing) && takesOffHome(b.index!);
  return (
    <Item icon={Home01Icon} onSelect={() => (off ? b.offHome(entry) : b.addToHome(entry))}>
      {off ? "Remove from Home" : "Add to Home"}
    </Item>
  );
}

/** Whether it can be pinned: a file, a folder or an app, with a shell that keeps them. */
export const canPin = (index: FileIndex, entry: Entry) => !!pinsIn(index) && (entry.kind === "file" || entry.kind === "folder" || entry.kind === "app");

/** Pin in a menu, as the kit's LikeButton: the pin fills with a pop and a burst, and the menu stays, so it is seen. */
function PinItem({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const [pops, setPops] = useState(0);
  if (!canPin(b.index!, entry)) return null;
  const on = pinsIn(b.index!)!.includes(entry.id);
  return (
    <Item keepOpen media={<LikeIcon key={pops} icon={PinIcon} on={on} pops={pops} />} onSelect={() => (on || setPops(pops + 1), b.pin(entry, !on))}>
      {on ? "Unpin" : "Pin"}
    </Item>
  );
}

/** Takes it away, in the word for it. Alto asks first, or Library for what is in Trash; an empty folder just goes, and for any other Alto asks. */
function DropItem({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const word = dropWord(entry);
  return (
    word && (
      <>
        <Line />
        <Item icon={dropIcon(word)} danger shortcut="mod+delete" onSelect={() => b.remove(entry)}>{entry.kind === "folder" ? word : `${word}…`}</Item>
      </>
    )
  );
}

export const dropIcon = (word: string) => (word === "Leave" ? Logout03Icon : Delete02Icon);

/** Under Put back in a menu: who it lets in again. */
function Back({ entries }: { entries: Entry[] }) {
  const again = backTo(entries);
  return again ? <p className="menu-label">{again}</p> : null;
}

function EntryItems({ entry }: { entry: Entry }) {
  const b = useBrowse();
  const index = b.index!;
  if (entry.kind === "trashed")
    return (
      <>
        {opensInTrash(entry) && <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>}
        <Item icon={Undo02Icon} onSelect={() => b.putBack([entry.file])}>Put back</Item>
        <Back entries={[entry]} />
        <InfoItem select={entry.id} />
        <DropItem entry={entry} />
      </>
    );
  if (entry.kind === "location")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
      </>
    );
  if (entry.kind === "folder")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
        <HomeItem entry={entry} thing={entry.folder} />
        <PinItem entry={entry} />
        <Line />
        <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>{keepsLooks(index, entry.folder.host) ? "Edit…" : "Rename…"}</Item>
        <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>
        <DropItem entry={entry} />
      </>
    );
  if (entry.kind === "draft")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
      </>
    );
  if (entry.kind === "app")
    return (
      <>
        <Item icon={ArrowUpRight01Icon} shortcut="enter" disabled={entry.app.soon} end={entry.app.soon && "No build yet"} onSelect={() => b.open(entry)}>Open</Item>
        <InfoItem select={entry.id} />
        <HomeItem entry={entry} thing={entry.app} />
        <PinItem entry={entry} />
        {entry.app.forkable && <Item icon={GitForkIcon} onSelect={() => b.forkApp(entry.app)}>Fork…</Item>}
        <DropItem entry={entry} />
      </>
    );
  const f = entry.file;
  const owner = ownsFile(index, f);
  const shares = canShare(index, f);
  const at = placeOf(index, f);
  const elsewhere = !samePlace(b.place, at) || !!b.query;
  return (
    <>
      <Item icon={ArrowUpRight01Icon} shortcut="enter" onSelect={() => b.open(entry)}>Open in {f.app.name}</Item>
      {elsewhere && <Item icon={placeIcon(at)} onSelect={() => b.go(at, entry.id)}>Show in {at.folder ? `“${placeName(index, at)}”` : placeName(index, at)}</Item>}
      <InfoItem select={entry.id} />
      <HomeItem entry={entry} thing={f} />
      <PinItem entry={entry} />
      <Line />
      {b.canRename(entry) && <Item icon={Edit02Icon} shortcut="f2" onSelect={() => b.rename(entry)}>Rename…</Item>}
      {canMove(index, f) && <Item icon={FolderExportIcon} onSelect={() => b.move(entry)}>Move to…</Item>}
      {/* A copy on its host: a duplicate, or into a fork of its app on this device (Alto asks before that one). */}
      {owner && shares && <Item icon={Copy01Icon} onSelect={() => b.fork(f)}>Duplicate</Item>}
      {owner && shares && downloadsFiles(index) && <Item icon={Download01Icon} disabled={!exportable(index, f)} end={!exportable(index, f) && NO_EXPORT} onSelect={() => b.download(f)}>Export data (.zip)</Item>}
      {f.forks?.map((fork) => (
        <Item key={fork.did} icon={GitForkIcon} onSelect={() => b.fork(f, fork.did)}>Fork into {fork.name}…</Item>
      ))}
      {(b.canRename(entry) || f.forks) && (shares || f.url || f.openWeb) && <Line />}
      {shares && <Item icon={UserAdd01Icon} onSelect={() => b.share(f)}>Share…</Item>}
      {f.url && <Item icon={Link01Icon} onSelect={() => b.copyLink(f)}>Copy file address</Item>}
      {f.openWeb && <Item icon={SquareLock02Icon} onSelect={() => b.closeWeb(f)}>Close to the web</Item>}
      <DropItem entry={entry} />
    </>
  );
}

/** What can be done with the place itself. */
function PlaceItems() {
  const b = useBrowse();
  const narrow = useNarrow();
  return (
    <>
      {b.place.at !== "trash" && (
        <>
          <NewItems named />
          <Line />
        </>
      )}
      <Sub icon={VIEWS.find((v) => v.value === b.view)!.icon} label="View" width={180}>
        <ViewItems />
      </Sub>
      {!b.query && (
        <Sub icon={SortByDown02Icon} label="Sort" width={180}>
          <SortItems />
        </Sub>
      )}
      {/* On a phone the bar's alone: a third menu has nowhere to go there. */}
      {!narrow && canFilter(b) && (
        <Sub icon={FilterIcon} label="Filter">
          <FilterItems />
        </Sub>
      )}
      <Line />
      <InfoItem select="" />
      {b.view !== "gallery" && b.entries.length > 1 && <Item icon={CursorRectangleSelection01Icon} shortcut="mod+a" onSelect={() => b.mark(b.entries.map((e) => e.id))}>Select all</Item>}
      {b.place.at === "trash" && b.trash.length > 0 && (
        <>
          <Line />
          <Item icon={Delete02Icon} danger onSelect={b.emptyTrash}>Empty Trash…</Item>
        </>
      )}
    </>
  );
}

interface Doing {
  icon: AnyIcon;
  label: string;
  /** Its short name, for a button. */
  word: string;
  /** Why it can't be done with these. */
  not?: string;
  danger?: boolean;
  run: () => void;
}

/** The first things to do with what is selected, one or several: always the same ones, and one that can't be done says why. */
export function useDoings(entries: Entry[]): Doing[] {
  const b = useBrowse();
  const index = b.index;
  if (!index || !entries.length) return [];
  const [only] = entries.length === 1 ? entries : [];
  // One alone may be left too, and says so as it does in its own menu.
  const drop = only ? dropWord(only) : dropWordOf(index, entries);
  const dropping: Doing = {
    icon: dropIcon(drop ?? ""),
    label: !drop || entries.every((e) => e.kind === "folder") ? (drop ?? "Delete") : `${drop}…`,
    word: drop ?? "Delete",
    not: drop ? undefined : dropsNot(entries),
    danger: true,
    run: () => (only ? b.remove(only) : b.removeAll(entries)),
  };
  const trashed = entries.flatMap((e) => (e.kind === "trashed" ? [e.file] : []));
  if (trashed.length) return [{ icon: Undo02Icon, label: "Put back", word: "Put back", run: () => b.putBack(trashed) }, dropping];
  const kept = pinsIn(index);
  const selection = moveSelection(index, entries);
  const pinnable = entries.filter((e) => canPin(index, e));
  const on = pinnable.length > 0 && pinnable.every((e) => kept!.includes(e.id));
  return [
    ...(kept
      ? [{ icon: PinIcon, label: on ? "Unpin" : "Pin", word: on ? "Unpin" : "Pin", not: pinnable.length ? undefined : "Only files, folders and apps can be pinned", run: () => pinnable.forEach((e) => kept.includes(e.id) === on && b.pin(e, !on)) }]
      : []),
    { icon: FolderExportIcon, label: "Move to…", word: "Move", not: typeof selection === "string" ? selection : undefined, run: () => (only ? b.move(only) : b.moveAll(entries)) },
    dropping,
  ];
}

/** Beside Export data, for an app that works with an outside service. */
const NO_EXPORT = "Not for this app yet";

/** What can be done with several things at once. What only some of them can have done says how many it is for. */
function SeveralItems({ entries }: { entries: Entry[] }) {
  const b = useBrowse();
  const panels = usePanels();
  const index = b.index!;
  const doings = useDoings(entries);
  const part = (some: unknown[]) => (some.length < entries.length ? `${some.length} of ${entries.length}` : undefined);
  const homes = entries.filter((e) => e.kind === "file" || e.kind === "folder" || (e.kind === "app" && homeable(index, e.app)));
  const off = takesOffHome(index) && homes.every((e) => onHome(e.kind === "folder" ? e.folder : e.kind === "app" ? e.app : (e as FileEntry).file));
  const files = entries.flatMap((e) => (e.kind === "file" ? [e.file] : []));
  const mine = files.filter((f) => ownsFile(index, f) && canShare(index, f));
  const exported = mine.filter((f) => exportable(index, f));
  const linked = files.filter((f) => f.url);
  return (
    <>
      {!panels.isOpen("right") && <Item icon={InformationCircleIcon} onSelect={() => (b.showTab(""), panels.toggle("right"))}>Get info</Item>}
      {homes.length > 0 && <Item icon={Home01Icon} end={part(homes)} onSelect={() => b.homeAll(homes, !off)}>{off ? "Remove from Home" : "Add to Home"}</Item>}
      {doings.map((d) => !d.danger && !d.not && <Item key={d.label} icon={d.icon} end={d.icon === PinIcon ? part(entries.filter((e) => canPin(index, e))) : undefined} onSelect={d.run}>{d.label}</Item>)}
      <Back entries={entries} />
      {mine.length > 0 && <Item icon={Copy01Icon} end={part(mine)} onSelect={() => b.forkAll(mine)}>Duplicate</Item>}
      {mine.length > 0 && downloadsFiles(index) && <Item icon={Download01Icon} disabled={!exported.length} end={exported.length ? part(exported) : NO_EXPORT} onSelect={() => b.downloadAll(exported)}>Export data (.zip)</Item>}
      {linked.length > 0 && <Item icon={Link01Icon} end={part(linked)} onSelect={() => b.copyLinks(linked)}>{linked.length > 1 ? "Copy file addresses" : "Copy file address"}</Item>}
      <Item icon={Cancel01Icon} shortcut="esc" onSelect={() => b.mark([])}>Deselect</Item>
      {doings.map((d) => d.danger && !d.not && (
        <Fragment key={d.label}>
          <Line />
          <Item icon={d.icon} danger shortcut="mod+delete" onSelect={d.run}>{d.label}</Item>
        </Fragment>
      ))}
    </>
  );
}

/** What can be done with what is selected, else with the page. */
export function MenuItems() {
  const { picked, several } = useBrowse();
  if (several.length) return <SeveralItems entries={several} />;
  return picked ? <EntryItems entry={picked} /> : <PlaceItems />;
}
