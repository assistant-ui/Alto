// An app's info: all there is to say of an app, and what can be done with it, in a panel. Library's (apps/browse), and the
// one Explore opens beside its page in Alto itself (workers/dashboard/src/apps/catalog/explore-info.tsx), so they are one.
// What is said comes from Alto (says.ts); what is done is the page's own to do (AppInfoProps). Drawn with app-info.css,
// after kit.css. An entry of its own, so an app without it doesn't load the logos and the code's colors.
import { Add01Icon, ArrowUpRight01Icon, Delete02Icon, DollarCircleIcon, GitForkIcon, PackageIcon, PinIcon } from "@hugeicons/core-free-icons";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ago } from "../ago";
import { Icon, IconButton, Item, LikeButton, Menu, ScrollFade, Skeleton, SkeletonReveal, Switch, Tip } from "../kit";
import { logoOf } from "./logos";
import { AppPicture, channelName, connectsBy, CUSTOM, DOES, Fact, Facts, FactsSkeleton, Long, mayIcon, Part, PartSkeleton, sentence, Source, STATES, ThingsSkeleton, Verified, When, Words } from "./parts";
import { Sandbox } from "./sandbox";
import { canSay, connectionsOf, dependenciesOf, didDocument, eventsKnown, isVerified, permissionsOf, readTools, startsOn, toolCount, toolName, toolsKnown, toolWords, updatesOf, type AppConnection, type AppPermission, type AppUpdates, type ListedApp, type Told } from "./says";
import { eventIcon, toolIcon } from "./tool-icons";

export * from "./parts";

/** A thing in a list of them, a press away from open: its picture, its name (`ext`: its app's extension, for show), and what is said at its end. */
export interface Thing {
  id: string;
  name: string;
  ext?: string;
  picture: ReactNode;
  end: string;
  onPress: () => void;
}

export interface AppInfoProps {
  app: ListedApp;
  /** Whether Alto says it here: an older one, or one nobody is signed in to, says less. */
  says: (what: Told | "tools") => boolean;
  /** Its files. `coming`: some are still being read. `unread`: why they aren't all here. */
  files: { things: Thing[]; coming?: boolean; unread?: string };
  /** A copy of it, running, to use. `away`: its code is over it. */
  live: (away: boolean) => ReactNode;
  /** What is there in place of its sandbox, where it has none. */
  cover?: ReactNode;
  /** More rows for Meta. */
  meta?: ReactNode;
  /** What the person can do with it here: what is left out has no button. */
  open?: () => void;
  pin?: { on: boolean; set: (on: boolean) => void };
  /** Whether it is on Home, with no `set` where that can't be changed from here. */
  home?: { on: boolean; set?: (on: boolean) => void };
  add?: () => void;
  /** It is being added now. */
  adding?: boolean;
  fork?: () => void;
  remove?: () => void;
  /** To another app it uses, by its key. */
  onApp: (key: string) => void;
  /** Asks for the dollars a day it may spend on AI, and for a feed of the person's own for its updates. `done` throws why it can't be. */
  askLimit: (value: string, done: (dollars: number) => Promise<void>) => void;
  askFeed: (value: string, done: (url: string) => Promise<void>) => void;
  /** An update was installed: its version is another. */
  onInstalled: () => void;
}

