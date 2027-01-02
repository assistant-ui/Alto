import { Files01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { type FileIndex, type IndexedFolder } from "@alto-os/sdk";
import { AppInfo, AppInfoSkeleton, AppPicture, Fact, Facts, Part, PartSkeleton, Picture, Plate, SandboxSkeleton, type Thing, Things, Tools, When, Words, sentence } from "alto-ui/app-info";
import { Avatar, cx, Icon, Item, ScrollFade, Menu, Skeleton, SkeletonReveal, Switch } from "alto-ui/kit";
import { folderPicture } from "alto-ui/folder";
import { usePanels } from "alto-ui/kit/panels";
import { type ReactNode } from "react";
import { canMove, canShare, daysLeft, formatSize, isDraft, pathTo } from "alto-ui/files";
import { useMinute } from "alto-ui/use-minute";
import { appFiles, authorOf, roleOf, ROLES, sharingOf, sharingUnknown } from "./facets";
import { appAwaited, appsOf, appUnlisted, awaited, backTo, changedAt, opensInTrash, countIn, countOf, dropWord, dropWordOf, entryOf, pinsIn, folderId, hostOf, isCounted, items, keepsLooks, seenAt, movesAppsHome, moveTargets, onHome, takesOffHome, peopleIn, placeName, placeOf, accountOn, saysTools, says, type Entry } from "./files";
import { FilePreview } from "./file-preview";
import { placeIcon, useBrowse } from "./browse-context";
import { Glyph, extensionOf, Name, typeOf, sizeOf, endOf, MainButton, PinToggle } from "./entry-parts";
import { canPin, dropIcon } from "./entry-menu";
import { LiveFile } from "./live-file";

// --- The Info panel: what a thing looks like, then what there is to say about it.

/** The Info tab, about what is selected, else about the place: its picture, its name and who it is by, staying at the top, then the file itself or the app's sandbox and what there is to say, scrolling under them, and at the foot what forks an app and what takes a thing away. */
export function Info() {
  const b = useBrowse();
  // What was selected before a reload is known once its file is listed.
  const waiting = !b.failed && (!b.index || (!!b.selected && !b.picked && b.short === "waiting"));
  return (
    <SkeletonReveal loading={waiting} skeleton={<InfoSkeleton />}>
      <InfoOf />
    </SkeletonReveal>
  );
}

function InfoSkeleton() {
  const b = useBrowse();
  if (b.selected && b.had.sandbox) return <AppInfoSkeleton sandbox preview={b.had.preview} />;
  return (
    <div className="info">
      <div className="info-head">
        <Skeleton width={56} height={56} radius={14} />
        <div>
          <Words width={112} line={22} />
          <Words width={64} />
        </div>
      </div>
      {/* A list such as Library has nothing more to say. */}
      {(b.selected || b.place.at === "folder") && (
        <div className="info-about">
          <div>
            {b.selected && b.had.preview && <SandboxSkeleton narrow preview />}
            <div className="about">
              <PartSkeleton label="Actions" n={2} />
              <PartSkeleton label="Details" n={b.selected ? 6 : 4} />
            </div>
          </div>
        </div>
      )}
      {b.selected && (
        <div className="info-foot">
          <Skeleton width="100%" height={36} radius={18} />
        </div>
      )}
    </div>
  );
}

function InfoOf() {
  const b = useBrowse();
  const { index } = b;
  const entry = b.picked;
  const seen = index && entry?.kind === "file" ? seenAt(index, entry.file) : undefined;
  // With nothing picked it is about the place: a folder looks as it does in its own.
  const shown = entry ?? (b.index && !b.query && b.place.at === "folder" ? entryOf(b.index, folderId(b.place.host, b.place.folder)) : undefined);
  const by = index && shown && authorOf(index, shown);
  const on = index && shown && hostOf(index, shown);
  if (b.several.length) return <SeveralInfo entries={b.several} />;
  if (entry?.kind === "app") return <InfoOfApp entry={entry} />;
  const drop = entry && dropWord(entry);
  return (
    <div className="info">
      {index && (
        <header className="info-head">
          {shown ? <Glyph entry={shown} size={56} /> : <Plate size={56} icon={b.query ? Search01Icon : placeIcon(b.place)} />}
          <div>
            <h3>{entry ? <Name entry={entry} /> : b.query ? "Search" : placeName(index, b.place)}</h3>
            <p className={cx(on && "info-on")}>{by ? sentence(by) : shown ? (shown.kind === "location" ? sizeOf(index, shown) : typeOf(shown)) : b.short === "waiting" ? <Skeleton width={44} /> : b.short ? "Not all listed" : b.query ? `${b.total} found` : items(b.total)}{on && <> · <span>{on}</span></>}</p>
          </div>
          {shown && canPin(index, shown) && <PinToggle key={shown.id} entry={shown} on={pinsIn(index)!.includes(shown.id)} pin={b.pin} />}
        </header>
      )}
      <ScrollFade className="info-about">
        {entry?.kind === "file" && seen && <FilePreview key={entry.id} entry={entry} address={seen} />}
        <About entry={entry} place={shown?.kind === "app" ? undefined : shown} />
      </ScrollFade>
      {drop && (
        <footer className="info-foot">
          <button type="button" className="solid-btn is-danger" onClick={() => b.remove(entry!)}>
            <Icon name={dropIcon(drop)} />
            {drop}
          </button>
        </footer>
      )}
    </div>
  );
}

type NotApp = Exclude<Entry, { kind: "app" }>;

/** The same of an app: the panel Alto has beside Explore too (alto-ui/app-info). */
function InfoOfApp({ entry }: { entry: Extract<Entry, { kind: "app" }> }) {
  useMinute();
  const b = useBrowse();
  const { closeSheet } = usePanels();
  const index = b.index!;
  const { app } = entry;
  return (
    <AppInfo
      app={app}
      says={(what) => (what === "tools" ? saysTools(index) : says(what, index))}
      files={{ things: thingsOf(index, appFiles(index, app), b.open), coming: appAwaited(index, app.did), unread: appUnlisted(index, app.did) }}
      live={(away) => <LiveFile address={`try:${app.key}`} away={away} />}
      open={() => b.open(entry)}
      pin={canPin(index, entry) ? { on: pinsIn(index)!.includes(entry.id), set: (on) => b.pin(entry, on) } : undefined}
      home={!app.tucked ? { on: onHome(app), set: movesAppsHome(index) ? (on) => (on ? b.addToHome(entry) : b.offHome(entry)) : undefined } : undefined}
      fork={app.forkable && (() => b.forkApp(app))}
      remove={app.drop && (() => b.remove(entry))}
      onApp={(key) => (b.go({ at: "library" }, key), closeSheet())}
      askLimit={(value, done) => b.askLimit(app, value, done)}
      askFeed={(value, done) => b.askFeed(app, value, done)}
      onInstalled={b.load}
    />
  );
}

/** What there is to say of it, and who is in it. With no entry it is about the place: `place`, where that is a thing too. */
function About({ entry, place }: { entry: NotApp | undefined; place: NotApp | undefined }) {
  const b = useBrowse();
  const index = b.index;
  if (!index) return null;
  const within = entry?.kind === "file" ? peopleIn(entry.file) : undefined;
  return (
    <div className="about">
      <Details entry={entry ?? place} picked={!!entry} />
      {within && (
        <Part label="People" count={within.count}>
          <ul aria-label="People">
            {within.people.map((p, i) => (
              <li key={i}>
                <Avatar name={p.name} image={p.image} size={24} />
                <span>
                  {p.name}
                  {p.you && <small> (you)</small>}
                </span>
                <small>{ROLES[p.role]}</small>
              </li>
            ))}
          </ul>
          {within.count > within.people.length && <p>And {within.count - within.people.length} more</p>}
        </Part>
      )}
    </div>
  );
}

/** A fact that is somewhere to go: its picture and its name, a press away. */
function Goes({ icon, onClick, children }: { icon: ReactNode; onClick?: () => void; children: ReactNode }) {
  const { closeSheet } = usePanels();
  const inside = (
    <>
      {icon}
      <span>{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="about-goes" onClick={() => (onClick(), closeSheet())}>
      {inside}
    </button>
  ) : (
    <span className="about-goes">{inside}</span>
  );
}

/** The folder a thing is in, and the others it could be in: choosing one moves it there. */
function FolderPick({ entry, host, folder, unsaved }: { entry: Entry; host: string; folder: string; unsaved?: boolean }) {
  const b = useBrowse();
  const except = entry.kind === "folder" ? entry.folder.id : undefined;
  const path = pathTo(b.index!, host, folder);
  const now = unsaved || (folder && path.at(-1)?.id !== folder) || path.some((d) => d.id === except) ? undefined : folder;
  const label = now === undefined ? "not saved yet" : path.length ? path.map((d) => d.name).join(" › ") : "None";
  return (
    <Menu
      label="Folder"
      align="end"
      trigger={
        <button type="button" className="outline-btn" aria-label={`Folder: ${label}`}>
          {now !== undefined && <TargetIcon folder={path.at(-1)} />}
          <span>{now === undefined ? "Choose" : (path.at(-1)?.name ?? label)}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      }
    >
      <FolderChoices host={host} except={except} now={now} entry={entry} />
    </Menu>
  );
}

function FolderChoices({ host, except, now, entry }: { host: string; except?: string; now?: string; entry: Entry }) {
  const b = useBrowse();
  return moveTargets(b.index!, host, except).map((t) => (
    <Item key={t.value} media={<TargetIcon folder={t.folder} />} checked={t.value === now} onSelect={() => t.value !== now && b.moveTo(entry, t.value)}>
      {t.value ? t.label : "None"}
    </Item>
  ));
}

const TargetIcon = ({ folder }: { folder?: IndexedFolder }) => (folder ? <Picture src={folderPicture(folder, undefined, true)} size={16} /> : null);

/** Things in the Info panel, each a press away from what `onPress` does. */
const thingsOf = (index: FileIndex, entries: Entry[], onPress: (entry: Entry) => void): Thing[] =>
  entries.map((entry) => ({ id: entry.id, name: entry.name, ext: extensionOf(entry), picture: <Glyph entry={entry} size={18} />, end: endOf(index, entry), onPress: () => onPress(entry) }));

/** Info about several things: how many, which, and what takes them all away. */
function SeveralInfo({ entries }: { entries: Entry[] }) {
  useMinute();
  const b = useBrowse();
  const drop = dropWordOf(b.index!, entries);
  return (
    <div className="info">
      <header className="info-head">
        <Plate size={56} icon={Files01Icon} />
        <div>
          <h3>{items(entries.length)} selected</h3>
          <p>{countOf(entries)}</p>
          {backTo(entries) && <p>{backTo(entries)}</p>}
        </div>
      </header>
      <ScrollFade className="info-about">
        <div className="about">
          <Part label="Selected" count={entries.length}>
            <Things things={thingsOf(b.index!, entries, (e) => b.select(e.id))} />
          </Part>
        </div>
      </ScrollFade>
      {drop && (
        <footer className="info-foot">
          <button type="button" className="solid-btn is-danger" onClick={() => b.removeAll(entries)}>
            <Icon name={dropIcon(drop)} />
            {drop}
          </button>
        </footer>
      )}
    </div>
  );
}

/** How many there are on a host, once all of them are here. */
function Count({ host, n }: { host: string; n: number }) {
  const index = useBrowse().index!;
  const place = { at: "folder", host, folder: "" } as const;
  return awaited(index, place, "").length ? <Skeleton width={14} /> : <>{isCounted(index, host) ? n : "Not all listed"}</>;
}

/** All there is to say of a thing, laid out as settings are, with what can be changed changed right there. What isn't known of it is left out. */
function Details({ entry, picked }: { entry: NotApp | undefined; picked: boolean }) {
  const b = useBrowse();
  const index = b.index!;
  if (!entry) return null;
  const home = (thing: object) =>
    appsOf(index) && (
      <Fact name="On Home">
        {takesOffHome(index) ? <Switch label="On Home" on={onHome(thing)} onChange={(on) => (on ? b.addToHome(entry) : b.offHome(entry))} /> : onHome(thing) ? "Yes" : "No"}
      </Fact>
    );
  /** What its double press does. With nothing picked it is the place that is open already. */
  const main = picked && (
    <Fact name={entry.kind === "trashed" ? "Take out of Trash" : entry.kind === "file" ? `Open in ${entry.file.app.name}` : `Open ${entry.kind}`} note={backTo([entry])}>
      <MainButton entry={entry} className="outline-btn" />
    </Fact>
  );
  const type = <Fact name="Type">{typeOf(entry)}</Fact>;
  const app = (of: { did: string; name: string; icon?: string }, note?: string) => {
    const here = appsOf(index)?.find((a) => a.did === of.did);
    return (
      <Fact name="App" note={note}>
        <Goes icon={<AppPicture app={of} size={16} />} onClick={here && (() => b.go({ at: "library" }, here.key))}>
          {of.name}
        </Goes>
      </Fact>
    );
  };
  if (entry.kind === "trashed") {
    const f = entry.file;
    return (
      <>
        {picked && (
          <Facts label="Actions">
            {main}
            {opensInTrash(entry) && (
              <Fact name="Read it in Agents">
                <button type="button" className="outline-btn" onClick={() => b.open(entry)}>
                  Open
                </button>
              </Fact>
            )}
          </Facts>
        )}
        <Facts label="Details">
          {type}
          {!opensInTrash(entry) && app(f.app)}
          <When name="Deleted" at={f.deleted} />
          <Fact name="Gone for good">In {daysLeft(f.purgeAt)}</Fact>
        </Facts>
      </>
    );
  }
  if (entry.kind === "location") {
    const { host } = entry.folder;
    const you = accountOn(index, host);
    return (
      <>
        {main && <Facts label="Actions">{main}</Facts>}
        <Facts label="Details">
          {type}
          {you && (
            <Fact name="Account">
              <Goes icon={<Avatar name={you.name} image={you.image} size={16} />}>{you.name}</Goes>
            </Fact>
          )}
          <Fact name="Files"><Count host={host} n={index.files.filter((f) => f.host === host).length} /></Fact>
          {index.hosts.some((h) => h.id === host && h.folders) && <Fact name="Folders"><Count host={host} n={index.folders.filter((d) => d.host === host).length} /></Fact>}
        </Facts>
      </>
    );
  }
  if (entry.kind === "folder") {
    const d = entry.folder;
    return (
      <>
        <Facts label="Actions">
          {main}
          <Fact name={keepsLooks(index, d.host) ? "Name, color and icon" : "Name"}>
            <button type="button" className="outline-btn" onClick={() => b.rename(entry)}>
              Edit
            </button>
          </Fact>
          {home(d)}
        </Facts>
        <Facts label="Details">
          {type}
          <Fact name="Items"><Count host={d.host} n={countIn(index, d)} /></Fact>
          <Fact name="Folder">
            <FolderPick entry={entry} host={d.host} folder={d.parent} />
          </Fact>
        </Facts>
        <Facts label="Access">
          <Fact name="Role">{ROLES.owner}</Fact>
        </Facts>
      </>
    );
  }
  if (entry.kind === "draft")
    return (
      <>
        {main && <Facts label="Actions">{main}</Facts>}
        <Facts label="Details">
          {type}
          <Fact name="In your apps">{entry.draft.added ? "Yes" : "No"}</Fact>
          <When name="Edited" at={entry.draft.edited} />
        </Facts>
      </>
    );
  const f = entry.file;
  const changed = changedAt(f);
  const role = roleOf(f);
  const at = placeOf(index, f);
  const serves = appsOf(index)?.find((a) => a.did === f.app.did);
  const shared = sharingOf(f, true).map((c, i) => (i ? c.label.toLowerCase() : c.label));
  return (
    <>
      <Facts label="Actions">
        {main}
        {home(f)}
      </Facts>
      <Facts label="Details">
        {type}
        {app(f.app, f.install && "Not on this device yet. Opening the file gets it.")}
        {canMove(index, f) ? (
          <Fact name="Folder" note={isDraft(f) && "A draft. Choosing one saves it."}>
            <FolderPick entry={entry} host={f.host} folder={at.folder} unsaved={isDraft(f)} />
          </Fact>
        ) : (
          at.folder && (
            <Fact name="Folder">
              <Goes icon={<TargetIcon folder={index.folders.find((d) => d.host === f.host && d.id === at.folder)} />} onClick={() => b.go(at, entry.id)}>
                {placeName(index, at)}
              </Goes>
            </Fact>
          )
        )}
        {f.size !== undefined && <Fact name="Size">{formatSize(f.size)}</Fact>}
        {f.workspace !== undefined && <Fact name="Holds">{f.workspace} {f.workspace === 1 ? "file" : "files"}</Fact>}
        {changed !== undefined && <When name="Changed" at={changed} />}
        {f.at !== undefined && <When name="Opened" at={f.at} />}
      </Facts>
      <Facts label="Access">
        {role && <Fact name="Role">{ROLES[role]}</Fact>}
        <Fact name="Sharing" note={shared.join(", ") || (f.openWeb ? "Not shared with people or by link" : sharingUnknown(index, f))}>
          {canShare(index, f) && (
            <button type="button" className="outline-btn" onClick={() => b.share(f)}>
              Share
            </button>
          )}
        </Fact>
        {f.openWeb && (
          <Fact name="Open to the web" note="Anyone can reach it">
            {role === "owner" && (
              <button type="button" className="outline-btn" onClick={() => b.closeWeb(f)}>
                Close
              </button>
            )}
          </Fact>
        )}
        {f.url && (
          <Fact name="File address" note={f.url}>
            <button type="button" className="outline-btn" onClick={() => b.copyLink(f)}>
              Copy
            </button>
          </Fact>
        )}
      </Facts>
      {serves && <Tools key={serves.key} app={serves} can={saysTools(index)} />}
    </>
  );
}
