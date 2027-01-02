import { ago } from "alto-ui/ago";
import { Icon, ScrollFade, Skeleton, SkeletonReveal } from "alto-ui/kit";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { radioKeys } from "alto-ui/keys";
import { daysLeft, isDraft, pathTo } from "alto-ui/files";
import { useMinute } from "alto-ui/use-minute";
import { byShape, byTab, tabsIn, tabsOf, type Shape } from "./facets";
import { hasTrash, pinsIn, hostLabel, placeName, type Entry, picturedAt } from "./files";
import { placeIcon, useBrowse, type Browse } from "./browse-context";
import { Glyph, Name, SharedMark, openedOf, factsOf, APART, MoreButton, PinToggle } from "./entry-parts";
import { optionOf, useGiven, type Given } from "./use-option";
import { Tile } from "./tiles";
import { ListItem } from "./list";
import { LiveFile } from "./live-file";

/** The last tab, which is a place of its own. */
const TRASH = "trash";

/** The Default view's tabs: everything, or one kind of thing, then Trash, which has them in any view as the way back. None where all there is is of one kind. */
export function KindTabs() {
  const b = useBrowse();
  const row = useRef<HTMLDivElement>(null);
  const inTrash = b.place.at === "trash";
  // The last ones are past a phone's edge.
  useEffect(() => void row.current?.querySelector("[aria-checked=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [inTrash, !b.index]);
  if ((b.view !== "cards" && !inTrash) || (!b.index && (b.failed || b.place.at === "folder"))) return null;
  const chosen = b.filter.kind ?? [];
  const here = inTrash && b.index ? tabsIn(b.index) : tabsOf([...(b.choices.find((c) => c.by === "kind")?.choices.map((c) => c.value) ?? []), ...chosen]);
  const last = b.index && b.place.at !== "folder" && hasTrash(b.index) ? [{ value: TRASH, label: "Trash" }] : [];
  if (b.index && here.length < 2 && !chosen.length && !last.length) return null;
  const tabs = [{ value: "", label: "All" }, ...here, ...last];
  const at = inTrash ? TRASH : chosen.length === 1 ? chosen[0] : "";
  const show = (value: string) => (value === TRASH ? b.go({ at: "trash" }) : b.showKind(value));
  return (
    <ScrollFade x className="kind-tabs">
      {b.index ? (
        <div ref={row} className="kind-row" role="radiogroup" aria-label="Show" onKeyDown={(e) => radioKeys(e, (i) => show(tabs[i]!.value))}>
          {tabs.map(({ value, label }) => (
            <button key={value} type="button" role="radio" aria-checked={value === at && chosen.length < 2} tabIndex={value === at ? 0 : -1} onClick={() => show(value)}>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <div className="kind-row">
          {[22, 60, 32, 30, 46, 36].map((width, i) => (
            <span key={i}>
              <Skeleton width={width} />
            </span>
          ))}
        </div>
      )}
    </ScrollFade>
  );
}

/** How many cards have the file itself on them at once: Alto shows no more (its own PICTURES). */
const PICTURES = 24;

/** How long a card is near before its file starts: a long way scrolled past in one go starts none. */
const NEAR_MS = 100;

/** The cards that have it, and those that found no room, to look again. `far`: how far each is from what is in sight (px), 0 in sight. */
type Drawn = { far(): number; take(): void };

const drawn = new Set<Drawn>();

const noRoom = new Set<() => void>();

const roomAgain = () => {
  const all = [...noRoom];
  noRoom.clear();
  for (const again of all) again();
};

/** What Alto says of the picture at `address` (its `alto:picture`, in no SDK type yet). */
type PictureState = "waiting" | "shown" | "none";

function usePictureState(address: string | undefined): PictureState {
  const [state, setState] = useState<PictureState>("waiting");
  useEffect(() => {
    setState("waiting");
    if (!address) return;
    const hear = (e: MessageEvent<{ type?: unknown; address?: unknown; state?: PictureState } | null>) => {
      if (e.source === window.parent && e.data?.type === "alto:picture" && e.data.address === address) setState(e.data.state!);
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, [address]);
  return state;
}

/**
 * The file itself on its card, small. Each is its app running: it starts once its card is a screen away or nearer, so it is
 * there when scrolled to, and stays when the card is scrolled away. Only when a nearer card needs the room does the one
 * farthest off go. `onRoom`: whether there is room for it.
 */
function OnCard({ address, on, setOn, onRoom }: { address: string; on: boolean; setOn(on: boolean): void; onRoom(room: boolean): void }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const pane = box.current!.closest(".pane-scroll")!;
    let near = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const card: Drawn = {
      far() {
        const [at, page] = [box.current!.getBoundingClientRect(), pane.getBoundingClientRect()];
        return Math.max(0, page.top - at.bottom, at.top - page.bottom);
      },
      take() {
        drawn.delete(card);
        setOn(false);
        if (near) noRoom.add(wait);
      },
    };
    const start = () => {
      if (drawn.size >= PICTURES) {
        const [far, other] = [...drawn].map((d) => [d.far(), d] as const).reduce((a, b) => (b[0] > a[0] ? b : a));
        // Out of sight it goes on waiting: it gets room as it comes nearer.
        if (far <= card.far()) return void (noRoom.add(wait), onRoom(card.far() > 0));
        other.take();
      }
      drawn.add(card);
      onRoom(true);
      setOn(true);
    };
    const wait = () => {
      clearTimeout(soon);
      if (near && !drawn.has(card)) soon = setTimeout(start, NEAR_MS);
    };
    const look = new IntersectionObserver(
      (told) => {
        near = told.at(-1)!.isIntersecting;
        noRoom.delete(wait);
        wait();
      },
      { root: pane, rootMargin: "100% 0px" },
    );
    look.observe(box.current!);
    // One without room may be the nearer one now.
    const moved = () => {
      if (noRoom.delete(wait)) wait();
    };
    pane.addEventListener("scroll", moved, { passive: true });
    return () => {
      look.disconnect();
      pane.removeEventListener("scroll", moved);
      clearTimeout(soon);
      noRoom.delete(wait);
      if (drawn.delete(card)) roomAgain();
    };
  }, []);
  return (
    <span ref={box} className="big-live">
      {on && <LiveFile address={address} wait={0} />}
    </span>
  );
}

/** A file's sheet: its page's place pulses until the file is on it, as it is now. Its app's icon stands where there is none to see. */
const Sheet = memo(function Sheet({ entry, address, says }: { entry: Entry } & Pick<OfFile, "address" | "says">) {
  const [on, setOn] = useState(false);
  const [room, setRoom] = useState(true);
  // One taken off its card says no more, and is on its way again.
  const state = usePictureState(on ? address : undefined);
  // An older Alto doesn't say how its pictures are doing: the icon is under them.
  const icon = !address || !says || state === "none" || !room;
  return (
    // Clear once the file is there, which is behind it.
    <span className="big-sheet" data-shown={(!icon && state === "shown") || undefined}>
      <SkeletonReveal loading={!icon && state === "waiting"} skeleton={<Skeleton width="100%" height="100%" radius={0} />}>
        {icon && <Glyph entry={entry} size={40} />}
      </SkeletonReveal>
      {address && <OnCard address={address} on={on} setOn={setOn} onRoom={setRoom} />}
    </span>
  );
});

/** What a file's card says of it that comes from the page. */
interface OfFile {
  address?: string;
  /** Alto says how the picture at `address` is doing. */
  says?: true;
  pinned?: boolean;
  host?: string;
  where?: string;
}
function ofFile({ index, gathered, namesakes }: Browse, entry: Entry): OfFile {
  if (entry.kind !== "file") return {};
  const { file, id } = entry;
  return {
    address: picturedAt(index!, file),
    says: (index as { picturesSay?: true }).picturesSay,
    pinned: pinsIn(index!)?.includes(id),
    host: hostLabel(index!, file.host),
    where: namesakes?.get(id) ?? (gathered && !isDraft(file) ? pathTo(index!, file.host, file.folder ?? "").map((d) => d.name).join(" › ") : ""),
  };
}

/** Where a file is, in a picture and its folders, that it is shared, and when it was last opened: under its name. What is in Trash says how long for. */
const CardLine = memo(function CardLine({ entry, host, where }: { entry: Entry } & Pick<OfFile, "host" | "where">) {
  useMinute();
  if (entry.kind !== "file") return <span className="big-line">{entry.kind === "trashed" ? `${daysLeft(entry.file.purgeAt)} left` : `Draft · ${openedOf(entry)}`}</span>;
  const { file } = entry;
  const draft = isDraft(file);
  const words = [draft && "Draft", where, file.at !== undefined && ago(file.at)].filter(Boolean).join(" · ");
  return (
    <span className="big-line">
      {!draft && (
        <span role="img" aria-label={host} title={host}>
          <Icon name={placeIcon({ at: "folder", host: file.host, folder: "" })} size={14} />
        </span>
      )}
      <SharedMark entry={entry} brief />
      {words && <span>{words}</span>}
    </span>
  );
});

/** As a start page's: the file fills its card, as it is now, over its name and where it is, with Pin and More on it under the pointer. In Trash, where none runs, it is its app's icon alone, and so is an app being made: Alto draws only its own. */
const Card = memo(function Card({ address, says, pinned, host, ...given }: Given & OfFile) {
  const option = useRef<HTMLDivElement>(null);
  const { entry, lead, where, now } = given;
  return (
    <div ref={option} className="tile big" {...optionOf(given)}>
      <span className="big-ground">
        {"file" in entry ? <Sheet entry={entry} address={address} says={says} /> : <Glyph entry={entry} size={40} />}
        <span className="big-tools">
          {pinned !== undefined && (
            <span {...APART}>
              <PinToggle entry={entry} on={pinned} pin={(...to) => now.current.b.pin(...to)} disc tabIndex={lead ? 0 : -1} />
            </span>
          )}
          <MoreButton {...given} option={option} />
        </span>
      </span>
      <span className="big-name">
        <Name entry={entry} />
      </span>
      <CardLine entry={entry} host={host} where={where} />
    </div>
  );
});

/** Around what the Default view draws other than as cards. */
export const Around = ({ as, children }: { as: Shape; children: ReactNode }) => (as === "cards" ? children : <div className={`cards-${as}`}>{children}</div>);

const SHAPES: { [As in Shape]: (given: Given, b: Browse) => ReactNode } = {
  icons: (given) => <Tile key={given.entry.id} {...given} />,
  list: (given, b) => <ListItem key={given.entry.id} {...given} {...factsOf(b, given.entry)} />,
  cards: (given, b) => <Card key={given.entry.id} {...given} {...ofFile(b, given.entry)} />,
};

/** The Default view: files on large cards, apps in a list, folders as icons, each kind of thing under its name while all of them show. */
export function Cards() {
  const b = useBrowse();
  const tabs = byTab(b.entries);
  // What Search found has no names over it.
  const groups = b.query ? byShape(b.entries).map((part) => ({ ...part, label: "" })) : tabs.length < 2 ? tabs.map((tab) => ({ ...tab, label: "" })) : tabs;
  const given = useGiven(groups.flatMap((g) => g.entries));
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles cards" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        {groups.map(({ label, as, entries }) => (
          <div key={label || as} className="group" role={label ? "group" : undefined} aria-label={label || undefined}>
            {label && <p aria-hidden>{label}</p>}
            <Around as={as}>{entries.map((entry) => SHAPES[as](given(entry), b))}</Around>
          </div>
        ))}
      </div>
    </ScrollFade>
  );
}
