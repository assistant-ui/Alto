// Agents (/agents, /agents/<id>): the person's agent sessions. A session is one
// MCP server they connect their own agent to (Claude Code, Codex, harness-launcher…); the files they open in it are the
// agent's tools and events. Or a session whose agent runs on one of their hosts:
// the hosts strip shows each, and its page shows the agent's log live (AgentTranscript), with a composer for the
// person's messages and the channel the agent hears (the session's events, or some open files'). A host is a Mac running
// Alto (harness-sdk's alto-desktop app) or a server with Alto Agent Host. GetMacApp offers Alto once it is out.
import { openSettings } from "../shell/settings/open";
import { stillHere } from "../shell/tabs/navigation/still-here";
import { ALTO_INSTALL } from "../../../../packages/cli/src/connect.ts";
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { shortDayTime, timeOrDay } from "alto-ui/by-day";
import { Checkbox } from "alto-ui/kit";
import { firstLetter } from "alto-ui/first-letter";
import { commitFirst, composing } from "alto-ui/keys";
import { NameField } from "alto-ui/name-field";
import { useSentWords } from "alto-ui/sent-words";
import { useCopy } from "alto-ui/use-copy";
import { goesForGood } from "alto-ui/files";
import { AppIcon } from "../components/app-icon";
import { BesideTicks, nameOf, namedFilesOn, rememberBeside, useBeside, type Beside } from "../agents/sessions/beside-files";
import { SignInAgain } from "../account/sign-in/sign-in-again";
import { useSignIn } from "../account/connections/use-sign-in";
import { Button, IconButton, ghostButton, pillButton } from "../components/button";
import { AddKey } from "../components/add-key";
import { useHeld } from "../components/dialog";
import { Icon } from "../components/icon";
import { Menu, MenuItem, MenuWords } from "../components/menu";
import { PinItem } from "../components/pin-button";
import { Tabs } from "../components/tabs";
import { listApps, onAppsChanged } from "../apps/records/store";
import type { AppSummary } from "../apps/records/model";
import { dropCloudTreeCache } from "../files/listing/cloud-cache";
import { WHOLE } from "../files/listing/cloud-tree";
import { isUnread, personNow, signOutUnderWay, UNREAD_WORDS, useAccount } from "../account/session";
import { withoutTryFiles } from "../files/trying/try-list";
import { COMING_SOON, MAC_PAGE, onMac, useMacApp } from "../platform/desktop/mac-app";
import { THIS_MAC_PATH, altoDesktop } from "../platform/desktop/alto-desktop";
import { CLOUD, SIGN_IN_ENDED, parseLiveWorkerId, purgeAt } from "../../../../packages/protocol/src/live-workers";
import { OTHER_ACCOUNT, closeFile, endBoth, inPlace, noAnswer, openBeside, openedWith, useOther, whyNot, type Placed } from "../agents/sessions/session-pair";
import { signIn } from "../account/sign-in/sign-in";
import { type HostFile } from "../runtime/live-workers/hosts";
import type { HostLogin } from "../runtime/live-workers/host-client";
import { hostLogins, signInAgain } from "../runtime/live-workers/saved-hosts";
import { HOSTS_CLOSED, MAX_FILES, PROVIDER_NAMES, appOn, appsOn, cantStart, tooOld, sessionIdIn, toolFilter, type ToolAccess } from "../../../cloud/agents/sessions/protocol";
import { type SessionConnection, addWithKey, hostConnections, loadCloudConnections, probeConnection } from "../account/connections/connections-account";
import {
  SESSION_APP,
  aliasFrom,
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
  onSessionsChanged,
  startOnHost,
  startsOf,
  isStartedHere,
  yesLetsWrite,
  signOpened,
  told,
  type Picked,
  addLine,
  WHERE_TO_ADD,
  unsubscribe,
  endedWhy,
  type AgentbaseHostView,
  type HostSessionView,
  type SessionCall,
  type SessionFile,
  disconnectAgent,
  endSession,
  SessionError,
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
  readerOf,
} from "../agents/sessions/session-client";
import { agentProblem } from "../agents/sessions/agent-status";
import { beginAgain, draftKey, dropCommand, nameRefused, refusalOf, refusedOpens, sayHello, isOver, lookAtCommands, sendCommand, type Sent } from "../agents/sessions/agent-commands";
import { sawOf } from "../agents/sessions/agent-said";
import { forgetKept, keepAgain, useKept } from "../platform/storage/use-kept";
import { maySetUp } from "../account/identity/passkey";
import { deviceCode, makePasskey, NotConfirmed, tellHosts, thisDevice, type ThisDevice } from "../account/identity/device-key";
import { pin } from "../agents/sessions/file-agents";
import { iconTile, monogramTile, switchToggle, agentsError, agentsEmpty, homeLook, agentsHint, pageGrows } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { ownCloudTree } from "../files/listing/own-cloud";
import { Name, QuotedName } from "../components/file-name";
import { quotedName } from "../../../../packages/protocol/src/shown-name";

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

const agentsStatus = "agents-status wrap-anywhere flex items-center gap-2 mt-0.5 mx-0 mb-0 text-muted-foreground text-ui";

const agentsItemAction = "agents-item-action flex-none can-hover:opacity-0 can-hover:[.agents-item:is(:hover,_:focus-within)_&]:opacity-100 max-md:ml-auto";

const agentsTitle = "agents-title flex items-center gap-2 min-w-0 [&_h1]:flex-1 [&_h1]:min-w-0";

const agentsRowMeta = "agents-row-meta [flex:1_1_200px] min-w-0 text-muted-foreground text-ui overflow-hidden text-ellipsis whitespace-nowrap";

const agentsRowName = "agents-row-name font-book wrap-anywhere";

const agentsDotLook2 = "agents-dot w-2 h-2 flex-none rounded-[50%]";

const agentsDot = "agents-dot w-2 h-2 flex-none rounded-[50%] bg-border";

const agentsRow = "agents-row flex flex-wrap items-center gap-[4px_12px] py-2.5 px-3 border border-border rounded-md text-inherit no-underline hover:bg-accent";

const agentsList = "agents-list list-none mt-0 mx-0 mb-2 p-0 flex flex-col gap-1";

/** A page of this tab: a column in the middle, as wide as Explore's and spaced as it is (.ex-explore). Its name is where Explore's is, with the way back over it. */
const agentsPage = `agents w-full max-w-[1008px] mx-auto box-border relative pt-5 px-6 pb-[var(--corner-room)] flex flex-col ${pageGrows}`;

const agentsSection = "agents-section mt-8 mx-0 mb-3 [.agents-head+&]:mt-0 text-ui font-book text-muted-foreground";

const agentsPageEmpty = "agents-page-empty flex-1 flex flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-ui leading-ui text-center [animation:home-empty-in_400ms_cubic-bezier(0.215,0.61,0.355,1)_both] motion-reduce:[animation:none]!";

/** A press inside a line of text, looking like a link. */
const linkButton = "inline p-0 border-0 [background:none] text-inherit [font:inherit] underline underline-offset-2 cursor-pointer hover:text-foreground";

const ROLE: Record<string, string> = { owner: "Can edit", editor: "Can edit", viewer: "Can view" };

const AgentTranscript = lazy(() => import("../agents/sessions/agent-transcript"));

/** What the Agents page calls a session's agent state on a host. */
const AGENT_STATE: Record<HostSessionView["state"], string> = { starting: "Starting", working: "Working", idle: "Idle", stopped: "Stopped", ended: "Ended", error: "Couldn't start" };
/** A session's agent's state, as its host says it: a start nobody there has said yes to yet says so, and so does one at its usage limit. */
const stateOn = (h: AgentbaseHostView, s: HostSessionView) => {
  const problem = agentProblem(h.name, s);
  if (problem) return problem;
  if (s.waits === true && h.online)
    return h.hello?.asks === "terminal" ? `Waiting for your yes, ${h.hello.approvers?.length ? "in Alto on your Mac or " : ""}in a terminal on ${h.name}` : `Waiting for your yes in ${appOn(h.hello)} on ${h.name}`;
  if (s.waitsUntil && s.waitsUntil > Date.now() && s.state !== "error" && s.state !== "ended") return `Usage limit reached, waits until ${timeOrDay(s.waitsUntil)}`;
  return AGENT_STATE[s.state];
};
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
/** And while something is on its way, such as an agent that starts, or waits for a yes on its computer. */
const SOON_MS = 3_000;
/** What `read` answers (the session client's, whose reads end by themselves, also after sleep), read again every READ_MS, or SOON_MS while `isSoon` says so, and at once when `onChange` calls. A read that fails leaves the last answer (undefined before the first) and says why in `error`. A read that ends after a later one is ignored. */
function useRead<T>(read: () => Promise<T>, isSoon: (now: T) => boolean = () => false, onChange?: (load: () => void) => () => void): { now?: T; error?: string; code?: string } {
  const [state, setState] = useState<{ now?: T; error?: string; code?: string }>({});
  useEffect(() => {
    let dead = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    let begun = 0;
    let ended = 0;
    const load = async () => {
      const mine = ++begun;
      let result: { now: T } | { error: string; code?: string };
      try {
        result = { now: await read() };
      } catch (e) {
        result = { error: (e as Error).message, code: (e as { code?: string }).code };
      }
      if (dead || mine < ended) return;
      ended = mine;
      setState("now" in result ? result : (was) => ({ ...was, ...result }));
      clearTimeout(next);
      next = setTimeout(load, "now" in result && isSoon(result.now) ? SOON_MS : READ_MS);
    };
    void load();
    const off = onChange?.(() => void load());
    return () => ((dead = true), clearTimeout(next), off?.());
  }, []);
  return state;
}

/** Alto's Discord gate, once more: on to `return` for someone who is in, else its page, whose button joins. */
const DISCORD_CHECK = "/api/auth/discord/check?return=/agents";
/** Why it couldn't be read, with the way in for someone who isn't in Alto's Discord yet. */
function ReadError({ error, code, className = "" }: { error?: string; code?: string; className?: string }) {
  if (!error) return null;
  return (
    <p className={`${agentsError} ${className}`} role="alert">
      {code === "discord-required" ? (
        <>
          Alto is a developer preview, and joining its Discord is the way in. <a className={linkButton} href={DISCORD_CHECK}>Join the Discord</a>
        </>
      ) : (
        error
      )}
    </p>
  );
}

