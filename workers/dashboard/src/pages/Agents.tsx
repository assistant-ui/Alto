// Agents (/agents, /agents/<id>): the person's agent sessions (workers/cloud/agent-session.ts). A session is one
// MCP server they connect their own agent to (Claude Code, Codex, harness-launcher…); the files they open in it are the
// agent's tools and events. Or a session whose agent runs on one of their hosts (workers/cloud/agentbase.ts):
// the hosts strip shows each, and its page shows the agent's log live (AgentTranscript), with a composer for the
// person's messages and the channel the agent hears (the session's events, or some open files'). A host is a Mac running
// Alto (harness-sdk's apps/alto-desktop) or Agentbase (apps/agentbase-desktop). GetMacApp offers Alto once it is out.
import { ALTO_INSTALL } from "../../../../packages/cli/src/connect.ts";
import { Suspense, lazy, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { BesideTicks, nameOf, namedFilesOn, rememberBeside, useBeside, type Beside } from "../components/BesideFiles";
import { SignInAgain } from "../components/SignInAgain";
import { Button, IconButton, ghostButton } from "../components/Button";
import { Icon } from "../components/Icon";
import { Menu, MenuItem, MenuWords } from "../components/Menu";
import { Tabs } from "../components/Tabs";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { dropCloudTreeCache, isUnread, ownCloudTree, UNREAD_WORDS, useAccount, WHOLE } from "../lib/cloud";
import { COMING_SOON, useMacApp } from "../lib/mac-app";
import { THIS_MAC_PATH, altoDesktop } from "../lib/alto-desktop";
import { SIGN_IN_ENDED, purgeAt } from "../lib/live-workers/model";
import { signIn } from "../lib/sign-in";
import { type HostFile } from "../lib/live-workers/hosts";
import type { HostLogin } from "../lib/live-workers/host-client";
import { hostLogins, signInAgain } from "../lib/live-workers/saved-hosts";
import { HOSTS_CLOSED, MAX_FILES, PROVIDER_NAMES, appOn, appsOn, cantStart, sessionIdIn } from "../../../cloud/agent-sessions";
import { type SessionConnection, addWithKey, addWithSignIn, hostConnections, loadCloudConnections, probeConnection } from "../lib/connections-account";
import {
  SESSION_APP,
  aliasFrom,
  closeInSession,
  openConnection,
  renameSession,
  sessionLog,
  mergeCalls,
  LOG_PAGE,
  setAgentsOpen,
  setSwitches,
  listHosts,
  readHosts,
  newFolderIn,
  removeHost,
  startOnHost,
  sendMessage,
  setChannel,
  endedWhy,
  channelOf,
  type AgentbaseHostView,
  type HostSessionView,
  type SessionCall,
  type SessionFile,
  disconnectAgent,
  endSession,
  purgeSession,
  restoreSession,
  getSession,
  listSessions,
  openInSession,
  setSessionLogin,
  type AgentSessionView,
  type SessionLogin,
  type Switches,
  type Where,
} from "../lib/agent-sessions";
import { pin } from "../lib/file-agents";
import { iconTile, monogramTile, switchToggle, agentsError, agentsEmpty, homeLook, agentsHint } from "../components/looks";

const agentsOpenLook = "agents-open flex flex-wrap gap-2 items-center mt-3 [&_:is(input,_select)]:min-w-0 [&_:is(input,_select)]:[flex:1_1_160px] [&_:is(input,_select)]:py-1.5 [&_:is(input,_select)]:px-2.5 [&_:is(input,_select)]:border [&_:is(input,_select)]:border-input-line [&_:is(input,_select)]:rounded-sm [&_:is(input,_select)]:bg-transparent [&_:is(input,_select)]:text-inherit [&_:is(input,_select)]:[font-family:inherit] [&_:is(input,_select)]:text-[length:inherit] [&_:is(input,_select)]:[font-weight:inherit] [&_:is(input,_select)]:[font-style:inherit] [&_:is(input,_select)]:leading-[inherit]";

const agentsCopy = "agents-copy flex items-center gap-2 min-w-0 my-1 mx-0 [&_button.ghost]:flex-none [&_button.ghost]:gap-1 [&_button.ghost]:text-ui max-md:flex-wrap max-md:gap-[2px_8px]";

const agentsItemMeta = "agents-item-meta [flex:1_1_0] min-w-0 text-muted-foreground text-ui overflow-hidden text-ellipsis whitespace-nowrap max-md:order-5 max-md:basis-full max-md:pl-4 max-md:whitespace-normal max-md:[.agents-item-main:has(.agents-item-icon)_&]:pl-15";

const agentsItemName = "agents-item-name flex-initial min-w-0 text-body font-book overflow-hidden text-ellipsis whitespace-nowrap [.agents-log_&]:text-caption";

const agentsItemMain = "agents-item-main flex items-center gap-2 min-h-10 min-w-0 max-md:flex-wrap max-md:gap-y-0 max-md:py-1.5 max-md:px-0";

const agentsItem = "agents-item [.agents-item+&]:border-t [.agents-item+&]:border-t-line";

const agentsRows = "agents-rows list-none my-2 mx-0 p-0";

const agentsBlock = "agents-block pt-4 px-0 pb-2 border-t border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-2 [&_h2]:text-[length:15px] [&_h2]:font-book";

const agentsNew = "agents-new flex flex-wrap gap-2 items-center mt-3 [&_input]:min-w-0 [&_input]:[flex:1_1_160px] [&_input]:py-1.5 [&_input]:px-2.5 [&_input]:border [&_input]:border-input-line [&_input]:rounded-sm [&_input]:bg-transparent [&_input]:text-inherit [&_input]:[font-family:inherit] [&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit]";

const agentsStart = "agents-start flex flex-col gap-0 mt-2 mx-0 mb-4 [&_textarea]:py-2 [&_textarea]:px-2.5 [&_textarea]:border [&_textarea]:border-input-line [&_textarea]:rounded-sm [&_textarea]:bg-transparent [&_textarea]:text-inherit [&_textarea]:[font-family:inherit] [&_textarea]:text-[length:inherit] [&_textarea]:[font-weight:inherit] [&_textarea]:[font-style:inherit] [&_textarea]:leading-[inherit] [&_textarea]:resize-y [&_select]:py-1.5 [&_select]:px-2.5 [&_select]:border [&_select]:border-input-line [&_select]:rounded-sm [&_select]:bg-transparent [&_select]:text-inherit [&_select]:[font-family:inherit] [&_select]:text-[length:inherit] [&_select]:[font-weight:inherit] [&_select]:[font-style:inherit] [&_select]:leading-[inherit]";

const agentsStatus = "agents-status flex items-center gap-2 mt-0.5 mx-0 mb-0 text-muted-foreground text-ui";

const agentsItemAction = "agents-item-action flex-none can-hover:opacity-0 can-hover:[.agents-item:is(:hover,_:focus-within)_&]:opacity-100 max-md:ml-auto";

const agentsTitle = "agents-title flex items-center gap-2 min-w-0 [&_h1]:flex-1 [&_h1]:min-w-0";

const agentsRowMeta = "agents-row-meta [flex:1_1_200px] min-w-0 text-muted-foreground text-ui overflow-hidden text-ellipsis whitespace-nowrap";

const agentsRowName = "agents-row-name font-book wrap-anywhere";

const agentsDotLook2 = "agents-dot w-2 h-2 flex-none rounded-[50%]";

const agentsDot = "agents-dot w-2 h-2 flex-none rounded-[50%] bg-border";

const agentsRow = "agents-row flex flex-wrap items-center gap-[4px_12px] py-2.5 px-3 border border-border rounded-md text-inherit no-underline hover:bg-accent";

const agentsList = "agents-list list-none mt-0 mx-0 mb-2 p-0 flex flex-col gap-1";

const agentsSection = "agents-section mt-6 mx-0 mb-2 text-ui font-book text-muted-foreground";


const agentsPageEmpty = "agents-page-empty flex-1 flex flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-ui leading-ui text-center [animation:home-empty-in_400ms_cubic-bezier(0.215,0.61,0.355,1)_both] motion-reduce:[animation:none]!";




/** A press inside a line of text, looking like a link. */
const linkButton = "inline p-0 border-0 [background:none] text-inherit [font:inherit] underline underline-offset-2 cursor-pointer hover:text-foreground";

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ROLE: Record<string, string> = { owner: "Can edit", editor: "Can edit", viewer: "Can view" };

const AgentTranscript = lazy(() => import("../components/AgentTranscript"));

/** What the Agents page calls a session's agent state on a host. */
const AGENT_STATE: Record<HostSessionView["state"], string> = { starting: "Starting", working: "Working", idle: "Idle", stopped: "Stopped", ended: "Ended", error: "Couldn't start" };
/** "3:40 PM", with its day when that isn't today. */
const timeOf = (at: number) => new Date(at).toLocaleString(undefined, { hour: "numeric", minute: "2-digit", ...(new Date(at).toDateString() !== new Date().toDateString() ? { month: "short", day: "numeric" } : {}) });
/** A session's agent's state, as its host says it: a start nobody there has said yes to yet says so, and so does one at its usage limit. */
const stateOn = (h: AgentbaseHostView, s: HostSessionView) =>
  s.waits && h.online ? (h.hello?.asks === "terminal" ? `Waiting for your yes: run agentbase starts on ${h.name}` : `Waiting for a yes in ${appOn(h.hello)} on ${h.name}`) : s.waitsUntil && s.waitsUntil > Date.now() && s.state !== "error" ? `Usage limit reached, waits until ${timeOf(s.waitsUntil)}` : AGENT_STATE[s.state];
/** A host session's page: its agent's transcript (with the composer), or what is open in its session. */
const SESSION_TABS = [
  { value: "transcript", label: "Transcript" },
  { value: "files", label: "Open files" },
] as const;

/** A session the cloud couldn't read just now, and one nothing is kept of. */
const UNREAD = "Can't be read right now";
const UNNAMED = "Agent session";

/** How often the hosts and sessions are read again. */
const READ_MS = 10_000;

/** What `read` answers, read again every READ_MS. A read that fails leaves the last answer (undefined before the first) and says why in `error`. */
function useRead<T>(read: () => Promise<T>): { now?: T; error?: string } {
  const [state, setState] = useState<{ now?: T; error?: string }>({});
  useEffect(() => {
    let dead = false;
    const load = () => void read().then((now) => !dead && setState({ now }), (e: Error) => !dead && setState((was) => ({ ...was, error: e.message })));
    load();
    const t = setInterval(load, READ_MS);
    return () => ((dead = true), clearInterval(t));
  }, []);
  return state;
}

/** The person's Agentbase hosts and their live sessions, read together: which sessions run on no host is known only from both. */
const useHostsAndSessions = () =>
  useRead(async () => {
    const [{ hosts, mayAdd }, live] = await Promise.all([readHosts(), listSessions()]);
    return { hosts, mayAdd, ...live };
  });

/** Where each session on a host runs, by the session's id. */
const placements = (hosts: AgentbaseHostView[] | undefined) => new Map((hosts ?? []).flatMap((h) => h.sessions.map((s) => [s.id, { host: h, session: s }] as const)));

export function Agents() {
  const { id, host } = useParams();
  const [query] = useSearchParams();
  const account = useAccount();
  if (account.status === "loading") return <div className={`${homeLook} agents`} />;
  if (account.status !== "signed-in") {
    return (
      <div className={`${homeLook} agents`}>
        <AgentsHead>
          <h1>Agents</h1>
          <p className={agentsHint}>
            Run coding agents on your Mac and follow them here.{" "}
            {isUnread(account) ? UNREAD_WORDS : <>Sign in to start one. <button className={linkButton} onClick={() => signIn()}>Sign in</button>. Alto is private for now: a new account has no access yet.</>}
          </p>
        </AgentsHead>
        <GetMacApp />
      </div>
    );
  }
  if (!id && altoDesktop()?.placeThisMac) return <DesktopAgents host={host} />;
  return <div className={`${homeLook} agents`}>{host ? <HostPage key={host} id={host} /> : id ? <SessionPage key={`${query.get("on") ?? ""} ${id}`} id={id} where={query.get("on") ?? undefined} /> : <HostList />}</div>;
}

function AgentsHead({ children }: { children?: ReactNode }) {
  return (
    // The Agents tab: agent sessions, their files and the agents connected to them.
    <header className="agents-head mb-4 [&_h1]:mt-2 [&_h1]:mx-0 [&_h1]:mb-1 [&_h1]:text-[length:22px] [&_h1]:font-book">
      <nav className="agents-crumbs flex gap-1.5 text-ui text-muted-foreground [&_a]:text-inherit" aria-label="Where you are">
        <Link to="/">Home</Link>
        <span aria-hidden>/</span>
        <Link to="/agents">Agents</Link>
      </nav>
      {children}
    </header>
  );
}

/** Whether this is a Mac, which the app is for: an iPad says it is one too, but has a touch screen. */
const onMac = () => /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;

/** In a copy of Alto Desktop from before its own part was in this tab, this Mac becomes a host in a window of the app's. */
function ThisComputer({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="agents-get flex flex-col items-start gap-3 my-4 mx-0 p-5 rounded-lg bg-subtle text-ui leading-ui [&_h2]:m-0 [&_h2]:text-[length:15px] [&_h2]:font-book [&_p]:m-0" aria-labelledby="this-computer">
      <h2 id="this-computer">Run agents on this Mac</h2>
      <p className="text-muted-foreground">Alto runs Claude Code on your Mac, as you, and asks you there before each agent starts. You follow and message them here.</p>
      <Button onClick={onOpen}>Set up this Mac</Button>
    </section>
  );
}

/**
 * How a Mac becomes a host: download Alto for Mac (lib/mac-app.ts), open it, sign in. Until a build of it is out, that it is
 * coming. Anywhere else than on a Mac, it says to come back on one. `mayAdd`: the person may connect a computer; to anyone
 * else, and signed out, the app is Alto in a window.
 */
function GetMacApp({ mayAdd = false }: { mayAdd?: boolean }) {
  const app = useMacApp();
  const desktop = altoDesktop();
  // A copy with its own part in this tab shows it once the person is signed in.
  if (desktop && !desktop.openThisComputer) return null;
  if (desktop && mayAdd) return <ThisComputer onOpen={() => void desktop.openThisComputer?.()} />;
  if (desktop) return <section className="agents-get my-4 mx-0 p-5 rounded-lg bg-subtle text-ui leading-ui text-muted-foreground">{HOSTS_CLOSED}</section>;
  if (app === undefined) return null;
  if (app === null || !onMac()) {
    return (
      <section className="agents-get my-4 mx-0 p-5 rounded-lg bg-subtle text-ui leading-ui text-muted-foreground" aria-label="Alto for Mac">
        {!app ? `${COMING_SOON}.` : mayAdd ? "Alto for Mac runs coding agents like Claude Code on a Mac, and you start, follow and message them here. To get it, open this page on your Mac." : `Alto for Mac is Alto in a window of its own. To get it, open this page on your Mac. ${HOSTS_CLOSED}`}
      </section>
    );
  }
  return (
    <section className="agents-get flex flex-col gap-3 my-4 mx-0 p-5 rounded-lg bg-subtle text-ui leading-ui [&_h2]:m-0 [&_h2]:text-[length:15px] [&_h2]:font-book [&_p]:m-0" aria-labelledby="get-mac-app">
      <h2 id="get-mac-app">Get Alto for Mac</h2>
      <p className="text-muted-foreground">
        {mayAdd ? "Alto in a window of its own, and coding agents like Claude Code on your Mac: you start, follow and message them here. It asks you there before an agent starts from anywhere else." : "Alto in a window of its own."}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a className="inline-flex items-center gap-1.5 min-h-8 py-1.5 px-4 rounded-full bg-solid text-background font-book no-underline whitespace-nowrap [transition:background-color_150ms_ease-in-out] hover:bg-foreground focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 motion-reduce:[transition:none]!" href={app.zip} download>
          <Icon name="download-01" />
          Download for Mac
        </a>
        <span className="text-muted-foreground">Apple silicon, macOS 13 or later · {Math.round(app.size / 1e6)} MB</span>
      </div>
      <ol className="m-0 pl-5 flex flex-col gap-1 [&_li]:pl-1">
        <li>Unzip it, move Alto to Applications and open it.</li>
        <li>Choose Log in: your browser opens and brings you back signed in.</li>
        {mayAdd && <li>Open Agents and choose Use this Mac. It says what is still missing, such as Claude Code, and installs it.</li>}
      </ol>
      {!mayAdd && <p className="text-muted-foreground">{HOSTS_CLOSED}</p>}
    </section>
  );
}

/**
 * Agents in Alto Desktop: the person's computers as tabs, this Mac first. What is under its tab the app draws itself
 * (ThisMacPlace), so nothing of it is said here too; the others are as everywhere, and sessions on no host have a tab
 * of their own while there are any.
 */
function DesktopAgents({ host }: { host: string | undefined }) {
  const navigate = useNavigate();
  const { now, error } = useRead(async () => {
    const [hosts, live, info] = await Promise.all([listHosts(), listSessions(), altoDesktop()!.info()]);
    return { hosts, live, own: info.host?.id };
  });
  const placed = placements(now?.hosts);
  const loose = now ? now.live.sessions.filter((v) => !placed.has(v.id)) : [];
  const looseUnread = now ? now.live.unread.filter((u) => !placed.has(u)) : [];
  const own = now?.hosts.find((h) => h.id === now.own);
  const others = now?.hosts.filter((h) => h.id !== now.own) ?? [];
  const [onNone, setOnNone] = useState(false);
  const some = loose.length + looseUnread.length > 0;
  const at = host !== undefined && host !== now?.own ? host : onNone && some ? NO_HOST : THIS_MAC;
  // This Mac by its own address, which its sessions link to: the app draws its part at the tab's alone.
  const isOwn = host !== undefined && host === now?.own;
  useEffect(() => {
    if (isOwn) navigate(THIS_MAC_PATH, { replace: true });
  }, [isOwn, navigate]);
  const tab = (name: string, online: boolean) => (
    <span className="inline-flex items-center gap-2">
      <span className={online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-label={online ? "Online" : "Offline"} />
      {name}
    </span>
  );
  return (
    <div className="agents agents-desktop fills flex-1 min-w-0 min-h-0 flex flex-col pt-2">
      <h1 className="mt-2 mx-6 mb-2 text-[length:22px] font-book">Agents</h1>
      <Tabs
        label="Your computers"
        className="px-4 pb-2 border-b border-b-border"
        items={[
          { value: THIS_MAC, label: tab("This Mac", !!own?.online) },
          ...others.map((h) => ({ value: h.id, label: tab(h.name, h.online) })),
          ...(some ? [{ value: NO_HOST, label: "On no computer" }] : []),
        ]}
        value={at}
        onChange={(next) => {
          setOnNone(next === NO_HOST);
          navigate(next === THIS_MAC || next === NO_HOST ? THIS_MAC_PATH : `/agents/hosts/${next}`);
        }}
        panelClass="flex-1 min-h-0 flex flex-col"
      >
        {at === THIS_MAC ? (
          !isOwn && <ThisMacPlace />
        ) : (
          <div className={`${homeLook} flex-1 overflow-y-auto [&_.agents-crumbs]:hidden`}>{at === NO_HOST ? <LooseSessions loose={loose} unread={looseUnread} /> : <HostPage key={at} id={at} />}</div>
        )}
      </Tabs>
      {error && <p className={`${agentsError} mx-6`} role="alert">{error}</p>}
    </div>
  );
}
const THIS_MAC = "this";
const NO_HOST = "none";

/** What lies over a page: menus, dialogs, the chat, notices, tooltips. */
const OVER = ':popover-open, dialog[open], [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [role="status"], [role="alert"], [aria-label="Chat"]';
/** The least room the part keeps beside something, and the gap to it. */
const ROOM = { width: 380, height: 240 };
const GAP = 12;

/** The part's place up to what lies over it, at the side that leaves more; null for nowhere: too little is left, or a dialog has the window. */
function clearOf(el: Element) {
  if (document.querySelector("dialog:modal")) return null;
  const { x, y, width, height } = el.getBoundingClientRect();
  const place = { x, y, width, height };
  for (const over of document.querySelectorAll(OVER)) {
    const box = over.getBoundingClientRect();
    if (over.contains(el) || box.width < 8 || box.height < 8 || !over.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    if (box.right <= x || box.bottom <= y || box.left >= x + place.width || box.top >= y + place.height) continue;
    const beside = box.left - GAP - x;
    const above = box.top - GAP - y;
    if (beside * place.height > above * place.width) place.width = beside;
    else place.height = above;
    if (place.width < ROOM.width || place.height < ROOM.height) return null;
  }
  return width > 0 && height > 0 ? place : null;
}

/** The room for Alto Desktop's own part about this Mac. The app draws over this page there, so it steps aside while something of Alto's is over it. */
function ThisMacPlace() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const desktop = altoDesktop();
    let last = "";
    const say = (place: { x: number; y: number; width: number; height: number } | null) => {
      const next = JSON.stringify(place);
      if (next === last) return;
      last = next;
      void desktop?.placeThisMac?.(place).catch(() => {});
    };
    let frame = 0;
    // The sidebar's drag, the window's size, a menu that opens: each frame, as nothing else says all of them.
    const look = () => {
      frame = requestAnimationFrame(look);
      if (ref.current) say(clearOf(ref.current));
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      say(null);
    };
  }, []);
  return <div ref={ref} className="flex-1 min-h-0" role="region" aria-label="This Mac" />;
}

