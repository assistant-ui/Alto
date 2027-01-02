import { PinIcon, Link01Icon, MoreHorizontalIcon, UserMultipleIcon, PackageIcon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { type FileIndex } from "@alto-os/sdk";
import { ago } from "alto-ui/ago";
import { AppPicture, DOES, Picture, STATES, Verified, Words, connectsBy, mayIcon, sentence } from "alto-ui/app-info";
import { logoOf } from "alto-ui/app-info/logos";
import { startsOn, toolCount, toolName, toolsKnown, eventsKnown, canSay, saidOf, isVerified, type AppConnection, type AppPermission, type ListedApp, type Told } from "alto-ui/app-info/says";
import { eventIcon, toolIcon } from "alto-ui/app-info/tool-icons";
import { AvatarGroup, cx, Icon, iconButton, LikeButton, Menu, Skeleton, SkeletonReveal, Tip, type Face } from "alto-ui/kit";
import { drivePicture, folderPicture } from "alto-ui/folder";
import { cloneElement, useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { nameParts, shownExtension } from "alto-ui/file-kinds";
import { daysLeft, fileKind, formatSize, isDraft } from "alto-ui/files";
import { authorIn, ROLES } from "./facets";
import { appAwaited, appUnlisted, changedAt, opensInTrash, countIn, filesOf, hasLink, isCounted, items, peopleIn, holderOf, whereIs, type Entry } from "./files";
import { placeIcon, type Browse, useBrowse } from "./browse-context";
import { MenuItems } from "./entry-menu";
import { type Given } from "./use-option";

// --- What a thing looks like and says

/** A location's drive, a folder, or an app's icon, which its files have too. */
export function Glyph({ entry, size }: { entry: Entry; size: number }) {
  if (entry.kind === "folder") return <Picture src={folderPicture(entry.folder, undefined, size < 32)} size={size} />;
  if (entry.kind === "location") return <Picture src={drivePicture(size < 32 ? undefined : (placeIcon({ at: "folder", host: entry.folder.host, folder: "" }) as IconSvgElement))} size={size} />;
  if (entry.kind === "app") return <AppPicture app={entry.app} size={size} />;
  if (entry.kind === "draft") return <AppPicture app={entry.draft} size={size} />;
  return <AppPicture app={entry.file.app} size={size} />;
}

export const extensionOf = (entry: Entry) => (entry.kind === "file" ? shownExtension(entry.file.app, entry.name) : undefined);

/** A file's name, with its app's extension after it: for show, never part of the name. */
export function Name({ entry }: { entry: Entry }) {
  if (entry.kind !== "file") return entry.name;
  const { stem, ending, ext } = nameParts(entry.file.app, entry.name);
  return (
    <>
      {stem}
      <wbr />
      {ext ? <span className="ext">{ending}</span> : ending}
    </>
  );
}

/** A press on how many more there are, or in the list that opens, is none on the row. One on a face is. */
const ofRest = (e: MouseEvent) => void ((e.target as Element).closest("button, .pop") && e.stopPropagation());

/** Who a shared file is shared with, or only that it is, where its host doesn't say who. */
export function SharedWith({ entry, lead }: { entry: Entry; lead?: boolean }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = peopleIn(entry.file);
  if (shared)
    return (
      <span className="shared-with" onClick={ofRest} onPointerDown={ofRest} onContextMenu={ofRest}>
        <AvatarGroup label={`Shared, ${shared.count} ${shared.count === 1 ? "person" : "people"}`} people={shared.people.map((p) => ({ name: p.name, image: p.image, note: p.you ? "You" : ROLES[p.role] }))} count={shared.count} max={4} size={20} tabIndex={lead ? 0 : -1} />
      </span>
    );
  return hasLink(entry.file) ? null : "Shared";
}

const NONE = "None";

const counted = (n: number, what: string) => (n ? `${n} ${n === 1 ? what : `${what}s`}` : NONE);

/** The tools an app gives agents: the page reads them while its table shows. */
export function ToolGroup({ app, lead }: { app: ListedApp; lead?: boolean }) {
  // One with no build has nothing to read.
  const n = app.soon ? null : toolCount(app);
  const all = (typeof n === "number" && toolsKnown(app)) || [];
  const faces = all.map((t): Face => ({ name: toolName(t), icon: toolIcon(t), note: t.does && DOES[t.does] }));
  return (
    <SkeletonReveal loading={n === undefined} skeleton={<GroupWait />}>
      {typeof n === "number" ? <IconGroup label={counted(n, "tool")} first={onceEach(faces)} all={faces} lead={lead} /> : null}
    </SkeletonReveal>
  );
}

/** The events it tells agents of, read with its tools. */
export function EventGroup({ app, lead }: { app: ListedApp; lead?: boolean }) {
  const n = app.soon ? null : toolCount(app);
  const faces = eventsKnown(app).map((e): Face => ({ name: toolName(e), icon: eventIcon(e) }));
  return (
    <SkeletonReveal loading={n === undefined} skeleton={<GroupWait />}>
      {typeof n === "number" ? <IconGroup label={counted(faces.length, "event")} first={onceEach(faces)} all={faces} lead={lead} /> : null}
    </SkeletonReveal>
  );
}

/** Whether an app has a start page. */
export function StartPage({ app }: { app: ListedApp }) {
  const has = startsOn(app);
  return has === undefined ? null : has ? "Yes" : "No";
}

/** A few faces or icons, on their way. */
export const GroupWait = () => <Skeleton width={54} height={20} radius={10} />;

/** What is said of an app once it is asked, in a cell: nothing where it can't be said, or couldn't be read. */
export function Says<W extends Told>({ what, app, width = 40, group, children }: { what: W; app: ListedApp; width?: number; group?: boolean; children: (now: NonNullable<ReturnType<typeof saidOf<W>>>) => ReactNode }) {
  const now = canSay(what, app) ? saidOf(what, app) : null;
  return (
    <SkeletonReveal loading={now === undefined} skeleton={group ? <GroupWait /> : <Words width={width} />}>
      {now ? children(now) : null}
    </SkeletonReveal>
  );
}

/** What an app is built with, or uses, as people are: a few of their icons, and a press opens them all. */
function IconGroup({ label, first, all, lead }: { label: string; first: Face[]; all: Face[]; lead?: boolean }) {
  if (!all.length)
    return (
      <span className="no-things" role="img" aria-label={NONE}>
        –
      </span>
    );
  return (
    <span className="things" onClick={ofRest} onPointerDown={ofRest} onContextMenu={ofRest}>
      <AvatarGroup label={label} people={first} count={all.length} max={4} size={20} list={all} tabIndex={lead ? 0 : -1} />
    </span>
  );
}

/** Each picture once, then each icon once, and only then the ones that look like one before. */
const onceEach = (faces: Face[]) => {
  const again = (f: Face) => faces.find((o) => (f.image ? o.image === f.image : !o.image && o.icon === f.icon)) !== f;
  const rank = (f: Face) => (again(f) ? 2 : f.image ? 0 : 1);
  return [...faces].sort((a, b) => rank(a) - rank(b));
};

/** The packages an app is built with. */
export function Packages({ all, lead }: { all: { name: string; version: string }[]; lead?: boolean }) {
  const faces = all.map(({ name, version }): Face => ({ name, note: version, ...(logoOf(name) ? { image: logoOf(name) } : { icon: PackageIcon }) }));
  return <IconGroup label={counted(all.length, "package")} first={onceEach(faces)} all={faces} lead={lead} />;
}

export const Connected = ({ all, lead }: { all: AppConnection[]; lead?: boolean }) => {
  const faces = all.map((c): Face => ({ name: c.name, ...(c.kind === "site" ? {} : { note: c.detail }), ...(c.icon ? { image: c.icon } : c.kind === "app" ? {} : { icon: connectsBy(c) }) }));
  return <IconGroup label={counted(all.length, "connection")} first={faces} all={faces} lead={lead} />;
};

export const Permitted = ({ all, lead }: { all: AppPermission[]; lead?: boolean }) => {
  const faces = all.map((p): Face => ({ name: p.name, icon: mayIcon(p), note: STATES[p.state] }));
  return <IconGroup label={counted(all.length, "permission")} first={faces} all={faces} lead={lead} />;
};

/** Who an app is by, with Alto's check where it made sure of them. */
export function Author({ entry }: { entry: Entry }) {
  const by = authorIn(entry);
  return by && entry.kind === "app" && isVerified(entry.app) ? <Verified by={by} /> : by;
}

/**
 * Who a shared file is shared with, and a link when one opens it; only that it is shared, where its host says neither.
 * `brief`: an icon alone, where there is no room for people.
 */
export function SharedMark({ entry, brief, lead }: { entry: Entry; brief?: boolean; lead?: boolean }) {
  if (entry.kind !== "file" || !entry.file.shared) return null;
  const shared = brief ? undefined : peopleIn(entry.file);
  const link = hasLink(entry.file);
  return (
    <>
      {shared && <SharedWith entry={entry} lead={lead} />}
      {(link || !shared) && (
        <span className={cx("shared-mark", link && "is-link")} role="img" aria-label={link ? "Shared by link" : "Shared"}>
          <Icon name={link ? Link01Icon : UserMultipleIcon} size={14} />
        </span>
      )}
    </>
  );
}

const kindOf = (entry: Entry) => (entry.kind === "location" ? "Location" : entry.kind === "folder" ? "Folder" : entry.kind === "app" ? "Application" : entry.kind === "draft" ? "Draft app" : entry.kind === "file" ? fileKind(entry.file) : entry.file.app.name);

/** The same for Details, where the app a file is of has a row of its own. */
export const typeOf = (entry: Entry) => (entry.kind === "file" && isDraft(entry.file) ? "Draft" : "file" in entry && !opensInTrash(entry) ? "File" : kindOf(entry));

export const openedOf = (entry: Entry) => (entry.kind === "app" ? (entry.app.added === undefined ? "not added" : `added ${ago(entry.app.added)}`) : entry.kind === "draft" ? `edited ${ago(entry.draft.edited)}` : entry.kind === "trashed" ? `deleted ${ago(entry.file.deleted)}` : entry.kind === "file" && entry.file.at !== undefined ? ago(entry.file.at) : "");

/** A file's size, or how much there is in a folder or of an app: nothing while there may be more. */
export function sizeOf(index: FileIndex, entry: Entry): string {
  if ("folder" in entry) return !isCounted(index, entry.folder.host) ? "" : items(countIn(index, entry.folder));
  if (entry.kind === "file") return entry.file.size === undefined ? "" : formatSize(entry.file.size);
  const files = entry.kind === "app" && !appAwaited(index, entry.app.did) && !appUnlisted(index, entry.app.did) ? filesOf(index, entry.app) : 0;
  return files ? `${files} ${files === 1 ? "file" : "files"}` : "";
}

/** What a list in the Info panel says at a thing's end: how large it is and when it last changed, else was opened, as far as that is known, or else where it is. */
export function endOf(index: FileIndex, entry: Entry): string {
  if (entry.kind === "app" || entry.kind === "draft" || entry.kind === "trashed") return sentence(openedOf(entry));
  const at = entry.kind === "file" ? (changedAt(entry.file) ?? entry.file.at) : undefined;
  const known = [sizeOf(index, entry), at === undefined ? "" : ago(at)].filter(Boolean).join(" · ");
  if (known) return sentence(known);
  if (entry.kind === "file" && isDraft(entry.file)) return "Draft";
  const holder = holderOf(index, entry);
  return holder ? whereIs(index, holder) : "";
}

/** What the page has to do with what is said of a thing. */
type Listed = Pick<Browse, "index" | "gathered">;

const whereOf = (b: Listed, entry: Entry) => {
  const at = b.gathered && holderOf(b.index!, entry);
  return at ? whereIs(b.index!, at) : undefined;
};

/** What a thing is, or where it is in a place that gathers them. */
export const whatOf = (b: Listed, entry: Entry) => (b.gathered && entry.kind === "app" ? "Applications" : entry.kind === "draft" && entry.draft.added ? "In your apps" : (whereOf(b, entry) ?? kindOf(entry)));

/** What a thing's line has from the page. The rest is the thing's own, and how long ago that was. */
export const factsOf = (b: Listed, entry: Entry) => ({ what: whatOf(b, entry), size: sizeOf(b.index!, entry) });

export const lineFrom = ({ what, size }: ReturnType<typeof factsOf>, entry: Entry): string => [what, size, openedOf(entry), entry.kind === "trashed" && `${daysLeft(entry.file.purgeAt)} left`].filter(Boolean).join(" · ");

/** What it is in one line, where there are no columns: in the list, a table with little room, and the gallery. */
export const lineOf = (b: Listed, entry: Entry): string => lineFrom(factsOf(b, entry), entry);

/** For a control in a row, or over the rows: what happens in it or in its menu bubbles through here, and is no press on the row or beside it. */
export const APART: HTMLAttributes<HTMLElement> = {
  onClick: (e) => e.stopPropagation(),
  onPointerDown: (e) => e.stopPropagation(),
  onContextMenu: (e) => void (e.currentTarget.contains(e.target as Node) || e.stopPropagation()),
};

/** Hands on what a menu or a tip gives the button it is for. */
function Hand({ to, ...given }: { to: (given: object) => void }) {
  useLayoutEffect(() => to(given));
  return null;
}

/**
 * A button that gets its menu and its tip (`children`, around the trigger they are given) as it is first reached: with
 * thousands of things in a view, most of what it took to draw was theirs. The button stays the same one, so what reached it,
 * the pointer, the focus or a press, goes to them as well.
 */
function Reached({ button, children }: { button: ReactElement<HTMLAttributes<HTMLElement>>; children: (trigger: ReactElement) => ReactNode }) {
  const [reached, setReached] = useState(false);
  const [given, give] = useState<object>();
  const reach = () => reached || flushSync(() => setReached(true));
  const popups = useMemo(() => reached && children(<Hand to={give} />), [reached, children]);
  return (
    <>
      {cloneElement(button, { onPointerOverCapture: reach, onFocusCapture: reach, onClickCapture: reach, ...given })}
      {popups}
    </>
  );
}

/** What a right press on it has, at the end of its row, for who doesn't know of that press. */
export function MoreButton({ entry, lead, of, now, option }: Given & { option: RefObject<HTMLElement | null> }) {
  // With many selected at once, that shows first, and what each button is for now comes after.
  const name = useDeferredValue(of);
  return useMemo(
    () => (
      <span {...APART}>
        <Reached
          // The one in the tab order is the selected thing's, or the first one's: as the things' own.
          button={iconButton({ icon: MoreHorizontalIcon, label: `More for ${name}`, tabIndex: lead ? 0 : -1, "aria-haspopup": "menu", "aria-expanded": false })}
        >
          {(trigger) => (
            <Menu
              label={name}
              tip={`More for ${name}`}
              align="end"
              width={220}
              // A row that has the focus is selected (optionOf): one let go of here, by Deselect, doesn't get it back.
              refocus={() => (option.current?.getAttribute("aria-selected") === "true" ? option.current : null)}
              onOpenChange={(open) => void (open && !now.current.b.markedIds.has(entry.id) && now.current.b.select(entry.id))}
              trigger={trigger}
            >
              <MenuItems />
            </Menu>
          )}
        </Reached>
      </span>
    ),
    [entry.id, name, lead],
  );
}

/** What a double press does, or the way out of Trash. */
export function MainButton({ entry, className }: { entry: Entry; className: string }) {
  const b = useBrowse();
  return (
    <button type="button" className={className} disabled={entry.kind === "app" && entry.app.soon} onClick={() => (entry.kind === "trashed" ? b.putBack([entry.file]) : b.open(entry))}>
      {entry.kind === "trashed" ? "Put back" : "Open"}
    </button>
  );
}

/** Whether it is in the Pinned of Alto's sidebar (`on`), and a press away from it. */
export function PinToggle({ entry, on, pin, disc, tabIndex }: { entry: Entry; on: boolean; pin: Browse["pin"]; disc?: boolean; tabIndex?: number }) {
  const now = useRef(pin);
  now.current = pin;
  return useMemo(
    () => (
      <Reached button={<LikeButton icon={PinIcon} disc={disc} tabIndex={tabIndex} liked={on} label={`${on ? "Unpin" : "Pin"} ${entry.name}`} onChange={(next) => now.current(entry, next)} />}>
        {(trigger) => (
          <Tip label={on ? "Unpin" : "Pin"} side="top">
            {trigger}
          </Tip>
        )}
      </Reached>
    ),
    [entry, on, disc, tabIndex],
  );
}