/** The person's Agentbase hosts and their live sessions, read together: which sessions run on no host is known only from both. As soon as a host says something new, too: a start goes by what was read here, such as a browser just set up there. */
const useHostsAndSessions = () =>
  useRead(async () => {
    const [{ hosts, mayAdd }, live] = await Promise.all([readHosts(), listSessions()]);
    return { hosts, mayAdd, ...live };
  }, undefined, onSessionsChanged);

/** Where each session on a host runs, by the session's id. */
const placements = (hosts: AgentbaseHostView[] | undefined) => new Map((hosts ?? []).flatMap((h) => h.sessions.map((s) => [s.id, { host: h, session: s }] as const)));

export function Agents() {
  const { signInLabel } = useCloudSignIn();
  const { id, host } = useParams();
  const [query] = useSearchParams();
  const account = useAccount();
  if (account.status === "loading") return <div className={agentsPage} />;
  if (account.status !== "signed-in") {
    return (
      <div className={agentsPage}>
        <AgentsHead>
          <h1>Agents</h1>
          <p className={agentsHint}>
            Run coding agents on your Mac and follow them here.{" "}
            {isUnread(account) ? UNREAD_WORDS : <>{signInLabel} to start one. <button className={linkButton} onClick={() => signIn()}>{signInLabel}</button>. Alto is a developer preview, so signing in means joining our Discord, to tell us what breaks.</>}
          </p>
        </AgentsHead>
        <GetMacApp />
      </div>
    );
  }
  if (!id && altoDesktop()?.placeThisMac) return <DesktopAgents host={host} />;
  return <div className={agentsPage}>{host ? <HostPage key={host} id={host} /> : id ? <SessionPage key={`${query.get("on") ?? ""} ${id}`} id={id} where={query.get("on") ?? undefined} /> : <HostList />}</div>;
}

function AgentsHead({ children }: { children?: ReactNode }) {
  return (
    // The Agents tab: agent sessions, their files and the agents connected to them.
    <header className="agents-head mb-6 [&_h1]:mt-2 [&_h1]:mx-0 [&_h1]:mb-1 [&_h1]:text-[length:22px] [&_h1]:font-book">
      <Crumbs />
      {children}
    </header>
  );
}

/**
 * Goes where an answer leads, unless the person left the page meanwhile: what they write elsewhere stays.
 * A page they left is still mounted until the next one has loaded, so the address has to be its own too.
 */
function useGoFromHere() {
  const navigate = useNavigate();
  const here = useRef<() => boolean>(undefined);
  useEffect(() => {
    here.current = stillHere("pathname");
    return () => void (here.current = undefined);
  }, []);
  return (to: string) => void (here.current?.() && navigate(to));
}

/** Where the page is: in Settings, which opens over it. */
function Crumbs({ className = "" }: { className?: string }) {
  return (
    <nav className={`agents-crumbs flex gap-1.5 pl-(--nav-room) text-ui text-muted-foreground [&_a]:text-inherit [&_a]:no-underline [&_a]:hover:text-foreground ${className}`} aria-label="Where you are">
      <button type="button" className="h-auto p-0 border-0 [background:none] text-inherit [font:inherit] cursor-pointer hover:text-foreground" onClick={() => openSettings("agents")}>
        Settings
      </button>
      <span aria-hidden>/</span>
      <Link to="/agents">Agents</Link>
    </nav>
  );
}

/** In a copy of Alto Desktop from before its own part was in this tab, this Mac becomes a host in a window of the app's. */
function ThisComputer({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="agents-get flex flex-col items-start gap-3 my-4 mx-0 [.agents-head+&]:mt-0 p-5 rounded-lg bg-subtle text-ui leading-ui [&_h2]:m-0 [&_h2]:text-[length:15px] [&_h2]:font-book [&_p]:m-0" aria-labelledby="this-computer">
      <h2 id="this-computer">Run agents on this Mac</h2>
      <p className="text-muted-foreground">Alto runs Claude Code on your Mac, as you, and asks you there before each agent starts. You follow and message them here.</p>
      <Button onClick={onOpen}>Set up this Mac</Button>
    </section>
  );
}

/**
 * How a Mac becomes a host: get Alto for Mac on its page, open it, sign in. Until a build of it is out, that it is
 * coming. Anywhere else than on a Mac, it says to come back on one. `mayAdd`: the person may connect a computer; to anyone
 * else, and signed out, the app is Alto in a window.
 */
function GetMacApp({ mayAdd = false }: { mayAdd?: boolean }) {
  const navigate = useNavigate();
  const app = useMacApp();
  const desktop = altoDesktop();
  // A copy with its own part in this tab shows it once the person is signed in.
  if (desktop && !desktop.openThisComputer) return null;
  if (desktop && mayAdd) return <ThisComputer onOpen={() => void desktop.openThisComputer?.()} />;
  if (desktop) return <section className="agents-get my-4 mx-0 [.agents-head+&]:mt-0 p-5 rounded-lg bg-subtle text-ui leading-ui text-muted-foreground">{HOSTS_CLOSED}</section>;
  if (app === undefined) return null;
  if (app === null || !onMac()) {
    return (
      <section className="agents-get my-4 mx-0 [.agents-head+&]:mt-0 p-5 rounded-lg bg-subtle text-ui leading-ui text-muted-foreground" aria-label="Alto for Mac">
        {!app ? `${COMING_SOON}.` : mayAdd ? "Alto for Mac runs coding agents like Claude Code on a Mac, and you start, follow and message them here. To get it, open alto-os.com/mac on it." : `Alto for Mac is Alto in a window of its own. To get it, open alto-os.com/mac on your Mac. ${HOSTS_CLOSED}`}
      </section>
    );
  }
  return (
    <section className="agents-get flex flex-col gap-3 my-4 mx-0 [.agents-head+&]:mt-0 p-5 rounded-lg bg-subtle text-ui leading-ui [&_h2]:m-0 [&_h2]:text-[length:15px] [&_h2]:font-book [&_p]:m-0" aria-labelledby="get-mac-app">
      <h2 id="get-mac-app">Alto for Mac</h2>
      <p className="text-muted-foreground">
        {mayAdd ? "Alto in a window of its own, and coding agents like Claude Code on your Mac: you start, follow and message them here. It asks you there before an agent starts from anywhere else." : "Alto in a window of its own."}
      </p>
      <Button className="self-start" onClick={() => void navigate(MAC_PAGE)}>
        Get Alto for Mac
      </Button>
      {mayAdd && (
        <ol className="m-0 pl-5 flex flex-col gap-1 [&_li]:pl-1">
          <li>Open Alto and choose Sign in: your browser opens and brings you back signed in.</li>
          <li>Open Agents from Settings and choose Use this Mac. It says what is still missing, such as Claude Code, and installs it.</li>
        </ol>
      )}
      {!mayAdd && <p className="text-muted-foreground">{HOSTS_CLOSED}</p>}
    </section>
  );
}

const SetUpCard = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section className="agents-get my-4 mx-0 p-5 rounded-lg bg-subtle text-ui leading-ui [&_h2]:m-0 [&_h2]:text-[length:15px] [&_h2]:font-book [&_p]:m-0" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {children}
  </section>
);

const AnotherMac = () => (
  <SetUpCard id="another-mac" title="Another Mac">
    <p className="mt-1! text-muted-foreground">To run agents on it, open alto-os.com/mac there, get Alto for Mac and sign in.</p>
  </SetUpCard>
);

/** How a Linux server becomes a host: one line, which asks for the rest there (Alto Agent Host's installer, at /linux). */
const SetUpServer = () => (
  <SetUpCard id="set-up-server" title="A Linux server">
    <p className="mt-1! text-muted-foreground">Agents run there while your computer is off. In a terminal on it:</p>
    <p className="my-2! font-mono select-all [overflow-wrap:anywhere]">curl -fsSL https://alto-os.com/linux | sh</p>
  </SetUpCard>
);

/**
 * Agents in Alto Desktop: the person's computers as tabs, this Mac first. What is under its tab the app draws itself
 * (ThisMacPlace), so nothing of it is said here too; the others are as everywhere, and sessions on no host have a tab
 * of their own while there are any. Whoever may add a computer gets a last tab for another Mac or a Linux server.
 */