/**
 * The person's Agentbase hosts: machines of theirs that run coding agents for them. A host's page starts one, and lists
 * its sessions. Under them, the live sessions on no host: put back from Trash, or made for an agent that connects by itself.
 */
function HostList() {
  const { now, error } = useHostsAndSessions();
  const hosts = now?.hosts;
  const placed = placements(hosts);
  const loose = now ? now.sessions.filter((v) => !placed.has(v.id)) : [];
  const looseUnread = now ? now.unread.filter((u) => !placed.has(u)) : [];
  // How to get the Mac app, under the hosts: asked for here, or by the sidebar's Install (NavSidebar.tsx Install).
  const [asked, setAdding] = useState(false);
  const mac = useMacApp();
  const adding = asked || (useLocation().state as { get?: boolean } | null)?.get === true;
  return (
    <>
      <AgentsHead>
        <h1>Agents</h1>
        <p className={agentsHint}>
          Your hosts are machines of yours that run coding agents for you. Open one to start an agent there; follow and message it here, and open files and connections in its session: they are its tools, and their events reach it.
          {hosts && hosts.length > 0 && !adding && (altoDesktop() ? now?.mayAdd : mac) && (
            <>
              {" "}
              <button className={linkButton} onClick={() => setAdding(true)}>
                {altoDesktop() ? "Set up this Mac" : now?.mayAdd ? "Set up a Mac" : "Get Alto for Mac"}
              </button>
            </>
          )}
        </p>
      </AgentsHead>
      {hosts && (hosts.length === 0 || adding) && <GetMacApp mayAdd={now?.mayAdd} />}
      {hosts && hosts.length > 0 && (
        <ul className={agentsList}>
          {hosts.map((h) => {
            const running = h.sessions.filter((s) => s.state !== "ended" && s.state !== "error").length;
            return (
              <li key={h.id}>
                <Link className={agentsRow} to={`/agents/hosts/${h.id}`}>
                  <span className={h.online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-label={h.online ? "Online" : "Offline"} />
                  <span className={agentsRowName}>{h.name}</span>
                  <span className={agentsRowMeta}>
                    {h.online ? "Online" : h.lastSeen ? `Offline since ${when(h.lastSeen)}` : "Offline"}
                    {running ? ` · ${running} running` : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className={agentsError} role="alert">{error}</p>}
      {loose.length + looseUnread.length > 0 && <LooseSessions loose={loose} unread={looseUnread} />}
    </>
  );
}

/** The live sessions on no host: put back from Trash, or made for an agent that connects by itself. */
function LooseSessions({ loose, unread: looseUnread }: { loose: Awaited<ReturnType<typeof listSessions>>["sessions"]; unread: string[] }) {
  return (
    <>
      <h2 className={agentsSection}>Sessions on no host</h2>
      <p className={agentsHint}>You put these back from Trash, or an agent connects to them by itself. End one you no longer need.</p>
      <ul className={agentsList}>
        {loose.map((v) => {
          const connected = v.unread ? 0 : v.agents.filter((a) => a.connected).length;
          return (
            <li key={v.id}>
              <Link className={agentsRow} to={`/agents/${v.id}`}>
                <span className={agentsRowName}>{v.name}</span>
                <span className={agentsRowMeta}>
                  {v.unread ? UNREAD : connected === 0 ? "No agents connected" : `${connected} ${connected === 1 ? "agent" : "agents"} connected`} · started {when(v.at)}
                </span>
              </Link>
            </li>
          );
        })}
        {looseUnread.map((u) => (
          <li key={u}>
            <Link className={agentsRow} to={`/agents/${u}`}>
              <span className={agentsRowName}>{UNNAMED}</span>
              <span className={agentsRowMeta}>{UNREAD}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * One host: a new agent session on it, then its sessions that run. An ended session is in Trash, so none is listed; a
 * session on no host is on the Agents page (HostList).
 */
function HostPage({ id }: { id: string }) {
  const { now, error: unread } = useHostsAndSessions();
  const { hosts, sessions, unread: unreadSessions } = now ?? {};
  const [failed, setError] = useState<string>();
  const error = failed ?? unread;
  const navigate = useNavigate();
  const h = hosts?.find((x) => x.id === id);
  if (!hosts) return <AgentsHead>{error ? <p className={agentsError} role="alert">{error}</p> : null}</AgentsHead>;
  if (!h) return <AgentsHead><p className={agentsPageEmpty}>No such host. It may have been removed.</p></AgentsHead>;
  const agents = h.hello?.providers?.filter((p) => p.kind === "claude" || (p.installed && !cantStart(h, { provider: p.kind }))) ?? [];
  // Its sessions that run, as the cloud lists them, and those it couldn't read.
  const here = h.sessions.flatMap((hs) => {
    const v = sessions?.find((x) => x.id === hs.id);
    const unread = v ? !!v.unread : !!unreadSessions?.includes(hs.id);
    // An ended one still live in Alto couldn't be ended there yet: it stays in sight, and its person can end it.
    return v || unread ? [{ hs, v, unread }] : [];
  });
  return (
    <>
      <AgentsHead>
        {/* An agent session's page: calm blocks with hairlines, as Settings has them. */}
        <div className={agentsTitle}>
          <h1>{h.name}</h1>
          <button
            className={`${ghostButton} agents-item-action flex-none can-hover:[.agents-item_&]:opacity-0 can-hover:[.agents-item:is(:hover,_:focus-within)_&]:opacity-100 max-md:ml-auto`}
            onClick={() => {
              if (confirm(`Remove ${h.name} from your hosts? Its daemon stops connecting; agents running there keep running until stopped there.`))
                void removeHost(h.id).then(() => navigate("/agents"), (e: Error) => setError(e.message));
            }}
          >
            Remove
          </button>
        </div>
        <p className={agentsStatus}>
          <span className={h.online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-hidden />
          {h.online ? "Online" : h.lastSeen ? `Offline since ${when(h.lastSeen)}` : "Offline"}
          {agents.map((p) => ` · ${PROVIDER_NAMES[p.kind] ?? p.kind} ${p.installed ? (p.version ?? "") : "not installed"}`).join("")}
        </p>
      </AgentsHead>
      {error && <p className={agentsError} role="alert">{error}</p>}
      {h.online ? <StartOnHost host={h} /> : <p className={agentsEmpty}>Open {appsOn(h)} on {h.name} to start an agent here.</p>}
      <h2 className={agentsSection}>Sessions</h2>
      {sessions && here.length === 0 && <p className={agentsEmpty}>None running.</p>}
      {here.length > 0 && (
        <ul className={agentsList}>
          {here.map(({ hs, v, unread }) => (
            <li key={hs.id}>
              <Link className={agentsRow} to={`/agents/${hs.id}`}>
                <span className={agentsRowName}>{v?.name ?? UNNAMED}</span>
                <span className={agentsRowMeta}>
                  {`${PROVIDER_NAMES[hs.provider] ?? hs.provider}: ${stateOn(h, hs)}`} · started {when(v?.at ?? hs.at)}
                  {unread ? ` · ${UNREAD}` : ""}
                  {hs.error ? ` · ${hs.error}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className={agentsHint}>
        A session that ended is in <Link to="/trash">Trash</Link> for 30 days.
      </p>
    </>
  );
}

/** Starts an agent on the host (Claude Code, or another it runs, picked here), in a folder of its own there unless one is named, with a first message. */
function StartOnHost({ host }: { host: AgentbaseHostView }) {
  const [prompt, setPrompt] = useState("");
  const [folder, setFolder] = useState("");
  const [picked, setPicked] = useState("claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const navigate = useNavigate();
  const runs = Object.keys(PROVIDER_NAMES).filter((kind) => !cantStart(host, { provider: kind }));
  const provider = runs.includes(picked) ? picked : (runs[0] ?? "claude");
  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await startOnHost({ host: host.id, provider, prompt, ...(folder.trim() ? { folder: folder.trim() } : {}) });
      navigate(`/agents/${s.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className={agentsStart} onSubmit={start}>
      <textarea aria-label="First message" placeholder="What should the agent do?" value={prompt} required rows={3} onChange={(e) => setPrompt(e.target.value)} />
      <div className={agentsNew}>
        <input aria-label="Folder" placeholder={newFolderIn(host)} value={folder} onChange={(e) => setFolder(e.target.value)} />
        {runs.length > 1 && (
          <select aria-label="Agent" className="flex-none w-auto pr-8!" value={provider} onChange={(e) => setPicked(e.target.value)}>
            {runs.map((kind) => (
              <option key={kind} value={kind}>
                {PROVIDER_NAMES[kind]}
              </option>
            ))}
          </select>
        )}
        <Button icon="add-01" type="submit" disabled={busy || !prompt.trim()}>
          Start {PROVIDER_NAMES[provider]}
        </Button>
      </div>
      {error && <p className={`${agentsError} whitespace-pre-line`} role="alert">{error}</p>}
    </form>
  );
}

function SessionPage({ id, where }: { id: string; where: Where }) {
  const [s, setS] = useState<AgentSessionView>();
  /** The session as a change answered it, which doesn't say whether it has its agent's log (`trace`): that stays so. */
  const show = (v: AgentSessionView) => setS((was) => ({ ...(was?.trace ? { trace: true as const } : {}), ...v }));
  const [error, setError] = useState<string>();
  const [opening, setOpening] = useState<"file" | "connection" | false>(false);
  /** The log's rows shown, newest first: the first page, the calls since (each refresh) and older pages (Show older). */
  const [log, setLog] = useState<SessionCall[]>();
  const [logOpen, setLogOpen] = useState(false);
  const [tab, setTab] = useState<"transcript" | "files">("transcript");
  const [olderEnd, setOlderEnd] = useState(false);
  /** The newest call shown, for the refresh's `after` (the interval's closure would see a stale log). */
  const newest = useRef<number | undefined>(undefined);
  /** Its host, when that no longer takes this Alto's sign-in: nothing here is read until the person signs in again. */
  const [hostOut, setHostOut] = useState<string>();
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const apps = useAppsByDid();
  /** Why opening a file or connection failed: shown under the list, next to what it is about. */
  const [fileError, setFileError] = useState<string>();
  const openWith = (f: () => Promise<AgentSessionView>) => {
    setOpening(false);
    setFileError(undefined);
    void f().then(show, (e: Error) => setFileError(e.message));
  };
  /** The files ticked beside `lw`, one after the other: what one's host refuses is said, and the others open. */
  const openBeside = async (v: AgentSessionView, lw: string, beside: Beside[], offered: Beside[]): Promise<AgentSessionView> => {
    const failed: string[] = [];
    for (const { file, role } of beside) {
      const name = nameOf(file);
      await openInSession(where, id, { app: file.app.did, lw: file.id, name, role, with: lw }).then((next) => (v = next), (e: Error) => failed.push(`${name} isn't open: ${e.message}`));
    }
    rememberBeside(user, lw, offered, beside.map((b) => b.file.id).filter((lw) => v.files.some((f) => f.lw === lw)));
    if (failed.length) setFileError(failed.join(" "));
    return v;
  };
  const account = useAccount();
  const user = account.status === "signed-in" ? account.user.id : "";
  const navigate = useNavigate();
  const { now: agentbase } = useRead(listHosts);
  const onHost = where ? undefined : placements(agentbase).get(id);
  useEffect(() => {
    let dead = false;
    // The session (with its log's count) and, while the log is open, its rows refresh together.
    const load = () => {
      void getSession(where, id).then((v) => !dead && (setS(v), setHostOut(undefined)), (e: Error) => !dead && ((e as { code?: string }).code === SIGN_IN_ENDED ? setHostOut(where) : setError(e.message)));
      if (logOpen) {
        const after = newest.current;
        void sessionLog(where, id, after === undefined ? {} : { after }).then((l) => {
          if (dead) return;
          setLog((shown) => {
            const next = mergeCalls(shown ?? [], l);
            newest.current = next[0]?.id ?? newest.current;
            return next;
          });
          if (after === undefined && l.length < LOG_PAGE) setOlderEnd(true);
        }, () => {});
      }
    };
    load();
    const t = setInterval(load, 10_000);
    return () => ((dead = true), clearInterval(t));
  }, [id, where, logOpen]);
  /** The person's connections there, which say whose sign-in ended: read while one is open here, a minute apart. */
  const [conns, setConns] = useState<SessionConnection[]>();
  const [connsRead, setConnsRead] = useState(0);
  const connects = s?.ended === undefined && !!s?.files.some((f) => f.kind);
  useEffect(() => {
    if (!connects) return;
    let dead = false;
    const load = () => void (where ? hostConnections(where) : loadCloudConnections(true).then((c) => c?.custom ?? [])).then((c) => !dead && setConns(c), () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => ((dead = true), clearInterval(t));
  }, [connects, where, connsRead]);
  const act = async (f: () => Promise<AgentSessionView | void>) => {
    setError(undefined);
    try {
      const v = await f();
      if (v) show(v);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const rows = log;
  const showOlder = () => {
    const oldest = log?.at(-1)?.id;
    if (oldest) void sessionLog(where, id, { before: oldest }).then((page) => (setLog((shown) => mergeCalls(shown ?? [], page)), page.length < LOG_PAGE && setOlderEnd(true)), (e: Error) => setError(e.message));
  };
  if (!s) return <AgentsHead>{hostOut ? <SignedOutHost host={hostOut} /> : error ? <p className={agentsError} role="alert">{error}</p> : null}</AgentsHead>;
  const ended = s.ended !== undefined;
  const connected = s.agents.filter((a) => a.connected).length;
  /** Alto Cloud's sessions open files, and a host's that says so opens the host's own. */
  const opensFiles = !where || s.opensFiles === true;
  /** An ended session of Alto's cloud is in Trash. A personal host keeps its own, which don't come back. */
  const inTrash = ended && !where;
  /** Its agent ran on a host, or does: its transcript is here. */
  const traced = !!onHost || (!where && s.trace === true);
  const status = inTrash
    ? `Ended ${when(s.ended!)}${s.why ? `: ${endedWhy(s.why)}` : ""}. In Trash until ${when(purgeAt(s.trashed ?? Date.now()))}, then deleted for good.`
    : ended
      ? `Ended ${when(s.ended!)}. Start a new session to connect again.`
      : `${connected === 0 ? "No agents connected" : `${connected} ${connected === 1 ? "agent" : "agents"} connected`} · started ${when(s.at)}${where ? ` · on ${where}` : ""}`;
  const end = () => {
    const stops = onHost ? `Its agent on ${onHost.host.name} stops.` : "Every agent is disconnected.";
    const then = where ? "This can't be undone." : "The session is in Trash for 30 days, then deleted for good.";
    if (confirm(`End "${s.name}"? ${stops} ${then}`)) void act(async () => (await endSession(where, id), dropCloudTreeCache(), navigate("/agents")));
  };
  const putBack = () => void act(async () => (await restoreSession(id), dropCloudTreeCache(), getSession(where, id)));
  const purge = () => {
    if (confirm(`Delete "${s.name}" forever? Its transcript and its log are deleted for good. This can't be undone.`)) void act(async () => (await purgeSession(id, s.trashed), dropCloudTreeCache(), navigate("/agents")));
  };
  const filesBlock = (
      <section className={agentsBlock} aria-labelledby="files">
        <div className="agents-block-head flex items-center justify-between gap-2 [&.agents-block-head]:[&_h2]:m-0">
          <h2 id="files">{opensFiles ? "Files and connections" : "Connections"}</h2>
          {!ended && (
            <div className="agents-block-actions flex gap-0.5 [&_button.ghost]:gap-1 [&_button.ghost]:text-ui">
              {opensFiles && (
                <button className={ghostButton} onClick={() => setOpening(opening === "file" ? false : "file")}>
                  <Icon name="add-01" size={14} /> File
                </button>
              )}
              <button className={ghostButton} onClick={() => setOpening(opening === "connection" ? false : "connection")}>
                <Icon name="add-01" size={14} /> Connection
              </button>
            </div>
          )}
        </div>
        {!ended && opensFiles && opening === "file" && <OpenFile where={where} logins={s.logins} onCancel={() => setOpening(false)} onOpen={(file, beside, offered) => openWith(() => openInSession(where, id, file).then((v) => openBeside(v, file.lw, beside, offered)))} session={s} />}
        {!ended && opening === "connection" && <OpenConnection where={where} onCancel={() => setOpening(false)} onOpen={(connection, alias) => openWith(() => openConnection(where, id, connection, alias))} />}
        {s.files.length === 0 ? (
          <p className={agentsEmpty}>
            {ended
              ? "None."
              : !opensFiles
                ? `Nothing open yet. A session on ${where} opens connections only: Alto files aren't supported there yet.`
                : s.agentsOpen
                  ? "Nothing open yet. Open a file here, or let an agent open one."
                  : "Nothing open yet. The agent sees only what you open here."}
          </p>
        ) : (
          <ul className={agentsRows}>
            {s.files.map((f) => (
              <OpenRow key={f.alias} session={s.id} f={f} app={apps.get(f.app)} ended={ended} everywhere={f.kind === "connection" ? where : undefined} conns={f.kind ? conns : undefined} onRenewed={() => (setConnsRead((n) => n + 1), void act(() => setSwitches(where, id, f.alias, { refresh: true })))} onClose={() => act(() => closeInSession(where, id, f.alias))} onSwitch={(sw) => act(() => setSwitches(where, id, f.alias, sw))} from={f.with ? s.files.find((x) => x.lw === f.with)?.name : undefined}>
                {f.lists && !ended && <NotOpenBeside where={where} f={f} session={s} onOpen={(beside, offered) => openWith(() => openBeside(s, f.lw, beside, offered))} />}
              </OpenRow>
            ))}
          </ul>
        )}
        {fileError && (
          <p className={agentsError} role="alert">
            {fileError}
          </p>
        )}
        {!ended && !where && (
          <label className="agents-setting flex items-center justify-between gap-3 mt-2 mx-0 mb-0 pt-2.5 px-0 pb-0 border-t border-t-line text-body cursor-pointer">
            <span>
              Agents can open files
              <span className="agents-setting-hint block text-muted-foreground text-ui">Any of yours, read-only unless they ask for more, never beyond your own access.{s.files.some((f) => f.lists) && ` Also those ${s.files.find((f) => f.lists)!.name} lists, without asking you.`}</span>
            </span>
            <input type="checkbox" role="switch" className={switchToggle} checked={s.agentsOpen} onChange={(e) => act(() => setAgentsOpen(where, id, e.target.checked))} />
          </label>
        )}
      </section>
  );
  const logBlock = (
      <section className={agentsBlock} aria-labelledby="log">
        <button id="log" className="agents-disclosure flex items-center gap-1.5 p-0 border-0 [background:none] text-inherit [&.agents-disclosure]:[&_h2]:m-0 [&_svg]:text-muted-foreground" aria-expanded={logOpen} onClick={() => (setLogOpen(!logOpen), setLog(undefined), (newest.current = undefined), setOlderEnd(false))}>
          <Icon name={logOpen ? "arrow-down-01" : "arrow-right-01"} size={14} />
          <h2>Log</h2>
          {s.logCount !== undefined && <span className="agents-count py-0 px-1.5 rounded-full bg-muted text-muted-foreground text-caption">{s.logCount}</span>}
        </button>
        {logOpen && (
          <>
            <p className={agentsEmpty}>Every call an agent made through this session. Only you see it: the arguments can hold private text.</p>
            {rows?.length ? (
              <ul className={`${agentsRows} agents-log`}>
                {rows.map((c) => (
                  <li key={c.id} className={agentsItem}>
                    <div className={agentsItemMain}>
                      <span className={c.ok ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : `${agentsDotLook2} agents-dot-bad bg-destructive`} aria-label={c.ok ? "OK" : "Failed"} />
                      <code className={agentsItemName}>
                        {c.file}.{c.tool}
                      </code>
                      <span className={agentsItemMeta}>
                        {when(c.at)} · {c.by.name} · {c.ms} ms
                      </span>
                    </div>
                    <pre className="agents-log-detail mt-0 mr-0 mb-2 ml-4 py-1 px-2 rounded-sm bg-muted text-caption whitespace-pre-wrap wrap-anywhere">{c.detail}</pre>
                  </li>
                ))}
              </ul>
            ) : (
              log && <p className={agentsEmpty}>No calls yet.</p>
            )}
            {rows && rows.length > 0 && !olderEnd && rows.length < s.logCount && (
              <button className={ghostButton} onClick={showOlder}>
                Show older
              </button>
            )}
          </>
        )}
      </section>
  );
  return (
    <>
      <AgentsHead>
        <div className={agentsTitle}>
          {renaming ? (
            <form
              className="agents-rename [&_input]:w-full [&_input]:mt-2 [&_input]:mx-0 [&_input]:mb-1 [&_input]:py-0.5 [&_input]:px-2 [&_input]:border [&_input]:border-input-line [&_input]:rounded-sm [&_input]:bg-transparent [&_input]:text-inherit [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:text-[length:22px] [&_input]:font-book"
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
                setRenaming(false);
                if (name && name !== s.name) void act(() => renameSession(where, id, name));
              }}
            >
              <input name="name" aria-label="Session name" defaultValue={s.name} maxLength={80} autoFocus onBlur={(e) => e.currentTarget.form?.requestSubmit()} onKeyDown={(e) => e.key === "Escape" && setRenaming(false)} />
            </form>
          ) : (
            <h1>
              {ended ? (
                s.name
              ) : (
                <button className="agents-name inline-flex items-center gap-2 max-w-full p-0 border-0 [background:none] text-inherit [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-start wrap-anywhere cursor-text [&.agents-name]:[&_svg]:flex-none [&_svg]:text-muted-foreground [&_svg]:opacity-0 [&_svg]:[transition:opacity_120ms] [&:is(:hover,_:focus-visible)_svg]:opacity-100" title="Rename" onClick={() => setRenaming(true)}>
                  {s.name}
                  <Icon name="pencil-edit-02" size={14} />
                </button>
              )}
            </h1>
          )}
          {!ended && (
            <>
              <IconButton ref={more} label="More" icon="more-horizontal" size="sm" className="agents-more" aria-expanded={menu} onClick={() => setMenu(!menu)} />
              {menu && (
                <Menu label={s.name} anchor={more.current} align="end" onClose={() => setMenu(false)}>
                  <MenuItem icon="pencil-edit-02" onClick={() => setRenaming(true)}>
                    Rename
                  </MenuItem>
                  {/* The top bar's pinned agents (components/PinnedAgents.tsx): sessions in Alto's cloud, whose files
                     open from an app's tab. */}
                  {!where && (
                    <MenuItem icon="pin" onClick={() => void act(async () => (await pin(id, s.pinned === undefined), getSession(where, id)))}>
                      {s.pinned === undefined ? "Pin to top bar" : "Unpin from top bar"}
                    </MenuItem>
                  )}
                  <MenuItem icon="cancel-01" danger onClick={end}>
                    End session…
                  </MenuItem>
                </Menu>
              )}
            </>
          )}
        </div>
        {onHost && !ended ? (
          <p className={agentsStatus}>
            <span className={onHost.session.state === "working" || onHost.session.state === "idle" ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : onHost.session.state === "error" ? `${agentsDotLook2} agents-dot-bad bg-destructive` : agentsDot} aria-hidden />
            <span>
              {`${PROVIDER_NAMES[onHost.session.provider] ?? onHost.session.provider} on `}
              <Link className="agents-host-link text-inherit" to={`/agents/hosts/${onHost.host.id}`}>
                {onHost.host.name}
              </Link>
              {`${onHost.host.online ? "" : " (offline)"}${[onHost.session.model, onHost.session.effort && `${onHost.session.effort} effort`].filter(Boolean).map((x) => `, ${x}`).join("")}: ${stateOn(onHost.host, onHost.session)} · started ${when(s.at)}`}
            </span>
          </p>
        ) : (
          <p className={agentsStatus}>
            {!ended && <span className={connected ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-hidden />}
            {status}
          </p>
        )}
        {inTrash && (
          <div className="agents-trashed flex flex-wrap gap-2 mt-3">
            <Button onClick={putBack}>Put back</Button>
            <Button className="secondary" onClick={purge}>Delete forever…</Button>
          </div>
        )}
      </AgentsHead>
      {hostOut ? <SignedOutHost host={hostOut} /> : error && <p className={agentsError} role="alert">{error}</p>}
      {traced && (
        <Tabs label="Session" items={SESSION_TABS} value={tab} onChange={setTab}>
          {tab === "transcript" ? (
        <section className={agentsBlock} aria-label="Transcript">
          {onHost?.session.error && <p className={agentsError}>{onHost.session.error}</p>}
          <Suspense fallback={<p className={agentsEmpty}>Loading…</p>}>
            <AgentTranscript id={id} />
          </Suspense>
          {onHost && !ended && <AgentChannel s={s} onChange={(aliases) => act(() => setChannel(id, aliases))} />}
          {onHost && !ended && <Composer id={id} />}
        </section>
          ) : (
            <>
              {filesBlock}
              {logBlock}
            </>
          )}
        </Tabs>
      )}
      {!ended && where && s.logins && <SessionLogins where={where} s={s} logins={s.logins} act={act} />}
      {!ended && !onHost && (
        <section className={agentsBlock} aria-labelledby="connect">
          <h2 id="connect">Connect</h2>
          <CopyLine label="MCP URL" text={s.url} />
          {where ? (
            <>
              <CopyLine label="Connect an agent's machine (Alto CLI)" text={`alto session connect ${s.url}`} quiet />
              <CopyLine label="No alto command there? Install the Alto CLI" text={ALTO_INSTALL} quiet />
              <CopyLine label="Its headers (headersCommand)" text={`alto session headers ${s.id} --host ${hostOrigin(s.url)}`} quiet />
            </>
          ) : (
            <CopyLine label="For clients that read tools once" text={`${s.url}/static`} quiet />
          )}
        </section>
      )}
      {!traced && filesBlock}
      {!ended && !onHost && (
        <section className={agentsBlock} aria-labelledby="agents">
          <h2 id="agents">Agents</h2>
          {s.agents.length === 0 ? (
            <p className={agentsEmpty}>{where ? "None connected yet. Connect your agent's machine with the command above." : "None connected yet. Add the MCP URL to your agent."}</p>
          ) : (
            <ul className={agentsRows}>
              {s.agents.map((a) => (
                <li key={a.id} className={agentsItem}>
                  <div className={agentsItemMain}>
                    <span className={a.connected ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-label={a.connected ? "Connected" : "Not connected"} />
                    <span className={agentsItemName}>{a.login?.agent ?? a.name}</span>
                    <span className={agentsItemMeta}>
                      {a.login ? `${loginOf(a.login)} · ` : a.device ? `${a.device} · ` : ""}
                      {a.connected ? "Connected now" : a.used ? `Last seen ${when(a.used)}` : `Allowed ${when(a.at)}`}
                    </span>
                    <button className={`${ghostButton} ${agentsItemAction}`} onClick={() => act(() => disconnectAgent(where, id, a.id))}>
                      Disconnect
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!traced && logBlock}
    </>
  );
}

/** Which sign-in it is, beside its name: its computer, and since when. */
const loginOf = (l: SessionLogin) => [l.device, l.at && `signed in ${when(l.at)}`].filter(Boolean).join(" · ");

/** The CLI sign-ins that may use a session on a personal host, by the names the person gave them, and who else may. */
function SessionLogins({ where, s, logins, act }: { where: string; s: AgentSessionView; logins: SessionLogin[]; act: (f: () => Promise<AgentSessionView>) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  /** The host's sign-ins for agent sessions, and which were on the session's list as they were asked for. */
  const [read, setRead] = useState<{ all: HostLogin[]; listed: string }>();
  const all = read?.all;
  const [error, setError] = useState<string>();
  const listed = logins.map((l) => l.id).join(" ");
  useEffect(() => {
    let dead = false;
    setError(undefined);
    void hostLogins(where).then(
      (ls) => !dead && setRead({ all: ls.filter((l) => l.scopes?.includes("sessions:use")), listed }),
      (e: Error) => !dead && setError(e.message),
    );
    return () => void (dead = true);
  }, [where, adding, listed]);
  const others = all?.filter((l) => !logins.some((x) => x.id === l.id)) ?? [];
  const remove = (l: SessionLogin) => {
    if (confirm(`Take ${l.agent} off "${s.name}"? Its agents here are disconnected.`)) void act(() => setSessionLogin(where, s.id, l.id, false));
  };
  return (
    <section className={agentsBlock} aria-labelledby="logins">
      <div className="agents-block-head flex items-center justify-between gap-2 [&.agents-block-head]:[&_h2]:m-0">
        <h2 id="logins">Who can use it</h2>
        <div className="agents-block-actions flex gap-0.5 [&_button.ghost]:gap-1 [&_button.ghost]:text-ui">
          <button ref={button} className={ghostButton} aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Icon name="add-01" size={14} /> Sign-in
          </button>
        </div>
        {adding && (
          <Menu label="Add a sign-in" anchor={button.current} align="end" onClose={() => setAdding(false)}>
            {others.length > 0 && <MenuWords>Everyone in this session acts under the name you gave it on your boards.</MenuWords>}
            {others.map((l) => (
              <MenuItem key={l.id} onClick={() => (setAdding(false), void act(() => setSessionLogin(where, s.id, l.id, true)))}>
                {l.agent} · {loginOf(l)}
              </MenuItem>
            ))}
            {others.length === 0 && (
              <MenuWords>{all ? `No other sign-in on ${where}. Sign in on the agent's computer first: alto session login --host ${where}` : error ? `Alto couldn't read the sign-ins on ${where}. Open this again to retry.` : "Loading…"}</MenuWords>
            )}
          </Menu>
        )}
      </div>
      <p className={agentsEmpty}>
        These sign-ins on {where} can connect agents to this session, open and close connections in it, and read its log.{s.opensFiles && " They use the files you open here, and can close one you set no limits on."}
      </p>
      {error && <p className={agentsError} role="alert">{error}</p>}
      {logins.length > 0 && (
        <ul className={agentsRows}>
          {logins.map((l) => {
            const now = all?.find((x) => x.id === l.id);
            return (
              <li key={l.id} className={agentsItem}>
                <div className={agentsItemMain}>
                  <span className={agentsItemName}>{l.agent}</span>
                  <span className={agentsItemMeta}>
                    {loginOf({ ...l, at: l.at ?? now?.at })}
                    {read?.listed.split(" ").includes(l.id) && !now && " · expired, its agents stay connected"}
                  </span>
                  <button className={`${ghostButton} ${agentsItemAction}`} aria-label={`Remove ${l.agent}`} onClick={() => remove(l)}>
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * What a host session's agent hears (its channel): the session's own events and every open file's, or some open files'
 * (an app's alto.agents.attach adds its file). Picking a file adds it or takes it out; none left is every file's again.
 * The person's messages and the session's end reach it either way.
 */
function AgentChannel({ s, onChange }: { s: AgentSessionView; onChange: (aliases: string[] | null) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const withEvents = s.files.filter((f) => f.events.length > 0);
  const heard = channelOf(s);
  const shown = heard ? heard.map((a) => s.files.find((f) => f.alias === a)?.name ?? a).join(", ") : "This session: your messages, files opened and every open file's events";
  const toggle = (alias: string) => {
    const next = heard?.includes(alias) ? heard.filter((a) => a !== alias) : [...(heard ?? []), alias];
    onChange(next.length ? next : null);
  };
  return (
    <p className={`${agentsStatus} agents-channel`}>
      <span>Hears</span>
      <button ref={button} className={ghostButton} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {heard ? `Only ${shown}, your messages and files opened` : shown}
        <Icon name="arrow-down-01" size={14} />
      </button>
      {open && (
        <Menu label="What the agent hears" anchor={button.current} align="start" onClose={() => setOpen(false)}>
          <MenuItem icon={heard ? undefined : "tick-02"} onClick={() => (setOpen(false), onChange(null))}>
            This session
          </MenuItem>
          {withEvents.map((f) => (
            <MenuItem key={f.alias} icon={heard?.includes(f.alias) ? "tick-02" : undefined} onClick={() => (setOpen(false), toggle(f.alias))}>
              {f.name}
            </MenuItem>
          ))}
        </Menu>
      )}
    </p>
  );
}

/** Words to a host session's agent: they reach it through its channel (session.message), as it works or once it is idle. */
function Composer({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await sendMessage(id, text);
      setText("");
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className={`${agentsStart} agents-composer`} onSubmit={send}>
      <textarea
        aria-label="Message to the agent"
        placeholder="Message the agent"
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
        }}
      />
      <div className={agentsNew}>
        <Button icon="arrow-up-02" type="submit" disabled={busy || !text.trim()}>
          Send
        </Button>
      </div>
      {error && <p className={agentsError} role="alert">{error}</p>}
    </form>
  );
}

/** The person's installed apps by DID: a file's icon and app name. */
function useAppsByDid(): Map<string, AppSummary> {
  const [apps, setApps] = useState<Map<string, AppSummary>>(new Map());
  useEffect(() => {
    const load = () => void listApps().then((list) => setApps(new Map(list.filter((a) => a.bundleId).map((a) => [a.bundleId!, a]))));
    load();
    return onAppsChanged(load);
  }, []);
  return apps;
}

/** A URL on one line: its middle gives way first, so its start and its end (the session's id) stay readable. */
function CopyLine({ label, text, quiet }: { label: string; text: string; quiet?: boolean }) {
  const [copied, setCopied] = useState(false);
  const tail = Math.min(18, Math.floor(text.length / 2));
  return (
    <div className={quiet ? `${agentsCopy} quiet` : agentsCopy}>
      <span className="agents-copy-label [flex:0_0_200px] text-ui [.agents-copy.quiet_&]:text-muted-foreground max-md:basis-full">{label}</span>
      <code className="agents-copy-url [.agents-copy.quiet_&]:text-muted-foreground flex-1 min-w-0 flex py-1 px-2 rounded-sm bg-muted text-caption whitespace-nowrap" title={text}>
        <span className="agents-copy-start min-w-0 overflow-hidden text-ellipsis">{text.slice(0, text.length - tail)}</span>
        <span className="agents-copy-end flex-none">{text.slice(text.length - tail)}</span>
      </code>
      <button
        className={ghostButton}
        aria-label={`Copy ${label}`}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        <Icon name={copied ? "tick-02" : "copy-01"} size={14} />
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const labelOf = (f: HostFile) => nameOf(f) + (f.app.name ? ` (${f.app.name})` : "");

/**
 * Opens one of the person's files in the session: the cloud's in a cloud session, a host's own in that host's (`where`),
 * which says who can use it then (`logins`).
 */
function OpenFile({ where, logins, onOpen, onCancel, session }: { where: Where; logins?: SessionLogin[]; onOpen: (f: { app: string; lw: string; name: string; alias?: string; role?: string }, beside: Beside[], offered: Beside[]) => void; onCancel: () => void; session: AgentSessionView }) {
  const taken = session.files.map((f) => f.alias);
  const [files, setFiles] = useState<HostFile[]>();
  const [unread, setUnread] = useState(false);
  const [pick, setPick] = useState("");
  const [alias, setAlias] = useState("");
  const [role, setRole] = useState<"own" | "viewer">("own");
  useEffect(() => {
    if (where) void namedFilesOn(where).then(setFiles, () => setUnread(true));
    else void ownCloudTree(WHOLE).then((t) => (t.unread ? setUnread(true) : setFiles(t.files)));
  }, [where]);
  const chosen = files?.find((f) => f.id === pick);
  const name = chosen ? (chosen.title ?? chosen.name) : "";
  const account = useAccount();
  const beside = useBeside(where, chosen && { app: chosen.app.did, lw: chosen.id }, files, false, account.status === "signed-in" ? account.user.id : "");
  const ticks = useTicks(beside, session, 1, pick);
  // Off until the list is whole, and a moment after it came: a press meant for the button before it opens nothing it didn't show.
  const [ready, setReady] = useState("");
  useEffect(() => {
    setReady("");
    if (!beside || !pick) return;
    const t = setTimeout(() => setReady(pick), ticks.offered ? 700 : 0);
    return () => clearTimeout(t);
  }, [beside, pick, ticks.offered]);
  // The alias the session picks when none is typed: the name's, or the next free one (inbox-2), as the cloud picks it.
  const base = aliasFrom(name);
  let suggested = base;
  for (let n = 2; taken.includes(suggested) && n < 100; n++) suggested = `${base.slice(0, 28)}-${n}`;
  return (
    <form
      className={agentsOpenLook}
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) onOpen({ app: chosen.app.did, lw: chosen.id, name, ...(alias ? { alias } : {}), ...(role === "viewer" ? { role: "viewer" } : ticks.offered ? { role: chosen.role } : {}) }, ticks.chosen, ticks.files);
      }}
    >
      <select aria-label="File" value={pick} onChange={(e) => setPick(e.target.value)} required>
        <option value="">{files ? "Choose a file" : unread ? "Can't reach your files right now" : "Loading your files…"}</option>
        {files?.map((f) => (
          <option key={f.id} value={f.id}>
            {labelOf(f) + (files.some((x) => x.id !== f.id && labelOf(x) === labelOf(f)) ? ` · ${f.id.slice(-6)}` : "")}
          </option>
        ))}
      </select>
      <input aria-label="Alias" placeholder={name ? suggested : "alias"} value={alias} pattern="[a-z0-9][a-z0-9_\-]{0,31}" onChange={(e) => setAlias(e.target.value)} />
      <select aria-label="Role" value={chosen?.role === "viewer" ? "viewer" : role} disabled={chosen?.role === "viewer"} onChange={(e) => setRole(e.target.value === "viewer" ? "viewer" : "own")}>
        <option value="own">Can edit</option>
        <option value="viewer">Can view</option>
      </select>
      {alias && taken.includes(alias) && <span className={agentsError}>Taken</span>}
      <Button type="submit" disabled={!chosen || !beside || ready !== pick || ticks.tooMany}>
        {ticks.chosen.length ? `Open ${ticks.chosen.length + 1} files` : "Open"}
      </Button>
      <button type="button" className={ghostButton} onClick={onCancel}>
        Cancel
      </button>
      {chosen && !beside && <p className={`${agentsHint} basis-full`}>Reading which files belong with {name}…</p>}
      {beside === "unread" && <p className={`${agentsHint} basis-full`}>{name} didn't say which files belong with it. You can open them later.</p>}
      {beside && beside !== "unread" && ticks.offered && (
        <div className="basis-full">
          <p className="m-0 text-ui">{name} lists these files. The agent gets the ones you tick.</p>
          <BesideTicks read={beside} where={where} {...ticks} />
          {ticks.tooMany && <p className={agentsError}>A session holds {MAX_FILES} files and connections: untick some.</p>}
          <p className={agentsHint}>Closing {name} closes them too.{!where && session.agentsOpen && " Agents in this session stop opening files by themselves."}</p>
        </div>
      )}
      {where && (
        <div className={agentsHint} data-who>
          {logins?.length ? "These sign-ins can use the file here:" : "No sign-in can use this session yet. One you add can use the file here."}
          {logins && logins.length > 0 && (
            <ul className="my-1 mx-0 pl-4 list-disc">
              {logins.map((l) => (
                <li key={l.id}>
                  <strong className="font-medium text-foreground">{l.agent}</strong>
                  {loginOf(l) && ` · ${loginOf(l)}`}
                </li>
              ))}
            </ul>
          )}
          They, and any you add later, can also read what agents here sent to it (the session's log) and up to 1,000 of its latest events.
        </div>
      )}
    </form>
  );
}

/** Which of the files listed beside `root` are ticked: those opened with it before, and what the person ticks. None in advance without `root`: they joined later. */
function useTicks(read: ReturnType<typeof useBeside>, session: AgentSessionView, more: number, root?: string) {
  const [{ of, by }, setBy] = useState<{ of?: string; by: Record<string, boolean> }>({ of: root, by: {} });
  // Another file picked: what was ticked beside the one before says nothing of this one.
  if (of !== root) setBy({ of: root, by: {} });
  const open = new Set(session.files.map((f) => f.lw));
  const files = read && read !== "unread" ? read.files.filter((b) => !open.has(b.file.id)) : [];
  const chosen = files.filter((b) => (of === root ? by[b.file.id] : undefined) ?? (root !== undefined && b.known));
  return {
    files,
    offered: !!read && read !== "unread" && (files.length > 0 || read.elsewhere + read.barred > 0),
    chosen,
    ticked: new Set(chosen.map((b) => b.file.id)),
    onTick: (id: string, on: boolean) => setBy((was) => ({ of: was.of, by: { ...was.by, [id]: on } })),
    tooMany: session.files.length + more + chosen.length > MAX_FILES,
  };
}

/** Files an open one lists that aren't open here: nothing opens by itself, the person ticks each (AgentSession.openFile). */
function NotOpenBeside({ where, f, session, onOpen }: { where: Where; f: SessionFile; session: AgentSessionView; onOpen: (beside: Beside[], offered: Beside[]) => void }) {
  const account = useAccount();
  const now = useBeside(where, f, undefined, true, account.status === "signed-in" ? account.user.id : "");
  /** The list as it was when the person chose to see it: a later read moves nothing under their finger. */
  const [seen, setSeen] = useState<typeof now>();
  const shown = seen !== undefined;
  const read = seen ?? now;
  const ticks = useTicks(read, session, 0);
  if (!read || read === "unread" || !ticks.files.length) return null;
  const n = ticks.files.length;
  return (
    <div className="ml-7 mb-2 text-ui">
      <span>
        {n === 1 ? "1 file" : `${n} files`} {f.name} lists {n === 1 ? "isn't" : "aren't"} open here.
      </span>{" "}
      <button type="button" className={ghostButton} aria-expanded={shown} onClick={() => setSeen(shown ? undefined : now)}>
        {shown ? "Hide" : "Show"}
      </button>
      {shown && (
        <form onSubmit={(e) => (e.preventDefault(), setSeen(undefined), onOpen(ticks.chosen, ticks.files))}>
          <BesideTicks read={read} where={where} {...ticks} />
          <Button type="submit" disabled={!ticks.chosen.length || ticks.tooMany}>
            {ticks.chosen.length > 1 ? `Open ${ticks.chosen.length} files` : "Open"}
          </Button>
        </form>
      )}
    </div>
  );
}

/** A URL's origin (the host's, for `alto session … --host`). */
const hostOrigin = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return u;
  }
};

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
};

/** An open file or connection: its app, role, who opened it, its tools (switches behind the chevron) and Close. */
/** `everywhere`: the personal host a connection is on, where its limits are its own, in every session. */
function OpenRow({ session, f, app, ended, everywhere, conns, onRenewed, onClose, onSwitch, from, children }: { session: string; f: SessionFile; app?: AppSummary; ended: boolean; everywhere?: string; conns?: SessionConnection[]; onRenewed: () => void; onClose: () => void; onSwitch: (sw: Switches) => void; from?: string; children?: ReactNode }) {
  const [tools, setTools] = useState(false);
  const conn = conns?.find((c) => c.id === f.connection);
  /** The host's other connections to the same address: each has limits of its own. */
  const twins = everywhere && conns ? conns.filter((c) => c.id !== f.connection && c.url === f.url) : [];
  const signedOut = !ended && conn?.signedOut === true;
  /** The session as the file's app knows it: an app that asks which session is which shows its last characters too. */
  const [known, setKnown] = useState<string>();
  useEffect(() => {
    let dead = false;
    if (!f.kind) void (f.own ? sessionIdIn(f.app, session) : Promise.resolve(session)).then((id) => !dead && setKnown(id));
    return () => void (dead = true);
  }, [f.kind, f.own, f.app, session]);
  // As the session relays them (workers/cloud/session-core.ts visible).
  const reads = f.readOnly || f.viewing === true;
  const on = f.tools.filter((t) => !f.off.includes(t) && (!reads || f.readOnlyTools.includes(t))).length;
  const name = f.kind ? f.name : (app?.name ?? f.name);
  return (
    <li className={agentsItem}>
      <div className={agentsItemMain}>
        <button className="agents-chevron flex-none grid place-items-center w-5 h-5 p-0 border-0 rounded-xs [background:none] text-muted-foreground [&:hover:not(:disabled)]:bg-subtle [&:hover:not(:disabled)]:text-foreground" aria-expanded={tools} aria-label={`${f.name}'s tools`} disabled={ended} onClick={() => setTools(!tools)}>
          <Icon name={tools ? "arrow-down-01" : "arrow-right-01"} size={14} />
        </button>
        <span className="agents-item-icon [--icon:24px] flex flex-none">{f.kind ? <span className={`${iconTile} ${monogramTile} agents-conn-icon [--hue:220]`}>{[...f.name][0]?.toUpperCase() ?? "?"}</span> : <AppIcon name={name} icon={app?.icon} appKey={app?.key ?? f.app} />}</span>
        <span className={agentsItemName} title={f.kind ? f.url : `${f.alias} · ${f.app}`}>
          {f.name}
        </span>
        <span className="agents-chip flex-none py-px px-1.5 rounded-full bg-muted text-muted-foreground text-[length:11px] leading-[16px]">{f.kind ? "Connection" : ROLE[f.role]}</span>
        {signedOut ? (
          <span className={agentsItemMeta}>
            <SignInAgain over connection={f.connection!} where={everywhere} before={`You're signed out of ${f.name}.`} after="Signed in again." onDone={onRenewed} />
          </span>
        ) : (
          <span className={agentsItemMeta}>
            {f.kind ? hostOf(f.url ?? "") : from ? `opened with ${from}` : `opened by ${f.by ?? "you"}`} · {on === f.tools.length ? `${on} tools` : `${on} of ${f.tools.length} tools`}
            {known && (
              <span title={`${f.name} knows this session by an id that ends so.`}>
                {" · session "}
                <code>{known.slice(-6)}</code>
              </span>
            )}
          </span>
        )}
        {!ended && (
          <button className={`${ghostButton} ${agentsItemAction}`} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {children}
      {tools && !ended && (
        <div className="agents-tools flex flex-col gap-1 mt-0 mr-0 mb-2.5 ml-7 text-ui [&_label]:flex [&_label]:items-center [&_label]:gap-1.5 [&_input]:m-0 [&_input]:accent-foreground">
          <p className={agentsEmpty}>
            Agents call these as <code>{f.alias}.&lt;tool&gt;</code>
            {f.events.length ? `, and hear its ${f.events.length} ${f.events.length === 1 ? "event" : "events"}` : ""}.{" "}
            <button className={ghostButton} onClick={() => onSwitch({ refresh: true })}>
              Read tools again
            </button>
          </p>
          {conn?.auth === "oauth" && !signedOut && (
            <p className={agentsEmpty}>
              {/* Its tools are read with the new sign-in at once: that says whether it works. */}
              <SignInAgain connection={f.connection!} where={everywhere} before="If its sign-in stopped working, sign in again as the same person. It stays open and goes on where it stopped." after="Signed in again. It goes on where it stopped." onDone={onRenewed} />
            </p>
          )}
          {everywhere && (
            <p className={agentsEmpty}>
              Applies to this connection in every session.
              {twins.length > 0 && ` Not to ${twins.map((c) => `"${c.label}"`).join(", ")}, which ${twins.length === 1 ? "goes" : "go"} to the same address.`}
            </p>
          )}
          <label>
            <input type="checkbox" checked={reads} disabled={f.viewing} onChange={(e) => onSwitch({ readOnly: e.target.checked })} /> Read-only tools only
            {f.viewing && <span className="agents-tool-writes text-muted-foreground text-[length:11px]">opened to view</span>}
          </label>
          {f.tools.map((t) => {
            const writes = !f.readOnlyTools.includes(t);
            return (
              <label key={t} className={reads && writes ? "agents-tool-hidden text-muted-foreground" : undefined}>
                <input
                  type="checkbox"
                  checked={!f.off.includes(t) && !(f.viewing && writes)}
                  disabled={reads && writes}
                  onChange={(e) => onSwitch({ off: e.target.checked ? f.off.filter((x) => x !== t) : [...f.off, t], was: f.off })}
                />{" "}
                <code>{t}</code>
                {writes ? <span className="agents-tool-writes text-muted-foreground text-[length:11px]">writes</span> : null}
              </label>
            );
          })}
        </div>
      )}
    </li>
  );
}

/** A personal host that signed this Alto out, with the way back in, to this page. */
function SignedOutHost({ host }: { host: string }) {
  const [error, setError] = useState<string>();
  return (
    <p className="flex flex-wrap items-center gap-2 my-2 mx-0 text-ui" role="alert">
      You're signed out of {host}.
      <Button type="button" className="secondary" onClick={() => void signInAgain(host, location.pathname + location.search).catch((e: Error) => setError(e.message))}>
        Sign in again
      </Button>
      {error && <span className={agentsError}>{error}</span>}
    </p>
  );
}

/**
 * Open a connection: one of the person's connections for their agent sessions (Settings lists them), or a new one, added
 * here with the server's own sign-in or a key, in Alto: neither ever passes through an agent.
 */
function OpenConnection({ where, onOpen, onCancel }: { where: Where; onOpen: (connection: string, alias?: string) => void; onCancel: () => void }) {
  const [mine, setMine] = useState<SessionConnection[]>();
  const [pick, setPick] = useState("");
  const chosen = mine?.find((c) => c.id === pick);
  const [alias, setAlias] = useState("");
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [probe, setProbe] = useState<{ oauth: boolean; signIn?: string }>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    // A host session opens the host's own connections; a cloud session, the Alto account's for agent sessions.
    if (where) void hostConnections(where).then((c) => setMine(c), (e: Error) => (setMine([]), setError(e.message)));
    else void loadCloudConnections(true).then((c) => setMine((c?.custom ?? []).filter((x) => x.app === SESSION_APP)));
  }, [where]);
  const target = () => ({ app: SESSION_APP, url: url.trim(), ...(label.trim() ? { label: label.trim() } : {}) });
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const added = (id: string) => onOpen(id, alias || undefined);
  if (adding) {
    return (
      <form
        className={agentsOpenLook}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!probe) return setProbe(await probeConnection(target(), where));
            if (!probe.oauth || key) added((await addWithKey(target(), key || undefined, where)).id);
          });
        }}
      >
        <input aria-label="Server URL" placeholder="https://mcp.example.com/mcp" value={url} required disabled={!!probe} onChange={(e) => setUrl(e.target.value)} />
        <input aria-label="Name" placeholder="Name" value={label} maxLength={60} disabled={!!probe} onChange={(e) => setLabel(e.target.value)} />
        <input aria-label="Alias" placeholder={aliasFrom(label || hostOf(url) || "alias")} value={alias} onChange={(e) => setAlias(e.target.value)} />
        {probe && !probe.oauth && <input aria-label="Key" type="password" placeholder="Key (optional)" value={key} onChange={(e) => setKey(e.target.value)} />}
        {probe?.oauth ? (
          <Button
            disabled={busy}
            onClick={() => {
              const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
              if (!popup) return setError("Your browser blocked the sign-in window.");
              void run(async () => added((await addWithSignIn(target(), popup, probe.signIn, where)).id));
            }}
          >
            Sign in at {probe.signIn ?? hostOf(url)}
          </Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {probe ? "Connect" : "Next"}
          </Button>
        )}
        <button type="button" className={ghostButton} onClick={onCancel}>
          Cancel
        </button>
        {probe && (
          <span className={agentsHint}>
            Its {probe.oauth ? "sign-in" : "key"} stays {where ? `on ${where}` : "in Alto"}: agents only call its tools through this session.
          </span>
        )}
        {error && <span className={agentsError}>{error}</span>}
      </form>
    );
  }
  return (
    <form
      className={agentsOpenLook}
      onSubmit={(e) => {
        e.preventDefault();
        const c = mine?.find((x) => x.id === pick);
        if (c) onOpen(c.id, alias || undefined);
      }}
    >
      <select aria-label="Connection" value={pick} onChange={(e) => (e.target.value === "+" ? setAdding(true) : setPick(e.target.value))} required>
        <option value="">{mine ? "Choose a connection" : "Loading…"}</option>
        {mine?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label} ({hostOf(c.url)})
          </option>
        ))}
        <option value="+">Add a connection…</option>
      </select>
      <input aria-label="Alias" placeholder="alias" value={alias} onChange={(e) => setAlias(e.target.value)} />
      <Button type="submit" disabled={!pick}>
        Open
      </Button>
      <button type="button" className={ghostButton} onClick={onCancel}>
        Cancel
      </button>
      {chosen?.auth === "oauth" && (
        <span className={agentsHint}>
          <SignInAgain key={pick} over={chosen.signedOut} connection={pick} where={where} before={chosen.signedOut ? `You're signed out of ${chosen.label}.` : "If it doesn't open because its sign-in stopped working:"} after="Signed in again. Open it now." />
        </span>
      )}
    </form>
  );
}