/** Its picture, its name and who it is by, with Open and its pin, staying at the top, then its sandbox and all there is to say of it, scrolling under them, and at the foot what adds it, forks it and takes it away. */
export function AppInfo(props: AppInfoProps) {
  const { app, live, cover, open, pin, add, adding, fork, remove } = props;
  return (
    <div className="info">
      <header className="info-head">
        <AppPicture app={app} size={56} />
        <div>
          <h3>{app.name}</h3>
          {app.by && isVerified(app) ? <Verified by={sentence(app.by.replace(/ ✓$/, ""))} /> : <p>{app.by ? sentence(app.by) : "Application"}</p>}
        </div>
        {open && !app.soon && <IconButton icon={ArrowUpRight01Icon} label="Open" side="top" aria-label={`Open ${app.name}`} onClick={open} />}
        {pin && (
          <Tip key={app.key} label={pin.on ? "Unpin" : "Pin"} side="top">
            <LikeButton icon={PinIcon} liked={pin.on} label={`${pin.on ? "Unpin" : "Pin"} ${app.name}`} onChange={pin.set} />
          </Tip>
        )}
      </header>
      <ScrollFade className="info-about">
        {app.sandbox ? <Sandbox key={app.key} app={app} live={live} /> : cover}
        {app.description && <p className="info-words">{app.description}</p>}
        <div className="about">
          <About {...props} />
        </div>
      </ScrollFade>
      {(add || fork || remove) && (
        <footer className="info-foot">
          {add && (
            <button type="button" className="solid-btn" disabled={adding} onClick={add}>
              <Icon name={Add01Icon} />
              Add to your apps
            </button>
          )}
          {fork && (
            <button type="button" className="muted-btn" onClick={fork}>
              <Icon name={GitForkIcon} />
              Fork
            </button>
          )}
          {remove && (
            <button type="button" className="solid-btn is-danger" onClick={remove}>
              <Icon name={Delete02Icon} />
              Remove
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

/** Laid out as settings are, with what can be changed changed right there. What isn't known of it is left out. */
function About({ app, says, files, meta, home, onApp, askLimit, askFeed, onInstalled }: AppInfoProps) {
  const { did, category, version, servedBy, source, from, added, soon } = app;
  const startPage = startsOn(app);
  const can = (what: Told) => canSay(what, app) && says(what);
  // Where its build can't be read, what only the build says is left out.
  const read = says("tools");
  return (
    <>
      <Facts label="Actions">
        {home && <Fact name="On Home">{home.set ? <Switch label="On Home" on={home.on} onChange={home.set} /> : home.on ? "Yes" : "No"}</Fact>}
        <DidDocument did={did} />
      </Facts>
      <Facts label="Details">
        {(version || soon || read) && <Fact name="Version">{version ?? (soon ? "No build yet" : "Not known")}</Fact>}
        {added === undefined ? <Fact name="Added">No</Fact> : <When name="Added" at={added} />}
        {from && <Fact name="Source"><Source from={from} /></Fact>}
        {/* An older shell says neither. */}
        {source !== undefined && <Fact name="Served by">{servedBy ? <Long>{servedBy}</Long> : "This device"}</Fact>}
        {source !== undefined && <Fact name={source.startsWith("did:") ? "Source DID" : "Got from"}><Long>{source}</Long></Fact>}
        <Fact name="App ID"><Long>{did}</Long></Fact>
      </Facts>
      <Facts label="Meta">
        {category !== undefined && <Fact name="Category">{category ?? "None"}</Fact>}
        {(startPage !== undefined || read) && <Fact name="Start page">{startPage === undefined ? "Not known" : startPage ? "Yes" : "No"}</Fact>}
        {meta}
      </Facts>
      <Part key={`files:${app.key}`} label="Files" count={files.coming ? null : files.unread ? undefined : files.things.length}>
        {files.things.length ? <Things things={files.things} /> : files.coming ? <ThingsSkeleton /> : <p>{files.unread ?? "No files yet"}</p>}
      </Part>
      {can("permissions") && <Permissions key={`permissions:${app.key}`} app={app} askLimit={askLimit} />}
      {can("connections") && <Connections key={`connections:${app.key}`} app={app} onApp={onApp} />}
      {can("dependencies") && <Dependencies key={`dependencies:${app.key}`} app={app} />}
      {!soon && (
        <Tools key={app.key} app={app} can={read}>
          {can("updates") && <Updates key={`updates:${app.key}`} app={app} askFeed={askFeed} onInstalled={onInstalled} />}
        </Tools>
      )}
    </>
  );
}

/** Its shape while it is read. `sandbox`: with one. `preview`: and a copy to try, which has a button of its own. */
export function AppInfoSkeleton({ sandbox, preview }: { sandbox?: boolean; preview?: boolean }) {
  return (
    <div className="info">
      <div className="info-head">
        <Skeleton width={56} height={56} radius={14} />
        <div>
          <Words width={112} line={22} />
          <Words width={64} />
        </div>
        <Skeleton width={28} height={28} radius={14} />
      </div>
      <div className="info-about">
        <div>
          {sandbox && <SandboxSkeleton preview={preview} />}
          <div className="info-words">
            <Words width="90%" line={18} />
          </div>
          <div className="about">
            <PartSkeleton label="Actions" n={1} />
            <PartSkeleton label="Details" n={5} />
            <PartSkeleton label="Meta" n={2} />
          </div>
        </div>
      </div>
      <div className="info-foot">
        <Skeleton width="100%" height={36} radius={18} />
      </div>
    </div>
  );
}
export const SandboxSkeleton = ({ narrow, preview }: { narrow?: boolean; preview?: boolean }) => (
  <div className="sandbox is-waiting">
    <div className="sandbox-bar">
      <Skeleton width={narrow ? 96 : 128} height={32} radius={16} />
      {preview && <Skeleton width={68} height={32} radius={16} />}
    </div>
    <div className="sandbox-box" />
  </div>
);

export function Things({ things }: { things: Thing[] }) {
  return (
    <ul>
      {things.map(({ id, name, ext, picture, end, onPress }) => (
        <li key={id}>
          <button type="button" className="about-file" onClick={onPress}>
            {picture}
            <span>
              {name}
              {ext && <span className="ext">.{ext}</span>}
            </span>
            <small>{end}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The packages an app is built with, each with its logo and version. */
function Dependencies({ app }: { app: ListedApp }) {
  const [read, setRead] = useState<Awaited<ReturnType<typeof dependenciesOf>> | "failed">();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    void dependenciesOf(app).then(
      (now) => !gone && setRead(now),
      () => !gone && setRead("failed"),
    );
    return () => {
      gone = true;
    };
  }, [app.key, app.version, tries]);
  if (read === "failed")
    return (
      <Facts label="Dependencies">
        <Fact name="Couldn't read its dependencies">
          <button type="button" className="outline-btn" onClick={() => (setRead(undefined), setTries(tries + 1))}>
            Try again
          </button>
        </Fact>
      </Facts>
    );
  return (
    <Part label="Dependencies" count={!read ? null : read === "unlisted" ? undefined : read.length}>
      <SkeletonReveal loading={!read} skeleton={<ThingsSkeleton />}>
        {read === "unlisted" ? (
          <p>This version doesn't list them</p>
        ) : !read?.length ? (
          <p>No dependencies</p>
        ) : (
          <ul>
            {read.map(({ name, version }) => {
              const logo = logoOf(name);
              return (
                <li key={name}>
                  {logo ? <img className="about-logo" src={logo} alt="" width={18} height={18} draggable={false} /> : <Icon name={PackageIcon} size={18} />}
                  <span>{name}</span>
                  <small>{version}</small>
                </li>
              );
            })}
          </ul>
        )}
      </SkeletonReveal>
    </Part>
  );
}

/** What an app uses outside itself: other apps, each a press away, then accounts, servers and websites. */
function Connections({ app, onApp }: { app: ListedApp; onApp: (key: string) => void }) {
  const [read, setRead] = useState<AppConnection[] | "failed">();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    const load = () =>
      void connectionsOf(app).then(
        (now) => !gone && setRead(now),
        () => !gone && setRead((had) => (Array.isArray(had) ? had : "failed")),
      );
    load();
    // An account connected in Alto's Settings, over this page, shows here.
    addEventListener("focus", load);
    return () => {
      gone = true;
      removeEventListener("focus", load);
    };
  }, [app.key, app.version, tries]);
  if (read === "failed")
    return (
      <Facts label="Connections">
        <Fact name="Couldn't read its connections">
          <button type="button" className="outline-btn" onClick={() => (setRead(undefined), setTries(tries + 1))}>
            Try again
          </button>
        </Fact>
      </Facts>
    );
  return (
    <Part label="Connections" count={read ? read.length : null}>
      <SkeletonReveal loading={!read} skeleton={<ThingsSkeleton />}>
        {!read?.length ? (
          <p>No connections</p>
        ) : (
          <ul>
            {read.map(({ kind, name, detail, key, icon }) => (
              <li key={`${kind}:${key ?? name}:${detail}`}>
                {kind === "app" ? (
                  <button type="button" className="about-file" onClick={() => onApp(key!)}>
                    <AppPicture app={{ name, icon }} size={18} />
                    <span>{name}</span>
                    <small>{detail}</small>
                  </button>
                ) : (
                  <>
                    <Icon name={connectsBy({ kind, name, detail })} size={18} />
                    <span>{name}</span>
                    <small>{detail}</small>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </SkeletonReveal>
    </Part>
  );
}

/** What agents can do with a file, through its app, and what it tells them of as it happens. `children`: what goes between the two. */
export function Tools({ app, can, children }: { app: ListedApp; /** Alto says them here. */ can: boolean; children?: ReactNode }) {
  const [tools, setTools] = useState(() => toolsKnown(app));
  useEffect(() => {
    if (!can || tools) return;
    let gone = false;
    void readTools(app).then(
      (read) => !gone && setTools(read),
      () => !gone && setTools([]),
    );
    return () => {
      gone = true;
    };
  }, [can, app, tools]);
  if (!can) return children;
  const events = eventsKnown(app);
  const unread = toolCount(app) === null;
  return (
    <>
      <Part label="Tools" count={!tools ? null : unread ? undefined : tools.length}>
        {tools?.length !== 0 && <p>What agents can do in {app.name}</p>}
        <SkeletonReveal loading={!tools} skeleton={<FactsSkeleton n={3} noted icons />}>
          {tools && tools.length > 0 ? (
            <dl>
              {tools.map((t) => (
                <Fact key={t.name} name={toolName(t)} icon={toolIcon(t)} note={toolWords(t)}>
                  {t.does && DOES[t.does]}
                </Fact>
              ))}
            </dl>
          ) : (
            <p>{unread ? "Couldn't be read" : "No tools"}</p>
          )}
        </SkeletonReveal>
      </Part>
      {children}
      <Part label="Events" count={!tools ? null : unread ? undefined : events.length}>
        {events.length > 0 && <p>What {app.name} tells agents of</p>}
        <SkeletonReveal loading={!tools} skeleton={<FactsSkeleton n={1} noted icons />}>
          {events.length > 0 ? (
            <dl>
              {events.map((e) => (
                <Fact key={e.name} name={toolName(e)} icon={eventIcon(e)} note={toolWords(e)} />
              ))}
            </dl>
          ) : (
            <p>{unread ? "Couldn't be read" : "No events"}</p>
          )}
        </SkeletonReveal>
      </Part>
    </>
  );
}

const custom = ({ limit, choices }: NonNullable<AppPermission["spend"]>) => choices.every((c) => c.limit !== limit);
/** What an app may use, and what the person answered. One is taken back here; allowing it is for Alto's own prompt, the next time the app asks. */
function Permissions({ app, askLimit }: { app: ListedApp; askLimit: AppInfoProps["askLimit"] }) {
  const [read, setRead] = useState<AppPermission[]>();
  const [failed, setFailed] = useState<"read" | "change">();
  const here = useRef(true);
  const ask = async (op: Parameters<typeof permissionsOf>[1]) => {
    try {
      const now = await permissionsOf(app, op);
      if (here.current) (setRead(now), setFailed(undefined));
    } catch {
      if (here.current) setFailed(op === "read" ? "read" : "change");
    }
  };
  useEffect(() => {
    here.current = true;
    const again = () => void ask("read");
    again();
    // Alto's Settings, over this page, may have changed them.
    addEventListener("focus", again);
    return () => {
      here.current = false;
      removeEventListener("focus", again);
    };
  }, [app.key, app.version]);
  if (failed === "read" && !read)
    return (
      <Facts label="Permissions">
        <Fact name="Couldn't read its permissions">
          <button type="button" className="outline-btn" onClick={() => void ask("read")}>
            Try again
          </button>
        </Fact>
      </Facts>
    );
  return (
    <Part label="Permissions" count={read ? read.length : null}>
      <SkeletonReveal loading={!read} skeleton={<FactsSkeleton n={2} noted icons />}>
        {failed === "change" && <p role="alert">That wasn't saved. Try again.</p>}
        {!read?.length ? (
          <p>No permissions</p>
        ) : (
          <dl>
            {read.map(({ cap, name, detail, state, spend }) => (
              <Fragment key={name}>
              <Fact name={name} icon={mayIcon({ cap })} note={detail.split(/(?<=\.)\s/)[0]!.replace(/\.$/, "")}>
                {/* One that isn't here has nothing to take back yet. */}
                {state !== "unread" && !app.away ? (
                  <Menu
                    label={name}
                    align="end"
                    trigger={
                      <button type="button" className="outline-btn" aria-label={`${name}: ${STATES[state]}`}>
                        <span>{STATES[state]}</span>
                        <Icon name="chevron-down" size={14} />
                      </button>
                    }
                  >
                    {state === "granted" && <Item checked>{STATES.granted}</Item>}
                    <Item checked={state === "asks"} onSelect={() => state !== "asks" && void ask(`ask=${cap}`)}>
                      {STATES.asks}
                    </Item>
                    <Item checked={state === "denied"} onSelect={() => state !== "denied" && void ask(`off=${cap}`)}>
                      {STATES.denied}
                    </Item>
                  </Menu>
                ) : (
                  STATES[state]
                )}
              </Fact>
              {spend && (
                <Fact name={`${name} spend limit`} icon={DollarCircleIcon} note={spend.spent && `${spend.spent} spent today`}>
                  <Menu
                    label={`${name} spend limit`}
                    align="end"
                    trigger={
                      <button type="button" className="outline-btn" aria-label={`${name} spend limit: ${spend.label}`}>
                        <span>{spend.label}</span>
                        <Icon name="chevron-down" size={14} />
                      </button>
                    }
                  >
                    {spend.choices.map(({ limit, label }) => (
                      <Item key={label} checked={limit === spend.limit} onSelect={() => limit !== spend.limit && void ask(`limit=${limit ?? "none"}`)}>
                        {label}
                      </Item>
                    ))}
                    <Item checked={custom(spend)} onSelect={() => askLimit(custom(spend) ? String(spend.limit) : "", async (dollars) => setRead(await permissionsOf(app, `limit=${dollars}`)))}>
                      Custom
                    </Item>
                  </Menu>
                </Fact>
              )}
              </Fragment>
            ))}
          </dl>
        )}
      </SkeletonReveal>
    </Part>
  );
}

const MODES = { auto: "Automatic", ask: "Ask first", off: "Off" };
/** How an app gets its updates, and how the last check went. */
function Updates({ app, askFeed, onInstalled }: { app: ListedApp; askFeed: AppInfoProps["askFeed"]; onInstalled: () => void }) {
  const [read, setRead] = useState<AppUpdates | "failed">();
  const [doing, setDoing] = useState<"check" | "install">();
  const here = useRef(true);
  const ask = async (op: Parameters<typeof updatesOf>[1]) => {
    if (op === "check" || op === "install") setDoing(op);
    try {
      const now = await updatesOf(app, op);
      if (here.current) setRead(now);
      // Its version is in the listing.
      if (op === "install") onInstalled();
    } catch {
      if (here.current) setRead("failed");
    } finally {
      if (here.current) setDoing(undefined);
    }
  };
  useEffect(() => {
    here.current = true;
    void ask("read");
    return () => void (here.current = false);
  }, [app.key, app.version]);
  if (read === "failed")
    return (
      <Facts label="Updates">
        <Fact name="Couldn't read its updates">
          <button type="button" className="outline-btn" onClick={() => void ask("read")}>
            Try again
          </button>
        </Fact>
      </Facts>
    );
  return (
    <Part label="Updates">
      <SkeletonReveal loading={!read} skeleton={<FactsSkeleton n={3} noted />}>
        {/* One made here follows no feed, and one opened by URL its address. */}
        {read?.address ? (
          <dl>
            <Fact name="Follows its address" note="It is the build served there">
              <Long href={read.address}>{read.address}</Long>
            </Fact>
          </dl>
        ) : !read?.mode ? (
          <p>No updates</p>
        ) : (
          <dl>
            <Fact name={doing === "check" ? "Checking" : read.error ? "Check failed" : read.status ? "Checked" : read.lastCheck ? "Up to date" : "Not checked yet"} note={read.lastCheck && `Last checked ${ago(read.lastCheck)}`}>
              <button type="button" className="outline-btn" aria-busy={doing === "check"} aria-disabled={!!doing} onClick={() => doing || void ask("check")}>
                Check now
              </button>
            </Fact>
            {read.error && <Fact name="What went wrong" note={read.error} />}
            {((read.status && read.status !== read.error) || read.available) && (
              <Fact name="Update" note={read.status}>
                {read.available && (
                  <button type="button" className="outline-btn" aria-busy={doing === "install"} aria-disabled={!!doing} onClick={() => doing || void ask("install")}>
                    {doing === "install" ? "Updating" : "Update"}
                  </button>
                )}
              </Fact>
            )}
            <Fact name="Install updates">
              <Menu
                label="Install updates"
                align="end"
                trigger={
                  <button type="button" className="outline-btn" aria-label={`Install updates: ${MODES[read.mode]}`}>
                    <span>{MODES[read.mode]}</span>
                    <Icon name="chevron-down" size={14} />
                  </button>
                }
              >
                {(Object.keys(MODES) as (keyof typeof MODES)[]).map((mode) => (
                  <Item key={mode} checked={mode === read.mode} onSelect={() => mode !== read.mode && void ask(mode)}>
                    {MODES[mode]}
                  </Item>
                ))}
              </Menu>
            </Fact>
            {read.channel && (
              <Fact name="Channel">
                <Menu
                  label="Channel"
                  align="end"
                  trigger={
                    <button type="button" className="outline-btn" aria-label={`Channel: ${channelName(read.channel)}`}>
                      <span>{channelName(read.channel)}</span>
                      <Icon name="chevron-down" size={14} />
                    </button>
                  }
                >
                  {read.channels?.map((name) => (
                    <Item key={name} checked={name === read.channel} onSelect={() => name !== read.channel && void ask(`channel=${encodeURIComponent(name)}`)}>
                      {channelName(name)}
                    </Item>
                  ))}
                  <Item checked={read.channel === CUSTOM} onSelect={() => askFeed(read.channel === CUSTOM ? (read.feed ?? "") : "", async (url) => setRead(await updatesOf(app, `feed=${encodeURIComponent(url)}`)))}>
                    {channelName(CUSTOM)}
                  </Item>
                </Menu>
              </Fact>
            )}
            {read.feed && (
              <Fact name="Feed">
                <Long href={read.feed}>{read.feed}</Long>
              </Fact>
            )}
            {read.updated && <When name="Last updated" note={read.updated.from ? `${read.updated.from} to ${read.updated.to}` : `To ${read.updated.to}`} at={read.updated.at} />}
          </dl>
        )}
      </SkeletonReveal>
    </Part>
  );
}

/** The document an app's publisher keeps at its DID. A plain link. */
function DidDocument({ did }: { did: string }) {
  const url = didDocument(did);
  return (
    url && (
      <Fact name="DID document">
        <a className="outline-btn" href={url} target="_blank" rel="noopener noreferrer">
          {did.startsWith("did:web:") ? "did.json" : "Document"}
          <Icon name={ArrowUpRight01Icon} size={14} />
        </a>
      </Fact>
    )
  );
}