function DesktopAgents({ host }: { host: string | undefined }) {
  const navigate = useNavigate();
  const { now, error, code } = useRead(async () => {
    const [{ hosts, mayAdd }, live, info] = await Promise.all([readHosts(), listSessions(), altoDesktop()!.info()]);
    return { hosts, mayAdd, live, own: info.host?.id };
  });
  const placed = placements(now?.hosts);
  const loose = now ? now.live.sessions.filter((v) => !placed.has(v.id)) : [];
  const looseUnread = now ? now.live.unread.filter((u) => !placed.has(u)) : [];
  const own = now?.hosts.find((h) => h.id === now.own);
  const others = now?.hosts.filter((h) => h.id !== now.own) ?? [];
  const [extra, setExtra] = useState<typeof NO_HOST | typeof ADD>();
  const some = loose.length + looseUnread.length > 0;
  const at = host !== undefined && host !== now?.own ? host : extra === NO_HOST && some ? NO_HOST : extra === ADD && now?.mayAdd ? ADD : THIS_MAC;
  // This Mac by its own address, which its sessions link to: the app draws its part at the tab's alone.
  const isOwn = host !== undefined && host === now?.own;
  useEffect(() => {
    if (isOwn) navigate(THIS_MAC_PATH, { replace: true });
  }, [isOwn, navigate]);
  const tab = (name: ReactNode, online: boolean) => (
    <span className="inline-flex items-center gap-2">
      <span className={online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-label={online ? "Online" : "Offline"} />
      {name}
    </span>
  );
  return (
    <div className="agents agents-desktop fills flex-1 min-w-0 min-h-0 flex flex-col pt-6">
      <Crumbs className="mx-6 mb-2" />
      <h1 className="mt-0 mx-6 mb-8 text-[length:22px] font-book">Agents</h1>
      <Tabs
        label="Hosts"
        className="px-4 pb-2 border-b border-b-border"
        items={[
          { value: THIS_MAC, label: tab("This Mac", !!own?.online) },
          ...others.map((h) => ({ value: h.id, label: tab(<Name>{h.name}</Name>, h.online) })),
          ...(some ? [{ value: NO_HOST, label: "On no host" }] : []),
          ...(now?.mayAdd ? [{ value: ADD, label: "Add a computer" }] : []),
        ]}
        value={at}
        onChange={(next) => {
          const picked = next === NO_HOST || next === ADD ? next : undefined;
          setExtra(picked);
          navigate(next === THIS_MAC || picked ? THIS_MAC_PATH : `/agents/hosts/${next}`);
        }}
        panelClass="flex-1 min-h-0 flex flex-col"
      >
        {at === THIS_MAC ? (
          !isOwn && <ThisMacPlace />
        ) : (
          <div className={`${homeLook} px-6! flex-1 overflow-y-auto [&_.agents-crumbs]:hidden`}>
            {at === ADD ? (
              <>
                <AnotherMac />
                <SetUpServer />
              </>
            ) : at === NO_HOST ? <LooseSessions loose={loose} unread={looseUnread} /> : <HostPage key={at} id={at} />}
          </div>
        )}
      </Tabs>
      <ReadError error={error} code={code} className="mx-6" />
    </div>
  );
}
const THIS_MAC = "this";
const NO_HOST = "none";
const ADD = "add";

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

const presenceOf = (h: AgentbaseHostView): string => (h.online ? "Online" : h.refused ? "Needs an update" : h.lastSeen ? `Offline since ${shortDayTime(h.lastSeen)}` : "Offline");

/**
 * The person's Agentbase hosts: machines of theirs that run coding agents for them. A host's page starts one, and lists
 * its sessions. Under them, the live sessions on no host: put back from Trash, or made for an agent that connects by itself.
 */
function HostList() {
  const { now, error, code } = useHostsAndSessions();
  const hosts = now?.hosts;
  const placed = placements(hosts);
  const loose = now ? now.sessions.filter((v) => !placed.has(v.id)) : [];
  const looseUnread = now ? now.unread.filter((u) => !placed.has(u)) : [];
  // How to add a computer, above the hosts.
  const [adding, setAdding] = useState(false);
  const mac = useMacApp();
  return (
    <>
      <AgentsHead>
        <h1>Agents</h1>
        <p className={agentsHint}>
          Your hosts are machines of yours that run coding agents for you. Open one to start an agent there; follow and message it here, and open files and connections in its session: they are its tools, and their events reach it.
          {hosts && hosts.length > 0 && !adding && (now?.mayAdd || (!altoDesktop() && mac)) && (
            <>
              {" "}
              {now?.mayAdd ? (
                <button className={linkButton} onClick={() => setAdding(true)}>
                  Add a computer
                </button>
              ) : (
                <Link className={linkButton} to={MAC_PAGE}>
                  Get Alto for Mac
                </Link>
              )}
            </>
          )}
        </p>
      </AgentsHead>
      {hosts && (hosts.length === 0 || adding) && <GetMacApp mayAdd={now?.mayAdd} />}
      {hosts && (hosts.length === 0 || adding) && now?.mayAdd && <SetUpServer />}
      {hosts && hosts.length > 0 && (
        <ul className={agentsList}>
          {hosts.map((h) => {
            const running = h.sessions.filter((s) => s.state !== "ended" && (s.state !== "error" || !!s.waits)).length;
            return (
              <li key={h.id}>
                <Link className={agentsRow} to={`/agents/hosts/${h.id}`}>
                  <span className={h.online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-hidden />
                  <span className={agentsRowName}><Name>{h.name}</Name></span>
                  <span className={agentsRowMeta}>
                    {presenceOf(h)}
                    {running ? ` · ${running} running` : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <ReadError error={error} code={code} />
      {loose.length + looseUnread.length > 0 && <LooseSessions loose={loose} unread={looseUnread} />}
    </>
  );
}

/** The live sessions on no host: put back from Trash, or made for an agent that connects by itself. */
function LooseSessions({ loose, unread: looseUnread }: { loose: Awaited<ReturnType<typeof listSessions>>["sessions"]; unread: string[] }) {
  return (
    <>
      <h2 className={`${agentsSection} mb-0!`}>Sessions on no host</h2>
      <p className={agentsHint}>You put these back from Trash, or an agent connects to them by itself. End one you no longer need.</p>
      <ul className={agentsList}>
        {loose.map((v) => {
          const connected = v.unread ? 0 : v.agents.filter((a) => a.connected).length;
          return (
            <li key={v.id}>
              <Link className={agentsRow} to={`/agents/${v.id}`}>
                <span className={agentsRowName}><Name>{v.name}</Name></span>
                <span className={agentsRowMeta}>
                  {v.unread ? UNREAD : connected === 0 ? "No agents connected" : `${connected} ${connected === 1 ? "agent" : "agents"} connected`} · started {shortDayTime(v.at)}
                  {v.pair && ` · goes with one on ${v.pair.host}`}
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
  const goFromHere = useGoFromHere();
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
          <h1><Name>{h.name}</Name></h1>
          <button
            className={`${ghostButton} agents-item-action flex-none can-hover:[.agents-item_&]:opacity-0 can-hover:[.agents-item:is(:hover,_:focus-within)_&]:opacity-100 max-md:ml-auto`}
            onClick={() => {
              if (confirm(`Remove ${h.name} from your hosts? Its daemon stops connecting; agents running there keep running until stopped there.`))
                void removeHost(h.id).then(() => goFromHere("/agents"), (e: Error) => setError(e.message));
            }}
          >
            Remove
          </button>
        </div>
        <p className={agentsStatus}>
          <span className={h.online ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-hidden />
          {presenceOf(h)}
          {agents.map((p) => ` · ${PROVIDER_NAMES[p.kind] ?? p.kind} ${p.installed ? (p.version ?? "") : "not installed"}`).join("")}
        </p>
      </AgentsHead>
      {error && <p className={agentsError} role="alert">{error}</p>}
      {h.online ? <StartOnHost host={h} go={goFromHere} /> : <p className={agentsEmpty}>{h.refused ? tooOld(h) : `Open ${appsOn(h)} on ${h.name} to start an agent here.`}</p>}
      <h2 className={agentsSection}>Sessions</h2>
      {sessions && here.length === 0 && <p className={agentsEmpty}>None running.</p>}
      {here.length > 0 && (
        <ul className={agentsList}>
          {here.map(({ hs, v, unread }) => (
            <li key={hs.id}>
              <Link className={agentsRow} to={`/agents/${hs.id}`}>
                <span className={agentsRowName}>{v ? <Name>{v.name}</Name> : UNNAMED}</span>
                <span className={hs.waits || hs.state === "error" ? `${agentsRowMeta} whitespace-normal! wrap-anywhere` : agentsRowMeta}>
                  {`${PROVIDER_NAMES[hs.provider] ?? hs.provider}: ${stateOn(h, hs)}`} · started {shortDayTime(v?.at ?? hs.at)}
                  {unread ? ` · ${UNREAD}` : ""}
                  {hs.error && !hs.waits ? ` · ${hs.error}` : ""}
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

/** Beside every code that is typed on a computer. */
const CODE_WARNING = "Take it only from this page: never type a code that an app, a message or somebody else gives you.";

/**
 * This browser's own code after what it is for (`lead`), and what to do with it on a computer: the whole line to run in a
 * terminal, or where to type it (`where`, when not in the usual place). Nobody ever has to read it off the computer.
 * `children`: what comes of it.
 */
function OwnCode({ host, lead, where, shown, children }: { host: AgentbaseHostView; lead: string; where?: string; shown: string; children?: ReactNode }) {
  const line = addLine(host.hello, shown);
  return (
    <>
      <p className="m-0">{lead} {line ? "Run this in a terminal on that host:" : (where ?? `${WHERE_TO_ADD}, and type this code:`)}</p>
      <p className={`my-1 font-mono ${line ? "select-all [overflow-wrap:anywhere]" : "select-text text-[length:18px]"}`}>{line ?? shown}</p>
      <p className="m-0 text-muted-foreground">{children} {CODE_WARNING}</p>
    </>
  );
}

/**
 * This browser, set up to start agents on a computer that has each start confirmed on the device it comes from: first
 * the passkey, then its code for that computer, which is made of both. For one that is on the list and whose starts are
 * asked about there all the same: its code too, with which to change that. Nothing once its starts need no yes there.
 * `why`: what doesn't work until then. It never has the computer's name, which is anyone's words, next to a code.
 */
function SetUpBrowser({ host, why }: { host: AgentbaseHostView; why: string }) {
  const [own, setOwn] = useState<ThisDevice>();
  /** Whether its own code is enough: this browser can't confirm by itself, or the person says so. */
  const [without, setWithout] = useState<boolean>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const say = (e: Error) => setError(e.message);
  useEffect(() => void thisDevice().then(setOwn, say), []);
  useEffect(() => {
    void maySetUp().then((may) => setWithout(!may));
  }, []);
  const starts = own && startsOf(host.hello, own);
  const offers = !own?.code && !without;
  const code = starts && starts !== "ready" && without !== undefined && !offers ? own?.shown : undefined;
  // the computer is told of what the code shown here is made of, so that it finds it when it is typed there
  useEffect(() => {
    if (code) void tellHosts().catch(say);
  }, [code]);
  if (!own) return error ? <p className={agentsError} role="alert">{error}</p> : null;
  if (!starts || starts === "ready" || without === undefined) return null;
  const setUp = () => {
    setBusy(true);
    setError(undefined);
    void makePasskey()
      .then(setOwn, say)
      .finally(() => setBusy(false));
  };
  /** What to do about it, for each way its starts still ask there. */
  const next: Record<typeof starts, () => ReactNode> = {
    listed: () => (
      <OwnCode
        host={host}
        lead="This browser is on that host's list, and each of its starts is asked about there. You can change that."
        where="In Alto's app on that host, open Agents from Settings. Under Devices, use the switch of the one with exactly this code:"
        shown={own.shown}
      />
    ),
    new: () => (
      <OwnCode host={host} lead={why} shown={own.shown}>
        {own.code
          ? "Then you confirm each start here, with Face ID, Touch ID or this device's password."
          : "Without a confirmation here, that host asks you there about each start, unless you choose otherwise as you add it."}
      </OwnCode>
    ),
  };
  return (
    <div className="my-3 text-ui" role="status">
      {offers ? (
        <>
          <p className="m-0">{why} Set it up once: you then confirm each start here, with Face ID, Touch ID or this device's password.</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button type="button" disabled={busy} onClick={setUp}>Set up this browser</Button>
            <button type="button" disabled={busy} className={linkButton} onClick={() => setWithout(true)}>
              This device can't do that
            </button>
          </div>
        </>
      ) : (
        next[starts]()
      )}
      {error && <p className={agentsError} role="alert">{error}</p>}
    </div>
  );
}

/**
 * While a start waits for a yes on a computer that asks about browsers it doesn't know: the code of the browser that
 * made it, to compare with the one the computer shows. Another browser's start isn't told by this one's code. The
 * computer's name isn't said here: it is anyone's words, and never stands next to a code.
 */
function CodeToCompare({ id, host }: { id: string; host: AgentbaseHostView }) {
  const [code, setCode] = useState<{ kid: string; shown: string } | "none">();
  useEffect(() => {
    let dead = false;
    void deviceCode().then(
      (own) => !dead && setCode(own),
      () => !dead && setCode("none"),
    );
    return () => void (dead = true);
  }, []);
  if (!isStartedHere(id))
    return <p className="mt-3 mb-0 text-ui">Another browser or phone started this. If that host shows a code, say yes only if Alto's page there shows the same one.</p>;
  if (code === "none") return <p className="mt-3 mb-0 text-ui">This browser's code can't be shown, so say no on that host.</p>;
  if (!code || host.hello?.devices?.includes(code.kid)) return null;
  return (
    <div className="mt-3 text-ui">
      <p className="m-0 text-muted-foreground">This browser's code</p>
      <p className="mt-0.5 mb-1 font-mono text-[length:18px] select-text">{code.shown}</p>
      <p className="m-0">Say yes only if the question shows the same code.</p>
      {!host.hello?.added &&
        (addLine(host.hello, code.shown) ? (
          <div className="mt-2">
            <OwnCode host={host} lead="A yes is for this start alone." shown={code.shown}>Then this browser starts agents in the folders you allowed there without asking.</OwnCode>
          </div>
        ) : (
          <p className="mt-1 mb-0 text-muted-foreground">A yes is for this start alone. {WHERE_TO_ADD}, and type this code: then this browser starts agents in the folders you allowed there without asking. {CODE_WARNING}</p>
        ))}
    </div>
  );
}

/** Starts an agent on the host (Claude Code, or another it runs, picked here), in a folder of its own there unless one is named, with a first message. */
function StartOnHost({ host, go }: { host: AgentbaseHostView; go: (to: string) => void }) {
  const person = useWriter();
  const key = draftKey(person, host.id);
  const [draft, setDraft] = useKept(key, { prompt: "", folder: "" });
  const { prompt, folder } = draft;
  const [picked, setPicked] = useState("claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const runs = Object.keys(PROVIDER_NAMES).filter((kind) => !cantStart(host, { provider: kind }));
  const provider = runs.includes(picked) ? picked : (runs[0] ?? "claude");
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Counts the passkeys made anew here, for one that is gone from the device: its code is shown to type on the computer. */
  const [anew, setAnew] = useState(0);
  const setUpAnew = () =>
    void makePasskey().then(
      () => {
        setError(undefined);
        setAnew(anew + 1);
      },
      (e: Error) => setError(e.message),
    );
  const start = async (asksThere = false) => {
    setBusy(true);
    setError(undefined);
    setUnconfirmed(false);
    // It may start from here on, so whoever comes back to this page doesn't find it to start again: kept again once Alto refused it.
    if (key) forgetKept(key, draft);
    try {
      const s = await startOnHost({ host: host.id, known: host, asksThere, provider, prompt, ...(folder.trim() ? { folder: folder.trim() } : {}) });
      go(`/agents/${s.id}`);
    } catch (err) {
      const mayRun = err instanceof SessionError && ["try-again", "exists"].includes(err.code);
      if (key && !mayRun && personNow() === person && !signOutUnderWay()) keepAgain(key, draft);
      setError((err as Error).message);
      setUnconfirmed(err instanceof NotConfirmed);
      setBusy(false);
    }
  };
  return (
    <form
      className={agentsStart}
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <SetUpBrowser key={anew} host={host} why="Each start from this browser is asked about on that host." />
      <textarea aria-label="First message" placeholder="What should the agent do?" value={prompt} readOnly={!key || busy} required rows={3} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
      <div className={agentsNew}>
        <input aria-label="Folder" placeholder={newFolderIn(host)} value={folder} readOnly={!key || busy} onChange={(e) => setDraft({ ...draft, folder: e.target.value })} />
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
      {error && (
        <p className={`${agentsError} whitespace-pre-line`} role="alert">
          {error}{" "}
          {unconfirmed && (
            <>
              <button type="button" disabled={busy || !prompt.trim()} className={linkButton} onClick={() => void start(true)}>
                Ask on {host.name} instead
              </button>
              , or{" "}
              <button type="button" disabled={busy} className={linkButton} onClick={setUpAnew}>
                set this browser up again
              </button>
            </>
          )}
        </p>
      )}
    </form>
  );
}

function SessionPage({ id, where }: { id: string; where: Where }) {
  const [s, setS] = useState<AgentSessionView>();
  /** The session as a change answered it, which doesn't say whether it has its agent's log (`trace`): that stays so. */
  const show = (v: AgentSessionView) => (changes.current++, setS((was) => ({ ...(was?.trace ? { trace: true as const } : {}), ...v })));
  /** How many changes were shown: a read from before one would put back what it changed. */
  const changes = useRef(0);
  const [error, setError] = useState<string>();
  /** Why it couldn't be read just now: gone once it is, and never in place of what a press came to (`error`). */
  const [readError, setReadError] = useState<string>();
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
  /** `ids`: what the person picked, which its agent's computer is told, signed. */
  const openWith = (f: () => Promise<AgentSessionView>, picked: Picked) => {
    setOpening(false);
    setFileError(undefined);
    void f()
      .then(async (v) => {
        show(v);
        // After what its computer is still being told: a file closed and opened again is open.
        if (agentOn) await told(id).then(() => signOpened(agentOn, v, picked));
      })
      .catch((e: Error) => setFileError(e.message));
  };
  /** The files ticked beside `lw`, each on its own server; then this session as it is with them. */
  const openTicked = async (v: AgentSessionView, lw: string, beside: Beside[], offered: Beside[], joins?: string, access?: ToolAccess): Promise<AgentSessionView> => {
    if (!beside.length) return rememberBeside(user, lw, offered, []), v;
    const { opened, failed } = await openBeside({ where, session: v }, lw, beside.map(({ file, role }) => ({ app: file.app.did, lw: file.id, name: nameOf(file), role, access })), joins);
    rememberBeside(user, lw, offered, opened);
    if (failed.length) setFileError(failed.join(" "));
    again();
    return getSession(where, id);
  };
  /** The session on another of the person's servers that goes with this one, whose files are in the same list. */
  const { other, mine, whole, error: otherError, again } = useOther(s && { where, session: s });
  const close = (at: Placed, file: SessionFile) => {
    setFileError(undefined);
    return act(async () => {
      const done = await closeFile(at.where, at.session.id, file, at.as);
      if (done.left.length) setFileError(done.left.join(" "));
      again();
      if (done.no) throw done.no;
      return at.where === where ? done.session : getSession(where, id);
    });
  };
  const account = useAccount();
  const user = account.status === "signed-in" ? account.user.id : "";
  const goFromHere = useGoFromHere();
  const { now: agentbase } = useRead(listHosts, (hosts) => placements(hosts).get(id)?.session.state === "starting");
  const onHost = where ? undefined : placements(agentbase).get(id);
  const agentOn = onHost && { id, host: onHost.host.id };
  useEffect(() => {
    let dead = false;
    // The session (with its log's count) and, while the log is open, its rows refresh together.
    const load = () => {
      const before = changes.current;
      void getSession(where, id).then((v) => !dead && (before === changes.current && setS(v), setHostOut(undefined), setReadError(undefined)), (e: Error) => !dead && ((e as { code?: string }).code === SIGN_IN_ENDED ? setHostOut(where) : setReadError(e.message)));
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
  if (!s) return <AgentsHead>{hostOut ? <SignedOutHost host={hostOut} /> : (error ?? readError) ? <p className={agentsError} role="alert">{error ?? readError}</p> : null}</AgentsHead>;
  const ended = s.ended !== undefined;
  const reader = readerOf(s);
  const connected = s.agents.filter((a) => a.connected).length;
  /** Alto Cloud's sessions open files, and a host's that says so opens the host's own. */
  const opensFiles = !where || s.opensFiles === true;
  /** An ended session of Alto's cloud is in Trash. A personal host keeps its own, which don't come back. */
  const inTrash = ended && !where;
  /** Its agent ran on a host, or does: its transcript is here. */
  const traced = !!onHost || (!where && s.trace === true);
  const status = inTrash
    ? `Ended ${shortDayTime(s.ended!)}${s.why ? `: ${endedWhy(s.why)}` : ""}. In Trash until ${shortDayTime(purgeAt(s.trashed ?? Date.now()))}, then deleted for good.`
    : ended
      ? `Ended ${shortDayTime(s.ended!)}. Start a new session to connect again.`
      : `${connected === 0 ? "No agents connected" : `${connected} ${connected === 1 ? "agent" : "agents"} connected`} · started ${shortDayTime(s.at)}${where ? ` · on ${where}` : ""}`;
  /** Its agent, which its computer couldn't be told to stop: it has none of the session's files any more. */
  const unstopped =
    s.stop === "trying"
      ? "Alto couldn't tell the host to stop this session's agent yet, and keeps trying for some hours. The agent can't use anything of this session any more."
      : s.stop === "failed"
        ? "Alto couldn't tell the host to stop this session's agent, and gave up. The agent can't use anything of this session any more, but it may still run: stop it on that host."
        : undefined;
  const end = () => {
    const stops = onHost ? `Its agent on ${onHost.host.name} stops.` : "Every agent is disconnected.";
    const then = where ? "This can't be undone." : "The session is in Trash for 30 days, then deleted for good.";
    void act(async () => {
      // As the page has read it: the question, and this session's end, wait for no other server.
      const both = !s.pair || (other === null && !otherError)
        ? ""
        : otherError
          ? `Its part ${inPlace(s.pair.host)} may go on, with what is open there: ${noAnswer(otherError)} Alto tries to end it too, and says so if it can't. `
          : `Its part ${inPlace(s.pair.host)} ends too${where || s.pair.host === CLOUD ? "" : " and can't be put back"}. `;
      if (!confirm(`End ${quotedName(s.name, 80)}? ${stops} ${both}${then}`)) return;
      await endBoth({ where, session: s });
      dropCloudTreeCache();
      goFromHere("/agents");
    });
  };
  const putBack = () => void act(async () => (await restoreSession(id), dropCloudTreeCache(), getSession(where, id)));
  const purge = () => {
    const { title, text } = goesForGood([{ title: quotedName(s.name, 80), session: true, onHost: traced }]);
    if (confirm(`${title} ${text}`)) void act(async () => (await purgeSession(id, s.trashed, { pressed: true }), dropCloudTreeCache(), goFromHere("/agents")));
  };
  /** What is open in this session and the one that goes with it. */
  const inBoth = [...(mine ?? s).files, ...(other?.session.files ?? [])];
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
        {!ended && opensFiles && opening === "file" && <OpenFile where={where} logins={s.logins} onCancel={() => setOpening(false)} onOpen={(file, beside, offered, joins) => openWith(() => openInSession(where, id, file).then((v) => openTicked(v, file.lw, beside, offered, joins, file.access)), { [file.lw]: file.name, ...namesOf(beside) })} session={s} other={other} shut={otherError?.code === OTHER_ACCOUNT ? s.pair?.host : undefined} />}
        {!ended && opening === "connection" && <OpenConnection where={where} toolAccess={s.toolAccess} onCancel={() => setOpening(false)} onOpen={(connection, alias, name, access) => openWith(() => openConnection(where, id, connection, alias, access), { [connection]: name })} />}
        {s.files.length === 0 && !other?.session.files.length ? (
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
            {(mine ?? s).files.map((f) => (
              <OpenRow key={f.alias} session={s} f={f} app={apps.get(f.app)} ended={ended} everywhere={f.kind === "connection" ? where : undefined} conns={f.kind ? conns : undefined} onRenewed={() => (setConnsRead((n) => n + 1), void act(() => setSwitches(where, id, f.alias, { refresh: true })))} onClose={() => close({ where, session: mine ?? s }, f)} onSwitch={(sw) => act(() => setSwitches(where, id, f.alias, sw))} onUnsubscribe={(event) => act(() => unsubscribe(where, id, event))} from={openedWith(f, inBoth, whole && !ended)} place={other ? inPlace(where) : undefined}>
                {f.lists && !ended && <NotOpenBeside where={where} f={f} session={s} other={other} onOpen={(beside, offered, joins, access) => openWith(() => openTicked(s, f.lw, beside, offered, joins, access), namesOf(beside))} />}
              </OpenRow>
            ))}
            {other?.session.files.map((f) => (
              <OpenRow key={`${other.session.id} ${f.alias}`} session={other.session} f={f} app={apps.get(f.app)} ended={ended} everywhere={f.kind === "connection" ? other.where : undefined} onRenewed={again} onClose={() => close(other, f)} onSwitch={(sw) => act(async () => (await setSwitches(other.where, other.session.id, f.alias, sw, other.as), again()))} onUnsubscribe={(event) => act(async () => (await unsubscribe(other.where, other.session.id, event, other.as), again()))} from={openedWith(f, inBoth, whole && !ended)} place={inPlace(other.where)} />
            ))}
          </ul>
        )}
        {fileError && (
          <p className={agentsError} role="alert">
            {fileError}
          </p>
        )}
        {agentOn && !ended && <RefusedOpens on={agentOn} host={onHost!.host} files={s.files} />}
        {other && !ended && !other.session.agents.some((a) => a.connected) && (
          <p className={agentsHint} data-other>
            No agent is connected {inPlace(other.where)} yet, so none can use what is open there. <Link className="text-inherit" to={sessionPath(other)}>Connect one</Link>
          </p>
        )}
        {otherError && !ended && (otherError.code === SIGN_IN_ENDED && s.pair ? <SignedOutHost host={s.pair.host} /> : <p className={agentsError} role="alert">What is open {inPlace(s.pair!.host)} can't be read right now: {whyNot(otherError)}</p>)}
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
                        {shortDayTime(c.at)} · {c.by.name} · {c.ms} ms
                      </span>
                    </div>
                    <pre translate="no" className="agents-log-detail mt-0 mr-0 mb-2 ml-4 py-1 px-2 rounded-sm bg-muted text-caption whitespace-pre-wrap wrap-anywhere">{c.detail}</pre>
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
            <div className="agents-rename [&_input]:w-full [&_input]:mt-2 [&_input]:mx-0 [&_input]:mb-1 [&_input]:py-0.5 [&_input]:px-2 [&_input]:border [&_input]:border-input-line [&_input]:rounded-sm [&_input]:bg-transparent [&_input]:text-inherit [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:text-[length:22px] [&_input]:font-book">
              <NameField aria-label="Session name" name={s.name} maxLength={80} onClose={() => setRenaming(false)} onName={(name) => void act(() => renameSession(where, id, name))} />
            </div>
          ) : (
            <h1>
              {ended ? (
                <Name>{s.name}</Name>
              ) : (
                <button className="agents-name inline-flex items-center gap-2 max-w-full p-0 border-0 [background:none] text-inherit [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-start wrap-anywhere cursor-text [&.agents-name]:[&_svg]:flex-none [&_svg]:text-muted-foreground [&_svg]:opacity-0 [&_svg]:[transition:opacity_120ms] [&:is(:hover,_:focus-visible)_svg]:opacity-100" title="Rename" onClick={() => setRenaming(true)}>
                  <Name>{s.name}</Name>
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
                  {/* The top bar's pinned agents: sessions in Alto's cloud, whose files
                     open from an app's tab. */}
                  {!where && (
                    <PinItem to="top bar" pinned={s.pinned !== undefined} onChange={(on) => void act(async () => (await pin(id, on), getSession(where, id)))} />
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
            <span className={onHost.session.waits ? agentsDot : onHost.session.state === "working" || onHost.session.state === "idle" ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : onHost.session.state === "error" ? `${agentsDotLook2} agents-dot-bad bg-destructive` : agentsDot} aria-hidden />
            <span>
              {`${PROVIDER_NAMES[onHost.session.provider] ?? onHost.session.provider} on `}
              <Link className="agents-host-link text-inherit" to={`/agents/hosts/${onHost.host.id}`}>
                <Name>{onHost.host.name}</Name>
              </Link>
              {`${onHost.host.online ? "" : " (offline)"}${[onHost.session.model, onHost.session.effort && `${onHost.session.effort} effort`].filter(Boolean).map((x) => `, ${x}`).join("")}: ${stateOn(onHost.host, onHost.session)} · started ${shortDayTime(s.at)}`}
            </span>
          </p>
        ) : (
          <p className={agentsStatus}>
            {!ended && <span className={connected ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-hidden />}
            {status}
          </p>
        )}
        {!ended && s.startedBy?.conversation && (
          <p className="mt-1 mb-0 text-muted-foreground text-[length:12px]">
            {reader ? (
              <>
                The app of <QuotedName max={80}>{reader.name}</QuotedName> can read this conversation{s.startedBy.writes ? ", write to the agent and stop its turns" : " and stop the agent’s turns"} while that file is open here. Closed and added back, it can read all of it again.
              </>
            ) : (
              "The app that started this agent can’t read this conversation while its file is closed here. Add the file back, and it can read all of it again."
            )}
          </p>
        )}
        {unstopped && (
          <p className={`${agentsError} mt-1 mb-0`} role="alert">
            {unstopped}{" "}
            {s.stop === "failed" && (
              // Ending an ended session tells its computer to stop its agent again.
              <button type="button" className={linkButton} onClick={() => void act(async () => (await endSession(where, id), getSession(where, id)))}>
                Try again
              </button>
            )}
          </p>
        )}
        {onHost && !ended && onHost.session.waits === true && onHost.host.online && onHost.host.hello?.asks === "terminal" && (
          <p className="mt-1 mb-0 text-muted-foreground text-[length:12px]">
            In a terminal there: <code className="font-mono">alto-agent-host starts</code>
          </p>
        )}
        {onHost && !ended && onHost.session.waits === true && onHost.host.online && onHost.host.hello?.asksNew && (
          <>
            <CodeToCompare id={id} host={onHost.host} />
            {isStartedHere(id) && <SetUpBrowser host={onHost.host} why={yesLetsWrite(onHost.host.hello, id) ? "A yes is for this agent alone, which this browser may then write to." : "A yes there is for this start alone."} />}
          </>
        )}
        {inTrash && (
          <div className="agents-trashed flex flex-wrap gap-2 mt-3">
            <Button onClick={putBack}>Put back</Button>
            <Button className="secondary" onClick={purge}>Delete forever…</Button>
          </div>
        )}
      </AgentsHead>
      {hostOut ? <SignedOutHost host={hostOut} /> : (error ?? readError) && <p className={agentsError} role="alert">{error ?? readError}</p>}
      {traced && (
        <Tabs label="Session" items={SESSION_TABS} value={tab} onChange={setTab}>
          {tab === "transcript" ? (
        <section className={agentsBlock} aria-label="Transcript">
          {onHost?.session.error && !onHost.session.waits && <p className={agentsError}>{onHost.session.error}</p>}
          <Suspense fallback={<p className={agentsEmpty}>Loading…</p>}>
            <AgentTranscript id={id} />
          </Suspense>
          {onHost && !ended && <OutOfReach s={s} other={other} />}
          {onHost && !ended && <SignedComposer on={{ id, host: onHost.host.id }} host={onHost.host} session={onHost.session} />}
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
          {s.agents.length === 1 && <p className={agentsHint}>{where ? "To connect another agent, disconnect this one first." : "To connect another agent, choose Take over when you sign in or disconnect this one first."}</p>}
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
          <h2 id="agents">{s.agents.length > 1 ? "Agents" : "Agent"}</h2>
          {s.agents.length > 1 && <p className={agentsHint}>New sessions have one agent. Disconnect those you don't need.</p>}
          {s.agents.length === 0 ? (
            <p className={agentsEmpty}>{where ? "None connected yet. Connect your agent's machine with the command above." : "None connected yet. Add the MCP URL to your agent."}</p>
          ) : (
            <ul className={agentsRows}>
              {s.agents.map((a) => (
                <li key={a.id} className={agentsItem}>
                  <div className={agentsItemMain}>
                    <span className={a.connected ? `${agentsDot} on [&.agents-dot]:bg-[#22a06b]` : agentsDot} aria-label={a.connected ? "Connected" : "Not connected"} />
                    <span className={agentsItemName}><Name>{a.login?.agent ?? a.name}</Name></span>
                    <span className={agentsItemMeta}>
                      {a.login ? `${loginOf(a.login)} · ` : a.device ? `${a.device} · ` : ""}
                      {a.connected ? "Connected now" : a.used ? `Last seen ${shortDayTime(a.used)}` : `Allowed ${shortDayTime(a.at)}`}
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
const loginOf = (l: SessionLogin) => [l.device, l.at && `signed in ${shortDayTime(l.at)}`].filter(Boolean).join(" · ");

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
    if (confirm(`Take ${l.agent} off ${quotedName(s.name, 80)}? Its agents here are disconnected.`)) void act(() => setSessionLogin(where, s.id, l.id, false));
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
            {others.length > 0 && <MenuWords>Everyone in this session acts under the name you gave it in your inboxes.</MenuWords>}
            {others.map((l) => (
              <MenuItem key={l.id} onClick={() => (setAdding(false), void act(() => setSessionLogin(where, s.id, l.id, true)))}>
                {l.agent} · {loginOf(l)}
              </MenuItem>
            ))}
            {others.length === 0 && (
              <MenuWords>{all ? `No other sign-in on ${where}. Sign in on the agent's host first: alto session login --host ${where}` : error ? `Alto couldn't read the sign-ins on ${where}. Open this again to retry.` : "Loading…"}</MenuWords>
            )}
          </Menu>
        )}
      </div>
      <p className={agentsEmpty}>
        These sign-ins on {where} can connect an agent to this session, open and close connections in it, and read its log.{s.opensFiles && " They use the files you open here, and can close one you set no limits on."}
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
 * What a host session's agent can't hear or use: its computer is connected to this session alone, not to the one that
 * goes with it (`other`; undefined: not read) on another server.
 */
function OutOfReach({ s, other }: { s: AgentSessionView; other: Placed | null | undefined }) {
  if (!s.pair || other === null) return null;
  const names = other ? other.session.files.map((f) => f.name) : ["what is open"];
  if (!names.length) return null;
  return (
    <p className={agentsHint} data-away>
      It can't hear or use {names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ")} {inPlace(s.pair.host)}: its computer is connected to Alto's cloud only.
    </p>
  );
}

/** Whose words are kept. While their sign-in can't be read, they are still who they were. */
function useWriter() {
  const account = useAccount();
  const [known, setKnown] = useState<string>();
  const person = account.status === "signed-in" ? account.user.id : account.status === "signed-out" ? undefined : known;
  if (person !== known) setKnown(person);
  return person;
}

/**
 * What the person writes to a session's agent, kept in this browser until it is sent. `readOnly`: nobody is known yet,
 * or any more, so nothing typed could be kept. `field`, `sending`: as `useSentWords` says.
 */
function useWords(session: string) {
  const key = draftKey(useWriter(), session);
  const [text, setText] = useKept(key, "");
  const { field, sending } = useSentWords<HTMLTextAreaElement>(text, setText, (left, was) => {
    // Also where the page has gone elsewhere. What another window wrote since stays, and once signed out nothing is kept again.
    if (key && forgetKept(key, was)) keepAgain(key, left);
    setText(left, false);
  });
  return { text, field, sending, readOnly: key === undefined };
}

/** What became of a message, for the person. Alto passes the answer on, and could say so of one it kept. */
const fateOf = (s: Sent): string => {
  const no = refusalOf(s);
  if (no) return `${no.by === "alto" ? "Not taken" : "Alto says not taken"}: ${no.why}`;
  if (!s.answer) return s.error ? `Not sent yet, Alto tries again: ${s.error}` : "Sent";
  return s.answer.state === "received" ? "Alto says received" : "Waits for one before it";
};
/**
 * The files the person opened whose signed name the agent's computer didn't take: the agent can use them, and hears of
 * them without their name. Each with why, and a way to sign it anew.
 */
function RefusedOpens({ on, host, files }: { on: { id: string; host: string }; host: AgentbaseHostView; files: readonly SessionFile[] }) {
  const [sent, setSent] = useState<Sent[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const look = () => void lookAtCommands(on.id, on.host).then(setSent, (e: Error) => setError(e.message));
  useEffect(() => {
    look();
    const t = setInterval(() => document.visibilityState === "visible" && look(), LOOK_MS);
    return () => clearInterval(t);
  }, [on.id, on.host]);
  const refused = refusedOpens(sent).filter((s) => files.some((f) => (f.connection ?? f.lw) === s.own.file.id));
  if (!refused.length && !error) return null;
  return (
    <div className={agentsError} role="alert">
      {refused.map((s) => (
        <p key={s.command} className="m-0">
          {nameRefused(s, host.name)} The agent can use the file, but hears of it without its name.{" "}
          {s.answer?.state === "refused" && s.answer.why.code === "unlisted" && `First add this browser there: Transcript shows its code. `}
          <button
            type="button"
            className={linkButton}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void sendCommand(on.id, on.host, s.own)
                .then(() => dropCommand(on.id, s.command))
                .catch((e: Error) => setError(e.message))
                .finally(() => (setBusy(false), look()));
            }}
          >
            Send it again
          </button>
        </p>
      ))}
      {error}
    </div>
  );
}

/** The files ticked beside another, by the names shown there. */
const namesOf = (beside: readonly Beside[]): Picked => Object.fromEntries(beside.map((b) => [b.file.id, nameOf(b.file)]));

const LOOK_MS = 3_000;
const HELLO_MS = 5 * 60_000;

/**
 * Words to an agent on a computer that takes only what this person's browser signed. Each of
 * the last ones says what became of it, with what the person can do.
 */
function SignedComposer({ on, host, session }: { on: { id: string; host: string }; host: AgentbaseHostView; session: HostSessionView }) {
  const { id } = on;
  const { text, field, sending, readOnly } = useWords(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<Sent[]>([]);
  const [code, setCode] = useState<{ kid: string; shown: string; key: string }>();
  const look = () => void lookAtCommands(id, on.host).then(setSent, (e: Error) => setError(e.message));
  useEffect(() => {
    void deviceCode().then(setCode, (e: Error) => setError(e.message));
    look();
    const t = setInterval(() => document.visibilityState === "visible" && look(), LOOK_MS);
    return () => clearInterval(t);
  }, [id]);
  const unlisted = code !== undefined && host.hello?.devices !== undefined && !host.hello.devices.includes(code.kid) && session.writer !== code.key;
  const comes = unlisted && session.waits === true && yesLetsWrite(host.hello, id);
  // until its code is known, this browser may be one that is not on the list
  const canSend = code !== undefined && !unlisted && session.state !== "ended";
  const canMessage = canSend && session.state !== "error" && (!session.waits || session.waits === true);
  const run = async (f: () => Promise<unknown>) => {
    if (busy || !canSend) return false;
    setBusy(true);
    setError(undefined);
    const ok = await f().then(
      () => true,
      (e: Error) => (setError(e.message), false),
    );
    setBusy(false);
    look();
    return ok;
  };
  const say = async (words: string) => run(async () => sendCommand(id, on.host, { event: "message", text: words, ...(session.ofConversations && session.conversation && { conversation: session.conversation }), ...(await sawOf(id)) }));
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || !canMessage || busy) return;
    const taken = sending();
    void say(text.trim()).then((ok) => (ok ? taken() : undefined));
  };
  useEffect(() => {
    if (!unlisted) return;
    // a computer that was away takes none that is older than 15 minutes
    const hello = () => void sayHello(id, on.host).catch((e: Error) => setError(e.message));
    hello();
    const t = setInterval(hello, HELLO_MS);
    return () => clearInterval(t);
  }, [unlisted, id, on.host]);
  // what was received is in the transcript: only the newest still says so
  // An app's aren't the person's: they stand in the transcript as the app's, and are never sent again from here.
  const words = sent.filter((s) => s.own.event === "message" && !s.from && !s.hidden).filter((s, i, all) => i === all.length - 1 || s.answer?.state !== "received").slice(-5);
  const newest = [...sent].reverse();
  const lost = newest.find((s) => s.answer?.state === "refused" && s.answer.why.code === "begin-again" && s.answer.value);
  const begun = lost && sent.some((s) => s.own.event === "begin again" && s.at > lost.at);
  const stuck = newest.find((s) => s.answer?.state === "waits");
  const missing = stuck?.answer?.state === "waits" ? stuck.answer.missing.filter((n: number) => !sent.some((s) => s.n === n && !isOver(s))) : [];
  return (
    <form className={`${agentsStart} agents-composer`} onSubmit={send}>
      {comes && <p className="mt-0 mb-2 text-ui text-muted-foreground" role="status">Once you said yes to its start, you can write to the agent here.</p>}
      {unlisted && !comes && (
        <div className="mb-2 text-ui" role="status">
          {host.hello?.added ? (
            <SetUpBrowser host={host} why="This browser isn't on that host's list yet, so it can't write to this agent." />
          ) : (
            <OwnCode host={host} lead="This browser isn't on that host's list yet, so it can't write to this agent. You add it once." shown={code.shown} />
          )}
          <p className="m-0 text-muted-foreground">Not there right now? Write your message all the same: it stays here, in this browser, and you can send it once the code is typed there.</p>
        </div>
      )}
      {words.length > 0 && (
        <ul className="agents-sent m-0 mb-2 p-0 list-none text-ui">
          {words.map((s) => (
            <li key={s.command} className="flex items-baseline gap-2 py-0.5">
              <span className="min-w-0 truncate">{s.own.event === "message" && s.own.text}</span>
              <span className="flex-none text-muted-foreground">{fateOf(s)}</span>
              {s.answer?.state === "refused" && (
                <button type="button" disabled={!canMessage} className={`flex-none ${linkButton}`} onClick={() => void (s.own.event === "message" && say(s.own.text).then((ok) => ok && dropCommand(id, s.command).then(look)))}>
                  Send again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {lost && !begun && lost.answer?.state === "refused" && (
        <p className="m-0 mb-2 text-ui">
          That host lost its record of what you sent.{" "}
          <button type="button" disabled={busy || !canSend} className={linkButton} onClick={() => void run(() => beginAgain(id, on.host, (lost.answer as { value: string }).value))}>
            Start over with it
          </button>
        </p>
      )}
      {missing.length > 0 && (
        <p className="m-0 mb-2 text-ui">
          {missing.length === 1 ? "A message" : `${missing.length} messages`} before this one never arrived there.{" "}
          <button type="button" disabled={busy || !canSend} className={linkButton} onClick={() => void run(() => sendCommand(id, on.host, { event: "go on", missing }))}>
            Go on without
          </button>
        </p>
      )}
      <textarea
        {...field}
        aria-label="Message to the agent"
        placeholder="Message the agent"
        readOnly={readOnly}
        rows={2}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) send(e);
        }}
      />
      <div className={agentsNew}>
        <Button icon="arrow-up-02" type="submit" disabled={busy || !canMessage || !text.trim()}>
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
  const { said, copy } = useCopy(text);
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
        aria-label={said ?? `Copy ${label}`}
        onClick={copy}
      >
        <Icon name={said === "Copied" ? "tick-02" : "copy-01"} size={14} />
        {said ?? "Copy"}
      </button>
    </div>
  );
}

const labelOf = (f: HostFile) => nameOf(f) + (f.app.name ? ` (${f.app.name})` : "");

/**
 * Opens one of the person's files in the session: the cloud's in a cloud session, a host's own in that host's (`where`),
 * which says who can use it then (`logins`).
 */
function OpenFile({ where, logins, onOpen, onCancel, session, other, shut }: { where: Where; logins?: SessionLogin[]; onOpen: (f: { app: string; lw: string; name: string; alias?: string; role?: string; access?: ToolAccess }, beside: Beside[], offered: Beside[], joins?: string) => void; onCancel: () => void; session: AgentSessionView; other?: Placed | null; shut?: string }) {
  const taken = session.files.map((f) => f.alias);
  const [files, setFiles] = useState<HostFile[]>();
  const [unread, setUnread] = useState(false);
  const [pick, setPick] = useState("");
  const [alias, setAlias] = useState("");
  const [role, setRole] = useState<"own" | "viewer">("own");
  useEffect(() => {
    if (where) void namedFilesOn(where).then(setFiles, () => setUnread(true));
    else void ownCloudTree(WHOLE).then((t) => (t.unread ? setUnread(true) : setFiles(withoutTryFiles(t.files))));
  }, [where]);
  const chosen = files?.find((f) => f.id === pick);
  const { access, choice } = useOpeningAccess(session.toolAccess);
  const name = chosen ? (chosen.title ?? chosen.name) : "";
  const account = useAccount();
  const beside = useBeside(where, chosen && { app: chosen.app.did, lw: chosen.id }, files, false, account.status === "signed-in" ? account.user.id : "", !!other, shut);
  const ticks = useTicks(beside, where, session, other, 1, pick);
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
        if (chosen) onOpen({ app: chosen.app.did, lw: chosen.id, name, access, ...(alias ? { alias } : {}), ...(role === "viewer" ? { role: "viewer" } : ticks.offered ? { role: chosen.role } : {}) }, ticks.chosen, ticks.files, ticks.joins);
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
      {choice}
      {session.toolAccess && chosen && (chosen.role === "viewer" ? !where : role === "viewer") && <span className="basis-full text-ui text-muted-foreground">{name} opens to view: only its read-only tools are available.</span>}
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
          <p className={agentsHint}>Closing {name} closes what you open with it.{!where && session.agentsOpen && " The agent in this session stops opening files by itself."}</p>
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
          {" "}They, and any you add later, can also read what agents here sent to it (the session's log) and up to 1,000 of its latest events.
        </div>
      )}
    </form>
  );
}

const sessionPath = (p: Placed) => `/agents/${p.session.id}${p.where ? `?on=${encodeURIComponent(p.where)}` : ""}`;

/** Which of the files listed beside `root` are ticked: those opened with it before, and what the person ticks. None in advance without `root`: they joined later. */
function useTicks(read: ReturnType<typeof useBeside>, where: Where, session: AgentSessionView, other: Placed | null | undefined, more: number, root?: string) {
  const [{ of, by }, setBy] = useState<{ of?: string; by: Record<string, boolean> }>({ of: root, by: {} });
  // Another file picked: what was ticked beside the one before says nothing of this one.
  if (of !== root) setBy({ of: root, by: {} });
  const open = new Set([...session.files, ...(other?.session.files ?? [])].map((f) => f.lw));
  const files = read && read !== "unread" ? read.files.filter((b) => !open.has(b.file.id)) : [];
  const chosen = files.filter((b) => (of === root ? by[b.file.id] : undefined) ?? (root !== undefined && b.known));
  return {
    files,
    offered: !!read && read !== "unread" && (files.length > 0 || read.elsewhere + read.barred > 0 || Object.keys(read.silent).length > 0),
    chosen,
    ticked: new Set(chosen.map((b) => b.file.id)),
    onTick: (id: string, on: boolean) => setBy((was) => ({ of: was.of, by: { ...was.by, [id]: on } })),
    paired: !!other,
    joins: read && read !== "unread" ? read.joins?.id : undefined,
    tooMany: session.files.length + more + chosen.filter((b) => parseLiveWorkerId(b.file.id)?.host === (where ?? CLOUD)).length > MAX_FILES,
  };
}

/** Files an open one lists that aren't open here: nothing opens by itself, the person ticks each (AgentSession.openFile). */
function NotOpenBeside({ where, f, session, other, onOpen }: { where: Where; f: SessionFile; session: AgentSessionView; other?: Placed | null; onOpen: (beside: Beside[], offered: Beside[], joins?: string, access?: ToolAccess) => void }) {
  const account = useAccount();
  const now = useBeside(where, f, undefined, true, account.status === "signed-in" ? account.user.id : "", !!other);
  /** The list as it was when the person chose to see it: a later read moves nothing under their finger. */
  const [seen, setSeen] = useState<typeof now>();
  const { access, choice } = useOpeningAccess(session.toolAccess);
  const shown = seen !== undefined;
  const read = seen ?? now;
  const ticks = useTicks(read, where, session, other, 0);
  // Until the other server says what is open there, nothing is said not to be.
  if (!read || read === "unread" || !ticks.files.length || (session.pair && other === undefined)) return null;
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
        <form onSubmit={(e) => (e.preventDefault(), setSeen(undefined), onOpen(ticks.chosen, ticks.files, ticks.joins, access))}>
          <BesideTicks read={read} where={where} {...ticks} />
          <div className="flex flex-wrap items-center gap-2">
            {choice}
            <Button type="submit" disabled={!ticks.chosen.length || ticks.tooMany}>
              {ticks.chosen.length > 1 ? `Open ${ticks.chosen.length} files` : "Open"}
            </Button>
          </div>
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

/**
 * A selection begins empty because the tools are listed as the file opens. The one choice goes to every file the form
 * opens, so it is only what the person picked: a file opened to view is kept to its reading tools by the session itself.
 */
function useOpeningAccess(supported?: true, busy = false) {
  const [access, setAccess] = useState<ToolAccess>("all");
  return {
    access: access === "all" ? undefined : access,
    choice: supported && <ToolChoice access={access} onChange={setAccess} disabled={busy} opening />,
  };
}

function ToolChoice({ access, onChange, opening, exceptions, viewing, disabled }: { access: ToolAccess; onChange: (access: ToolAccess) => void; opening?: boolean; exceptions?: boolean; viewing?: boolean; disabled?: boolean }) {
  const value = Array.isArray(access) ? "selected" : viewing ? "readOnly" : access;
  const choose = (mode: string) => {
    if (mode === "selected") onChange([]);
    else if (mode === "all" || mode === "readOnly") onChange(mode);
  };
  return (
    <>
      <select aria-label="Tool access" disabled={disabled} value={exceptions ? "exceptions" : value} onChange={(e) => choose(e.target.value)}>
        {exceptions && <option value="exceptions" disabled>{value === "readOnly" ? "Read-only with exceptions" : "Some tools off"}</option>}
        <option value="all" disabled={viewing}>All tools</option>
        <option value="readOnly">Read-only tools</option>
        <option value="selected">Selected tools</option>
      </select>
      {opening && value === "selected" && <span className="basis-full text-ui text-muted-foreground">Tools start off. Choose which to allow after opening.</span>}
    </>
  );
}

/** An open file or connection: its app, role, who opened it, its tools (switches behind the chevron) and Close. */
/** `everywhere`: the personal host a connection is on, where its limits are its own, in every session. */
function OpenRow({ session, f, app, ended, everywhere, conns, onRenewed, onClose, onSwitch, onUnsubscribe, from, place, children }: { session: AgentSessionView; f: SessionFile; app?: AppSummary; ended: boolean; everywhere?: string; conns?: SessionConnection[]; onRenewed: () => void; onClose: () => void; onSwitch: (sw: Switches) => Promise<void>; onUnsubscribe: (event: string) => Promise<void>; from?: string; place?: string; children?: ReactNode }) {
  const [tools, setTools] = useState(f.selected?.length === 0);
  const [saving, setSaving] = useState(false);
  // Disabling a control while saving drops keyboard focus. Give it back unless the person moved on.
  const focus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (saving) return;
    if (document.activeElement === document.body) focus.current?.focus({ preventScroll: true });
    focus.current = null;
  }, [saving]);
  const change = async (sw: Switches) => {
    const from = document.activeElement;
    focus.current = from instanceof HTMLElement && from.matches(":focus-visible") ? from : null;
    setSaving(true);
    try {
      await onSwitch(sw);
    } finally {
      setSaving(false);
    }
  };
  const { at, readOnly, off, selected } = f;
  const choose = (access: ToolAccess) => void change({ access, was: { at, readOnly, off, selected } });
  const exceptions = off.length > 0 && selected === undefined;
  const conn = conns?.find((c) => c.id === f.connection);
  /** The host's other connections to the same address: each has limits of its own. */
  const twins = everywhere && conns ? conns.filter((c) => c.id !== f.connection && c.url === f.url) : [];
  const signedOut = !ended && conn?.signedOut === true;
  /** The session as the file's app knows it: an app that asks which session is which shows its last characters too. */
  const [known, setKnown] = useState<string>();
  useEffect(() => {
    let dead = false;
    if (!f.kind) void (f.own ? sessionIdIn(f.app, session.id) : Promise.resolve(session.id)).then((id) => !dead && setKnown(id));
    return () => void (dead = true);
  }, [f.kind, f.own, f.app, session.id]);
  // As the session relays them (toolFilter).
  const reads = f.readOnly || f.viewing === true;
  const permits = toolFilter(f);
  const allowed = (t: string) => permits(t, f.readOnlyTools.includes(t));
  const on = f.tools.filter(allowed).length;
  const missing = selected?.filter((t) => !f.tools.includes(t)) ?? [];
  const name = f.kind ? f.name : (app?.name ?? f.name);
  return (
    <li className={agentsItem}>
      <div className={agentsItemMain}>
        <button className="agents-chevron flex-none grid place-items-center w-5 h-5 p-0 border-0 rounded-xs [background:none] text-muted-foreground [&:hover:not(:disabled)]:bg-subtle [&:hover:not(:disabled)]:text-foreground" aria-expanded={tools} aria-label={`${f.name}'s tools`} disabled={ended} onClick={() => setTools(!tools)}>
          <Icon name={tools ? "arrow-down-01" : "arrow-right-01"} size={14} />
        </button>
        <span className="agents-item-icon [--icon:24px] flex flex-none">{f.kind ? <span className={`${iconTile} ${monogramTile} agents-conn-icon [--hue:220]`}>{firstLetter(f.name)}</span> : <AppIcon name={name} icon={app?.icon} appKey={app?.key ?? f.app} />}</span>
        <span className={agentsItemName} title={f.kind ? f.url : `${f.alias} · ${f.app}`}>
          <Name>{f.name}</Name>
        </span>
        <span className="agents-chip flex-none py-px px-1.5 rounded-full bg-muted text-muted-foreground text-[length:11px] leading-[16px]">{f.kind ? "Connection" : ROLE[f.role]}</span>
        {signedOut ? (
          <span className={agentsItemMeta}>
            <SignInAgain over connection={f.connection!} where={everywhere} before={`You're signed out of ${f.name}.`} after="Signed in again." onDone={onRenewed} />
          </span>
        ) : (
          <span className={agentsItemMeta}>
            {f.kind ? hostOf(f.url ?? "") : from ?? `opened by ${f.by ?? "you"}`}{place && !signedOut ? ` · ${place}` : ""} · {on === f.tools.length && !selected ? `${on} tools` : `${on} of ${f.tools.length} tools`}{f.moreTools ? ` · its first ${f.tools.length}: it lists more` : ""}
          </span>
        )}
        {!ended && (
          <button className={`${ghostButton} ${agentsItemAction}`} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {!ended && !!f.subscriptions?.length && (
        <p className={`${agentsEmpty} flex flex-wrap items-center gap-1 ml-7 mb-2`} data-hears>
          Agent hears
          {f.subscriptions.map(({ event, onOpen }) => (
            <span key={event} className="agents-chip inline-flex items-center gap-1 ps-1.5 rounded-full bg-muted text-[length:11px] leading-[20px]">
              <code className="wrap-anywhere">{event}</code>
              {onOpen && <span className="text-muted-foreground">since it opened</span>}
              <button className="grid place-items-center w-5 h-5 max-desk:w-8 max-desk:h-8 p-0 border-0 rounded-full [background:none] text-inherit hover:text-foreground" aria-label={`Stop hearing ${event}`} title="Stop hearing this" onClick={() => void onUnsubscribe(event)}>
                <Icon name="cancel-01" size={10} />
              </button>
            </span>
          ))}
        </p>
      )}
      {children}
      {tools && !ended && (
        <div className="agents-tools flex flex-col gap-1 mt-1 mr-0 mb-2.5 ml-7 text-ui wrap-anywhere" aria-busy={saving}>
          <div className="flex flex-wrap items-center gap-2">
            {session.toolAccess ? (
              <ToolChoice access={selected ?? (readOnly ? "readOnly" : "all")} viewing={f.viewing} exceptions={exceptions} disabled={saving} onChange={choose} />
            ) : (
              <label className="flex items-center gap-2">
                <Checkbox checked={reads} disabled={saving || f.viewing} onChange={(readOnly) => void change({ readOnly })} /> Read-only tools only
              </label>
            )}
            <button className={ghostButton} disabled={saving} onClick={() => void change({ refresh: true })}>
              Read tools again
            </button>
          </div>
          {f.viewing && <p className={agentsEmpty}>Opened to view. Only read-only tools are available.</p>}
          {selected && <p className={agentsEmpty}>Only checked tools are allowed. New tools stay off.</p>}
          {session.toolAccess && exceptions && <p className={agentsEmpty}>Choosing a mode replaces your previous switches.</p>}
          {!f.tools.length && <p className={agentsEmpty}>No tools listed.</p>}
          <div>
            {[...f.tools, ...missing].map((t) => {
              const writes = !f.readOnlyTools.includes(t);
              const unavailable = missing.includes(t) || (reads && writes && selected?.includes(t));
              const locked = (session.toolAccess && !selected && !exceptions) || (reads && writes && !unavailable);
              return (
                <label key={t} className={`flex items-center gap-2 min-h-8 max-desk:min-h-11 ${locked ? "text-muted-foreground" : "cursor-pointer"}`}>
                  <Checkbox
                    checked={unavailable || allowed(t)}
                    disabled={saving || locked}
                    onChange={(on) => {
                      if (selected) choose(on ? [...selected, t] : selected.filter((x) => x !== t));
                      else void change({ off: on ? off.filter((x) => x !== t) : [...off, t], was: off });
                    }}
                  />
                  <code className="wrap-anywhere">{t}</code>
                  {(unavailable || writes) && <span className="text-muted-foreground text-caption">{unavailable ? "Unavailable" : "Writes"}</span>}
                </label>
              );
            })}
          </div>
          {!!f.toolFaults?.length && (
            <div className={agentsEmpty}>
              Some of these aren't described as MCP asks. Agents get them without the faulty parts. For {f.kind ? "the server's" : "the app's"} developer:
              <ul className="list-disc m-0 pl-5">
                {f.toolFaults.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
          <p className={agentsEmpty}>
            Agents call these as <code>{f.alias}.&lt;tool&gt;</code>
            {f.events.length && f.subscriptions ? `. Of its ${f.events.length} ${f.events.length === 1 ? "event" : "events"} the agent hears what it subscribed to, and it can subscribe again to one you end` : ""}.
          </p>
          {known && (
            <p className={agentsEmpty}>
              {f.name} knows this session by an id that ends in <code>{known.slice(-6)}</code>.
            </p>
          )}
          {conn?.auth === "oauth" && !signedOut && (
            <p className={agentsEmpty}>
              {/* Its tools are read with the new sign-in at once: that says whether it works. */}
              <SignInAgain connection={f.connection!} where={everywhere} before="If its sign-in stopped working, sign in again as the same person. It stays open and goes on where it stopped." after="Signed in again. It goes on where it stopped." onDone={onRenewed} />
            </p>
          )}
          {everywhere && (
            <p className={agentsEmpty}>
              Applies to this connection in every session.
              {twins.length > 0 && ` Not to ${twins.map((c) => quotedName(c.label)).join(", ")}, which ${twins.length === 1 ? "goes" : "go"} to the same address.`}
            </p>
          )}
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
function OpenConnection({ where, toolAccess, onOpen, onCancel }: { where: Where; toolAccess?: true; onOpen: (connection: string, alias: string | undefined, name: string, access?: ToolAccess) => void; onCancel: () => void }) {
  const [mine, setMine] = useState<SessionConnection[]>();
  const [pick, setPick] = useState("");
  const chosen = mine?.find((c) => c.id === pick);
  const [alias, setAlias] = useState("");
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [probe, setProbe] = useState<{ oauth: boolean; signIn?: string }>();
  const [busy, setBusy] = useState(false);
  const { access, choice } = useOpeningAccess(toolAccess, busy);
  const [error, setError] = useState<string>();
  useEffect(() => {
    // A host session opens the host's own connections; a cloud session, the Alto account's for agent sessions.
    if (where) void hostConnections(where).then((c) => setMine(c), (e: Error) => (setMine([]), setError(e.message)));
    else void loadCloudConnections(true).then((c) => (c || setError("Alto can't read your connections right now. Open this again to retry."), setMine((c?.custom ?? []).filter((x) => x.app === SESSION_APP))));
  }, [where]);
  const signIn = useSignIn();
  const signing = signIn.phase === "open" || signIn.phase === "closed";
  /** Cancel couldn't end the sign-in, and the person knows: the next press leaves all the same. */
  const [unsure, setUnsure] = useState(false);
  /** The person pressed Cancel, or the form is gone: nothing opens to the session any more. */
  const left = useRef<false | "pressed" | "gone">(false);
  useEffect(() => ((left.current = false), () => void (left.current = "gone")), []);
  const held = useHeld(busy && !signing);
  const cancel = () => ((left.current = "pressed"), signing && !unsure ? void signIn.cancel().then(() => left.current === "gone" || onCancel(), (e: Error) => (setUnsure(true), setError(e.message))) : onCancel());
  const target = () => ({ app: SESSION_APP, url: url.trim(), ...(label.trim() ? { label: label.trim() } : {}) });
  const run = async (f: () => Promise<void>) => {
    left.current = false;
    setUnsure(false);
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
  const added = (id: string) => (left.current ? undefined : onOpen(id, alias || undefined, label.trim() || hostOf(url), access));
  if (adding) {
    return (
      <form
        className={agentsOpenLook}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!probe) return setProbe(await probeConnection(target(), where));
            if (!probe.oauth) added((await addWithKey(target(), undefined, where)).id);
          });
        }}
      >
        <input aria-label="Server URL" placeholder="https://mcp.example.com/mcp" value={url} required disabled={!!probe} onChange={(e) => setUrl(e.target.value)} />
        <input aria-label="Name" placeholder="Name" value={label} maxLength={60} disabled={!!probe} onChange={(e) => setLabel(e.target.value)} />
        <input aria-label="Alias" placeholder={aliasFrom(label || hostOf(url) || "alias")} value={alias} onChange={(e) => setAlias(e.target.value)} />
        {choice}
        {probe && !probe.oauth && (
          <AddKey className={`${pillButton} secondary`} label={`Key for ${hostOf(url)}`} then={{ kind: "connection", target: target(), ...(where ? { host: where } : {}) }} disabled={busy} onKey={(key) => void run(async () => added((await addWithKey(target(), key, where)).id))} />
        )}
        {probe?.oauth ? (
          <Button
            disabled={busy}
            onClick={() => void run(async () => added((await signIn.add(target(), probe.signIn, where)).id))}
          >
            Sign in at {probe.signIn ?? hostOf(url)}
          </Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {probe ? "Connect" : "Next"}
          </Button>
        )}
        <button type="button" className={ghostButton} disabled={held} onClick={cancel}>
          {unsure ? "Close" : "Cancel"}
        </button>
        {probe && (
          <span className={agentsHint}>
            Its {probe.oauth ? "sign-in" : "key"} stays {where ? `on ${where}` : "in Alto"}: agents only call its tools through this session.
          </span>
        )}
        {signIn.phase === "closed" && !error && <span className={agentsHint} role="status">The sign-in window seems closed. If it is still open, finish there. If not, cancel and try again.</span>}
        {error && <span className={agentsError} role="alert">{error}</span>}
      </form>
    );
  }
  return (
    <form
      className={agentsOpenLook}
      onSubmit={(e) => {
        e.preventDefault();
        const c = mine?.find((x) => x.id === pick);
        if (c) onOpen(c.id, alias || undefined, c.label, access);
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
      {choice}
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
