import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Checkbox } from "alto-ui/kit";
import { ScrollFade } from "alto-ui/kit/scroll-fade";
import { Dialog, dialogActions } from "../../components/dialog";
import { LazyPart } from "../../components/error-boundary";
import { AppIcon } from "../../components/app-icon";
import {
  AI_GATEWAY_DETAIL,
  CAPABILITIES,
  GITHUB_WRITE_DETAIL,
  atprotoDetail,
  answerPrompt,
  currentLimitNotice,
  dismissLimitNotice,
  dismissSetupNotice,
  onPrompts,
  PROVIDERS,
  type Prompt,
  type SetupNotice,
} from "./permissions";
import { openSettings } from "../../shell/settings/open";
import { answerInsteadPrompt, type InsteadPrompt } from "../../lib/ai-instead";
import { answerOwnerPrompt, type OwnerPrompt } from "../../lib/owner-prompts";
import { answerDeletePrompt, type DeletePrompt } from "../../files/trash/delete-question";
import { hostInSentence } from "../../files/location";
import { AI_BILLING_DOCS } from "../../name";
import { answerHomePrompt, type HomePrompt, type WithoutQuestion } from "../../files/opening/host-question";
import { signInAgain } from "../live-workers/saved-hosts";
import { answerAddPrompt, type AddPrompt } from "../../apps/install/add-question";
import { answerUrlInstallPrompt, type UrlInstallPrompt } from "../../apps/install/install-question";
import { answerNetworkPrompt, promptLayerMounted, type NetworkUpdatePrompt } from "../../lib/network-question";
import { answerPressPrompt, type PressPrompt } from "../../lib/press-question";
import { onAnyPrompt, refuse, shownPrompt, shownValue, type PromptKind } from "../../lib/prompt-kinds";
import { addWithKey, addWithSignIn, answerConnectionPrompt, type ConnectionPrompt } from "../../account/connections/connections-account";
import { gb } from "../../../../cloud/files/storage/blobs";
import { DEFAULT_LIMIT, type SpendLimit } from "../../../../../packages/ai/src/limits";
import { loadRoles } from "../../account/roles-account";
import { LimitNoticeBar, LimitPicker } from "./spend-limit";
import { useArmed } from "../../components/use-armed";
import { answerLeavePrompt, type LeavePrompt } from "../../lib/dbcr";
import { answerConnectPrompt, type ConnectPrompt } from "../dbat/prompts";
import type { DevicePush } from "../../lib/push";
import { errorLine, noticeLine } from "../../components/looks";
import { answerAgentAttachPrompt, answerAgentStartPrompt, lastPick, type AgentAttachPrompt, type AgentStartPrompt } from "../../agents/sessions/agent-start";
import type { StartSheet } from "../../agents/assistant/host-calls";
import { StartSheetDialog } from "../../agents/assistant/start-sheet";
import { NotConfirmed } from "../../account/identity/device-key";
import { useSetUpWords } from "../../lib/mac-app";
import { appOn, appsOn, cantStart, PROVIDER_NAMES } from "../../../../cloud/agents/sessions/protocol";
import { newFolderIn, readHosts, type AgentbaseHostView } from "../../agents/sessions/session-client";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { CLOUD_NAME } from "../../lib/live-workers/model";
import { Name, Marked } from "../../components/file-name";

/** An address. As tall as the longest host (253 characters) needs on a small phone: its end, which says whose it is, is never below the fold. */
const installAddress = "install-address block my-2 mx-0 py-2 px-2.5 border border-border rounded-sm not-italic font-normal text-caption leading-[1.5] font-mono wrap-anywhere whitespace-pre-wrap max-h-[18em] overflow-y-auto";

/** A line of the files in a folder that is deleted. */
const folderRow = "flex items-center gap-2.5 min-h-8 cursor-pointer";
/** As the kit's Confirm is. */
const confirm = "[--dialog-width:400px] [--dialog-gutter:20px] rounded-[20px] text-ui leading-ui [&_h2]:text-[length:15px] [&_h2]:leading-5 [&_h2]:font-medium [&_.notice]:mt-2 [&_button]:outline-none!";

const promptNote = "notice text-muted-foreground m-0";

/**
 * Alto's own questions, one at a time, in src/lib/prompt-kinds.ts's order: "Riff wants to use your microphone",
 * "Set up AI", another AI provider than the app asked for, a file owner's questions, an app's delete of a file, an app whose file may be on a host out of reach, an app to install, a connection, a sign-in that leaves the tab, an update
 * that wants to reach new hosts, an agent session an app starts or joins. Then the AI spend limit's notice bar. Each question for an app says under its name who
 * the app is by, as Alto checked it (src/lib/publisher.ts authorLine), never what the app says of itself.
 */
export function PermissionPrompts() {
  // Re-rendered whenever the question on screen changes, of whatever kind (src/lib/prompt-kinds.ts keeps the order).
  useSyncExternalStore(onAnyPrompt, shownValue, shownValue);
  // The questions that wait for this layer know it is here (network-question.ts).
  useEffect(() => promptLayerMounted(), []);
  const limit = useSyncExternalStore(onPrompts, currentLimitNotice, currentLimitNotice);
  const shown = shownPrompt();
  return (
    <>
      {shown && (
        // Each question is its own part: one whose dialog fails is a no, and the next one shows.
        <LazyPart key={`${shown.kind} ${(shown.value as { id?: number }).id ?? ""}`} name="question" title="Alto's question" onFail={() => refuse(shown)}>
          <ShownDialog {...shown} />
        </LazyPart>
      )}
      {limit && (
        <LazyPart key={limit.did} name="limit" title="A notice" onFail={dismissLimitNotice}>
          <LimitNoticeBar notice={limit} />
        </LazyPart>
      )}
    </>
  );
}

/** The dialog for the question on screen, by its kind. */
function ShownDialog({ kind, value }: { kind: PromptKind; value: object }) {
  switch (kind) {
    case "permission": {
      const p = value as Prompt;
      return <PromptDialog key={p.id} prompt={p} />;
    }
    case "setup":
      return <SetupDialog notice={value as SetupNotice} />;
    case "instead": {
      const p = value as InsteadPrompt;
      return <InsteadDialog key={p.id} prompt={p} />;
    }
    case "owner": {
      const p = value as OwnerPrompt;
      return <OwnerDialog key={p.id} prompt={p} />;
    }
    case "delete": {
      const p = value as DeletePrompt;
      return <DeleteDialog key={p.id} prompt={p} />;
    }
    case "home": {
      const p = value as HomePrompt;
      return p.other === undefined ? <WithoutHostDialog key={p.id} prompt={p} /> : <OtherFileDialog key={p.id} prompt={p} />;
    }
    case "press": {
      const p = value as PressPrompt;
      return <PressDialog key={p.id} prompt={p} />;
    }
    case "add": {
      const p = value as AddPrompt;
      return <AddDialog key={p.id} prompt={p} />;
    }
    case "url-install": {
      const p = value as UrlInstallPrompt;
      return <UrlInstallDialog key={p.id} prompt={p} />;
    }
    case "connection": {
      const p = value as ConnectionPrompt;
      return <ConnectionDialog key={p.id} prompt={p} />;
    }
    case "leave": {
      const p = value as LeavePrompt;
      return <LeaveDialog key={p.id} prompt={p} />;
    }
    case "connect-host": {
      const p = value as ConnectPrompt;
      return <ConnectHostDialog key={p.id} prompt={p} />;
    }
    case "network": {
      const p = value as NetworkUpdatePrompt;
      return <NetworkUpdateDialog key={p.id} prompt={p} />;
    }
    case "agent-start": {
      const p = value as AgentStartPrompt;
      return <AgentStartDialog key={p.id} prompt={p} />;
    }
    case "assistant-start": {
      const p = value as StartSheet;
      return <StartSheetDialog key={p.id} sheet={p} />;
    }
    case "agent-attach": {
      const p = value as AgentAttachPrompt;
      return <AgentAttachDialog key={p.id} prompt={p} />;
    }
  }
}

/**
 * "Connect Deal Notes to mcp.example.com?": an app asked for a connection to a server (alto.connections.add). The
 * person signs in at the server (when it offers that), or types a key here, or connects with none. The key goes from
 * this dialog to the Alto cloud; the app's page never gets it. Escape or Cancel: nothing is added.
 */
function ConnectionDialog({ prompt }: { prompt: ConnectionPrompt }) {
  const answered = useRef(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The sign-in is at another service's host: the person says they trust the server with that account first.
  const signInHost = prompt.signIn ?? prompt.host;
  const elsewhere = signInHost !== prompt.host;
  const [trusted, setTrusted] = useState(false);
  const armed = useArmed();
  const answer = (added: { id: string } | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerConnectionPrompt(prompt.id, added);
  };
  const run = (work: () => Promise<{ id: string }>) => {
    setBusy(true);
    setError(undefined);
    work().then(
      (added) => answer({ id: added.id }),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const signIn = () => {
    // Opened by this click, so the browser lets it; it goes to the server's sign-in once the cloud names it.
    const popup = window.open("about:blank", "_blank", "popup,width=560,height=720");
    if (!popup) return setError("Your browser blocked the sign-in window. Allow pop-ups for Alto, then try again.");
    // The server's pages get no handle on this tab (they could send it anywhere): the answer comes back on a
    // BroadcastChannel (connections-account.ts finishSignIn), and this tab keeps its handle on the window.
    popup.opener = null;
    run(() => addWithSignIn(prompt.target, popup, prompt.signIn));
  };
  return (
    <Dialog
      onClose={() => answer(undefined)}
      names={[prompt.appName, prompt.host]}
      heading={`Connect ${prompt.appName} to ${prompt.host}?`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        Alto keeps the key or sign-in and sends it only to {prompt.host}. <Name>{prompt.appName}</Name> never sees it; it can send requests to {prompt.host} with it and read the answers.
      </p>
      {prompt.fileName && (
        <p className={noticeLine}>
          It is for <Name>{prompt.fileName}</Name>: its owner and editors use this connection through <Name>{prompt.appName}</Name>.{" "}
          {/* A server without a sign-in may need no key either. */}
          {prompt.oauth ? "They use your key or sign-in, so any cost goes to your account." : "If you add a key, they use it, so any cost goes to your account."}
        </p>
      )}
      {/* Add connection (ConnectionDialog): the key's field, as wide as the dialog; its actions, wrapping on a phone. */}
      <form
        className="connection-key flex mt-4 flex-col items-stretch justify-start gap-3 [&_input]:w-full [&_input]:box-border"
        onSubmit={(e) => {
          e.preventDefault();
          if (armed) run(() => addWithKey(prompt.target, key.trim() || undefined));
        }}
      >
        <input type="password" autoComplete="off" aria-label={`Key for ${prompt.host}`} placeholder={prompt.oauth ? "Or a key" : "Key, if it needs one"} value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
        {error && (
          <p className={promptNote} role="alert">
            {error}
          </p>
        )}
        {prompt.oauth && elsewhere && (
          <label className={promptNote}>
            <input type="checkbox" checked={trusted} disabled={busy} onChange={(e) => setTrusted(e.target.checked)} /> {prompt.host} signs people in at {signInHost}, another
            service. What you allow there goes to {prompt.host}. I trust {prompt.host} with my {signInHost} account.
          </label>
        )}
        <p className={promptNote}>You can remove it in Settings.</p>
        <div className={dialogActions}>
          <button type="button" className="ghost" onClick={() => answer(undefined)}>
            Cancel
          </button>
          {prompt.oauth && (
            <button type="button" disabled={!armed || busy || !!key.trim() || (elsewhere && !trusted)} onClick={signIn}>
              Sign in at {signInHost}
            </button>
          )}
          <button type="submit" className={prompt.oauth ? "ghost" : undefined} disabled={!armed || busy || (prompt.oauth && !key.trim())}>
            {key.trim() ? "Connect with key" : "Connect"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** "Draw wants to use AI. Set up AI in Settings." The app needs no code for it. */
function SetupDialog({ notice }: { notice: SetupNotice }) {
  const { named } = useCloudSignIn();
  const cloud = named ? CLOUD_NAME : "Alto";
  // A provider to connect: its name, where a sentence starts and inside one.
  const provider = notice.kind && PROVIDERS[notice.kind];
  const open = () => {
    dismissSetupNotice();
    openSettings(provider ? "connections" : "ai");
  };
  return (
    <Dialog
      onClose={dismissSetupNotice}
      names={[notice.appName]}
      heading={`${notice.appName} wants to ${provider ? provider.use : "use AI"}`}
      icon={<AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />}
    >
      <p className={noticeLine}>
        {!provider
          ? "No AI key yet. Add your AI key in Settings → AI & voice, then try again."
          : notice.signedOut
            ? `${provider.title} works through your ${cloud} account. Sign in to ${cloud}, connect ${provider.name} in Settings, then try again.`
            : `${provider.title} isn't connected yet. Connect it in Settings, then try again.`}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={dismissSetupNotice}>
          Not now
        </button>
        <button type="button" autoFocus onClick={open}>
          {provider ? provider.connect : "Set up AI"}
        </button>
      </div>
    </Dialog>
  );
}

/** "Use Google instead?": the person's AI gateway app has no key for the provider an app asks for, and another would answer, or Alto's built-in Claude. Escape: no answer. */
function InsteadDialog({ prompt }: { prompt: InsteadPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const { appName, gateway, question } = prompt;
  const { name, asked, unknown } = question;
  const answer = (ok: boolean | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerInsteadPrompt(prompt.id, ok);
  };
  return (
    <Dialog
      onClose={() => answer(undefined)}
      names={[name, appName]}
      heading={`Use ${name} for ${appName}?`}
      icon={<AppIcon name={appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        <Name>{appName}</Name> asked for {asked}, but {gateway === null ? "Alto's built-in AI only has Claude" : <><Name>{gateway}</Name> {unknown ? "doesn't work with it" : `has no ${asked} key`}</>}. Use <Name>{name}</Name> instead?{" "}
        {gateway === null ? "Anthropic" : <Name>{name}</Name>} gets what <Name>{appName}</Name> sends, and charges you for it.
      </p>
      <p className={noticeLine}>
        {gateway === null ? `Claude Haiku 5.5 answers then. Your answer holds for every model that isn't Claude.` : <>Your answer holds for every provider <Name>{gateway}</Name> has no key for.</>} You can change it in Settings, under App permissions.
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Not now
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Use <Name>{name}</Name>
        </button>
      </div>
    </Dialog>
  );
}

function PromptDialog({ prompt }: { prompt: Prompt }) {
  const answered = useRef(false);
  const cap = CAPABILITIES[prompt.cap];
  const armed = useArmed();
  // AI: the app's daily spend limit, $5/day unless the user picks another.
  const [limit, setLimit] = useState<SpendLimit | undefined>(DEFAULT_LIMIT);
  const ai = prompt.cap === "ai";
  // AI while an AI gateway app holds the role: the cloud sends its calls there, under the gateway's own keys and limits,
  // so this limit doesn't apply and isn't asked (it's kept, at the default, for when Alto serves AI again).
  const [gateway, setGateway] = useState(false);
  useEffect(() => {
    if (!ai) return;
    void loadRoles().then((r) => {
      if (!r?.holders["ai-gateway"]) return;
      setGateway(true);
      // A limit picked (or left invalid) before roles loaded is put back: the picker is gone, so Allow can't wait on it.
      setLimit(DEFAULT_LIMIT);
    });
  }, [ai]);
  // Notifications: this device's part (src/lib/push.ts). Allow turns it on too where it's off, in the click itself, so
  // the browser asks next; why it couldn't shows in Settings. Its code is this question's alone (requestPermission has
  // loaded it by now): no other question waits for it.
  const notifications = prompt.cap === "notifications";
  const [push, setPush] = useState<typeof import("../../lib/push")>();
  const [device, setDevice] = useState<DevicePush>();
  useEffect(() => {
    if (!notifications) return;
    let live = true;
    let off = () => {};
    void import("../../lib/push").then(
      (m) => {
        if (!live) return;
        setPush(m);
        off = m.watchDevicePush(setDevice);
      },
      () => {},
    );
    return () => {
      live = false;
      off();
    };
  }, [notifications]);
  const answer = (grant: "granted" | "denied" | undefined) => {
    if (answered.current) return;
    answered.current = true;
    if (push && grant === "granted" && device === "off") void push.turnOnPush().catch(() => {});
    answerPrompt(prompt.id, grant, ai && grant === "granted" ? limit : undefined);
  };
  return (
    <Dialog
      // Escape: no answer; a no, and not asked again in this page till the person decides (requestPermission).
      onClose={() => answer(undefined)}
      names={[prompt.appName]}
      heading={`${prompt.appName} ${cap.ask}`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {gateway
          ? AI_GATEWAY_DETAIL
          : prompt.cap === "github" && prompt.scopes?.includes("write")
            ? GITHUB_WRITE_DETAIL
            : prompt.cap === "atproto" && prompt.scopes
              ? atprotoDetail(prompt.scopes)
              : cap.detail}
      </p>
      {ai && !gateway && <LimitPicker value={DEFAULT_LIMIT} onChange={setLimit} />}
      {push && device && device !== "on" && (
        <p className={noticeLine}>{device === "off" ? "Allow also turns notifications on for this device; your browser asks next." : push.DEVICE_PUSH_TEXT[device]}</p>
      )}
      <p className={`${noticeLine} [&_a]:text-inherit [&_a]:whitespace-nowrap`}>
        You can change this in Settings.
        {ai && !gateway && <> <a href={AI_BILLING_DOCS} target="_blank" rel="noopener">How AI billing works</a></>}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer("denied")}>
          Don't allow
        </button>
        <button type="button" disabled={!armed || (ai && limit === undefined)} onClick={() => answer("granted")}>
          Allow
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Delete Plan?": an app deletes a file (alto.files.delete: the Files app any file, another app one of its own). Alto
 * asks, in the start page's words for what Delete does to that file, under the app that asked. Escape or Cancel: no.
 * A folder that isn't empty has its files listed, each ticked to go with it.
 */
function DeleteDialog({ prompt }: { prompt: DeletePrompt }) {
  const armed = useArmed();
  const files = prompt.files ?? [];
  const [kept, setKept] = useState<string[]>([]);
  const all = kept.length === 0;
  return (
    <Dialog
      role="alertdialog"
      className={confirm}
      onClose={() => answerDeletePrompt(prompt.id, false)}
      names={prompt.names}
      heading={prompt.title}
      {...(prompt.appName !== undefined &&
        prompt.appKey !== undefined && {
          icon: <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />,
          description: (
            <p>
              <Name>{prompt.appName}</Name> asks. {prompt.publisher}
            </p>
          ),
        })}
    >
      <p className={noticeLine}><Marked names={prompt.names}>{prompt.text}</Marked></p>
      {prompt.by !== undefined && <SignedOutIn by={prompt.by} />}
      {files.length > 0 && (
        <fieldset className="m-0 mt-3 p-0 border-0 min-w-0">
          <legend className="sr-only">Files that go with it</legend>
          {files.length > 1 && (
            <label className={`${folderRow} text-muted-foreground`}>
              <Checkbox checked={all} mixed={!all && kept.length < files.length} onChange={() => setKept(all ? files.map((f) => f.key) : [])} />
              {files.length - kept.length} of {files.length} files
            </label>
          )}
          <ScrollFade className="max-h-[min(280px,40dvh)] -mx-1.5 px-1.5">
            {files.map((f) => (
              <label key={f.key} className={folderRow}>
                <Checkbox checked={!kept.includes(f.key)} onChange={(on) => setKept(on ? kept.filter((k) => k !== f.key) : [...kept, f.key])} />
                <span className="flex-none inline-flex [--icon:20px] [&_.icon-tile]:rounded-xs">
                  <AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />
                </span>
                <span className="min-w-0 truncate"><Name>{f.title}</Name></span>
                {f.inside && <span className="flex-none max-w-[40%] ml-auto truncate text-muted-foreground text-caption"><Name>{f.inside}</Name></span>}
              </label>
            ))}
          </ScrollFade>
        </fieldset>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answerDeletePrompt(prompt.id, false)}>
          Cancel
        </button>
        <button type="button" className="danger" disabled={!armed} onClick={() => answerDeletePrompt(prompt.id, true, files.flatMap((f) => (kept.includes(f.key) ? [] : [f.key])))}>
          {prompt.action}
          {files.length > kept.length && ` and ${files.length - kept.length} ${files.length - kept.length === 1 ? "file" : "files"}`}
        </button>
      </div>
    </Dialog>
  );
}

/** Counts down to `by`, to see; a screen reader hears it once, with the question. */
function SignedOutIn({ by }: { by: number }) {
  const left = () => Math.max(0, Math.ceil((by - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(left);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(left()), 250);
    return () => clearInterval(timer);
  }, [by]);
  return <p className={noticeLine}>You'll be signed out in {seconds} {seconds === 1 ? "second" : "seconds"}.</p>;
}

const hostList = (hosts: string[], type: "conjunction" | "disjunction") => new Intl.ListFormat("en", { type }).format(hosts);

/**
 * "laptop is out of reach": the app that opens may have its file there. It shows while the host is still being asked, and
 * goes by itself once the file is found. Escape or Not now: the app isn't opened.
 */
function WithoutHostDialog({ prompt }: { prompt: Extract<HomePrompt, { question: WithoutQuestion }> }) {
  const [{ missing, signedOut, without, there }, setQuestion] = useState(prompt.question);
  const [looking, setLooking] = useState(true);
  const shown = useRef(true);
  const [error, setError] = useState<string>();
  const one = missing.length === 1;
  const names = missing.map(hostInSentence);
  /** The host to sign in to again, once no other is being asked. */
  const out = looking ? undefined : signedOut[0];
  /** Follows the hosts being asked: the question changes as they answer, and goes when there is nothing to ask. */
  const look = async (again: boolean) => {
    setLooking(true);
    for (let anew = again; ; anew = false) {
      const now = await prompt.look(anew).catch(() => "silent" as const);
      if (!shown.current) return;
      if (now === "silent") return setLooking(false);
      if (!now) return answerHomePrompt(prompt.id, "without");
      setQuestion(now);
    }
  };
  useEffect(() => {
    shown.current = true;
    void look(false);
    return () => void (shown.current = false);
  }, []);
  return (
    <Dialog
      onClose={() => answerHomePrompt(prompt.id, undefined)}
      names={[prompt.app.name]}
      heading={
        looking
          ? `Looking for your ${prompt.app.name} file`
          : // One question at a time: once signed in again, the app asks about the others.
            out
            ? `You're signed out of ${hostList(signedOut.map(hostInSentence), "conjunction")}`
            : `${hostList(names, "conjunction").replace(/^the /, "The ")} ${one ? "is" : "are"} out of reach`
      }
      icon={<AppIcon name={prompt.app.name} icon={prompt.app.icon} appKey={prompt.app.key} />}
    >
      <p className={noticeLine}>
        {out ? (
          <Marked names={[prompt.app.name]}>{`Your ${prompt.app.name} file may be ${one ? "there" : "on one of them"}. ${there ? `There is also one on ${there}, and you keep both.` : "If you start a new one now, you keep both."}`}</Marked>
        ) : (
          <>
            <Marked names={[prompt.app.name]}>{looking ? `It may be on ${hostList(names, "disjunction")}. No answer yet.` : `Your ${prompt.app.name} file may be on ${one ? "it" : "one of them"}.`}</Marked> {there ? `There is also one on ${there}. ` : ""}Go on without {one ? names[0] : "them"}, and Alto tells you if {one ? "it has" : "they have"} one when {one ? "it's" : "they're"} back. You keep both.
          </>
        )}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={() => answerHomePrompt(prompt.id, undefined)}>
          Not now
        </button>
        {!out && (
          <button type="button" className="ghost" autoFocus disabled={looking} onClick={() => void look(true)}>
            {looking ? "Looking…" : "Try again"}
          </button>
        )}
        <button type="button" className={out && "ghost"} onClick={() => answerHomePrompt(prompt.id, "without")}>
          {without}
        </button>
        {out && (
          <button type="button" autoFocus onClick={() => void signInAgain(out, `/a/${prompt.app.bundleId}`).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
            Sign in again
          </button>
        )}
      </div>
      {error && <p className={noticeLine} role="alert">{error}</p>}
    </Dialog>
  );
}

/** "Stickies has two files": a host that was out of reach is back, with a file of the app from before. */
function OtherFileDialog({ prompt }: { prompt: Extract<HomePrompt, { opens: string }> }) {
  const { name } = prompt.app;
  return (
    <Dialog onClose={() => answerHomePrompt(prompt.id, undefined)} names={[name]} heading={`${name} has two files`} icon={<AppIcon name={name} icon={prompt.app.icon} appKey={prompt.app.key} />}>
      <p className={noticeLine}>
        <Name>{name}</Name> opens the one on {prompt.opens}. There is another on {prompt.other}. Both stay, and Library lists them.
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={() => answerHomePrompt(prompt.id, "other")}>
          Open the other
        </button>
        <button type="button" autoFocus onClick={() => answerHomePrompt(prompt.id, undefined)}>
          OK
        </button>
      </div>
    </Dialog>
  );
}

/**
 * Alto's question to a file's owner about that file; the app only asked. Escape or Don't allow: no, and the app may ask
 * again.
 * - "Allow connections from the open web to <file>?": anyone may then send requests to the file, at its address, its
 *   webhook URL or a URL it signed; the app decides who gets in.
 * - "Let <app> keep up to <amount> of files in <file>?": more room for its blobs, within what its host gives.
 * - "Fork <file> into your fork of <app>?": a copy of the file's data becomes a file of that app, a fork of the
 *   file's app that the person made on this device (file-fork.ts; never an app that only says it is a fork).
 */
function OwnerDialog({ prompt }: { prompt: OwnerPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerOwnerPrompt(prompt.id, allow);
  };
  const room = prompt.storage;
  return (
    <Dialog
      onClose={() => answer(false)}
      names={[prompt.fileName, prompt.appName]}
      heading={
        prompt.fork
          ? `Fork ${prompt.fileName} into your fork of ${prompt.appName}?`
          : room
            ? `Let ${prompt.appName} keep up to ${gb(room.bytes)} of files in ${prompt.fileName}?`
            : `Allow connections from the open web to ${prompt.fileName}?`
      }
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      {prompt.fork ? (
        <>
          <p className={noticeLine}>You made this fork on this device. It will read everything in <Name>{prompt.fileName}</Name>.</p>
          <p className={noticeLine}>It gets a copy. <Name>{prompt.fileName}</Name> stays as it is, and its sign-ins and the people it is shared with aren't copied.</p>
        </>
      ) : room ? (
        <>
          <p className={noticeLine}>It has room for {gb(room.has)} now.</p>
          <p className={noticeLine}>You can take it back in App info. Nothing is deleted then: <Name>{prompt.appName}</Name> can't add more until it is back under the limit.</p>
        </>
      ) : (
        <>
          <p className={noticeLine}>
            Anyone on the internet can then send requests to this file, at its address or at links <Name>{prompt.appName}</Name> makes for it.{" "}
            <Name>{prompt.appName}</Name> decides who gets in, for example with access tokens it gives out. Alto doesn't check them.
          </p>
          <p className={noticeLine}>You can close it again in App info or Files.</p>
        </>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          {prompt.fork ? "Cancel" : "Don't allow"}
        </button>
        <button type="button" disabled={!armed} data-owner-allow onClick={() => answer(true)}>
          {prompt.fork ? "Fork" : "Allow"}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Add an app from cdn.example?", for an address that is asked about itself (install-question.ts). It shows whole
 * in a box of its own, as text: the question's words are Alto's, never the URL's. An address Alto doesn't install
 * from (not https) gets a notice saying so instead, with the address shown the same way.
 */
function UrlInstallDialog({ prompt }: { prompt: UrlInstallPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (install: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerUrlInstallPrompt(prompt.id, install);
  };
  const who = prompt.asker === "agent" ? "An agent using Alto" : "A link";
  // A refused address may be long (a data: URL): its start is enough to know it.
  const shown = prompt.href.length > 300 ? `${prompt.href.slice(0, 300)}…` : prompt.href;
  if (!prompt.url) {
    return (
      <Dialog
        onClose={() => answer(false)}
        heading="Alto didn't add this app"
      >
        <p className={noticeLine}><Name>{who}</Name> asked Alto to add an app from this address:</p>
        {/* An install's address (UrlInstallDialog): whole, as text, apart from the question's words. */}
        <code className={installAddress}>{shown}</code>
        <p className={noticeLine}>Alto adds apps only from https addresses, so it didn't ask you.</p>
        <div className={dialogActions}>
          <button type="button" autoFocus onClick={() => answer(false)}>
            OK
          </button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      onClose={() => answer(false)}
      heading={`Add an app from ${prompt.url.host}?`}
    >
      <p className={noticeLine}><Name>{who}</Name> asked Alto to add the app at this address:</p>
      <code className={installAddress}>{prompt.url.href}</code>
      <p className={noticeLine}>Add apps only from people you trust. It runs in its own sandbox, apart from your other apps and their data.</p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Add
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Add Docs?", under the app's own icon and who made it: what it may ask for, who asks, and a word when another app the
 * person has goes by the same name (add-question.ts). "Update Docs to 1.2?" for a newer build of one they have, and "You
 * have Docs already", with Open, for the rest. Escape or Cancel: nothing changes.
 */
function AddDialog({ prompt }: { prompt: AddPrompt }) {
  const { name, have, twin } = prompt;
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (yes: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerAddPrompt(prompt.id, yes);
  };
  const update = have?.kind === "update" ? have : undefined;
  return (
    <Dialog
      onClose={() => answer(false)}
      names={[name]}
      heading={update ? `Update ${name} to ${update.to}?` : have ? `You have ${name} already` : `Add ${name}?`}
      icon={<AppIcon name={name} icon={prompt.icon} appKey={prompt.did} />}
      description={<p>{prompt.by}</p>}
    >
      {twin && <p className={`${noticeLine} text-foreground!`} role="alert"><Marked names={[name]}>{`This isn't the ${name} you know. That one is ${twin.charAt(0).toLowerCase()}${twin.slice(1)}.`}</Marked></p>}
      {update ? <p className={noticeLine}><Marked names={[name]}>{`It replaces ${update.from} and keeps what ${name} has.`}</Marked></p> : !have && prompt.uses.map((line) => <p key={line} className={noticeLine}>{line}</p>)}
      <p className={noticeLine}>{prompt.asker ? `${prompt.asker} asked for this.` : "A link asked for this."}</p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          {have && !update ? "Close" : "Cancel"}
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          {update ? "Update" : have ? "Open" : "Add"}
        </button>
      </div>
    </Dialog>
  );
}

/** "Start Snake?": Alto couldn't tell that the person pressed in the app (press-question.ts). Escape or Not now: nothing happens. */
function PressDialog({ prompt }: { prompt: PressPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (yes: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (yes) prompt.go?.();
    answerPressPrompt(prompt.id, yes);
  };
  return (
    <Dialog onClose={() => answer(false)} names={[prompt.name]} heading={prompt.ask.heading} icon={<AppIcon name={prompt.name} icon={prompt.icon} appKey={prompt.appKey} />} description={<p>{prompt.by}</p>}>
      <p className={noticeLine}>{prompt.ask.text}</p>
      {prompt.ask.address && <code className={installAddress}>{prompt.ask.address}</code>}
      {prompt.ask.list && (
        <ul className={`${noticeLine} text-foreground! list-none p-0`}>
          {prompt.ask.list.map((line, i) => (
            <li key={i} className="truncate">
              {line}
            </li>
          ))}
        </ul>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Not now
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          {prompt.ask.yes}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Mail wants to sign you in": an app sends the tab to its file's host's sign-in start (liveWorker.oauth), with the file
 * the sign-in is for, on its host. Continue's click takes the tab there; Escape or Cancel: it stays.
 */
function LeaveDialog({ prompt }: { prompt: LeavePrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerLeavePrompt(prompt.id, went);
  };
  return (
    <Dialog
      onClose={() => answer(false)}
      names={[prompt.appName]}
      heading={`${prompt.appName} wants to sign you in`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      {prompt.file && (
        <p className={noticeLine} id="leave-file">
          It is for <Name>{prompt.file.name}</Name> on {prompt.file.host}.
        </p>
      )}
      <p className={noticeLine} id="leave-to">
        {prompt.to ? (
          <>
            This tab goes to <strong className="wrap-anywhere">{prompt.to}</strong>, and comes back to Alto after. Sign in there only if you know it.
          </>
        ) : (
          <>This tab goes to the sign-in page <Name>{prompt.appName}</Name> uses, and comes back to Alto after.</>
        )}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Connect home.example.com": an app needs a file on that host, and the host wants the person to sign in there, or to
 * let this Alto use their account there, before the app's own calls get a token. Continue takes the tab to the host's
 * sign-in and back here; the app tries again then. Escape or Cancel: the app's call fails as it was.
 */
function ConnectHostDialog({ prompt }: { prompt: ConnectPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerConnectPrompt(prompt.id, went);
  };
  return (
    <Dialog
      onClose={() => answer(false)}
      heading={`Connect ${prompt.host}`}
    >
      <p className={noticeLine}>
        {prompt.reason === "unreachable"
          ? prompt.blocked
            ? `${prompt.host} is on your local network, and your browser blocks this Alto from it: allow Local network access for this site in the browser's site settings, then Continue.`
            : `This Alto can't reach ${prompt.host} yet. If your browser asks, allow it to reach devices on your local network.`
          : prompt.reason === "login_required"
            ? `Sign in to ${prompt.host} so your apps can reach your files there.`
            : `Let this Alto use your account on ${prompt.host} so your apps can reach your files there.`}
      </p>
      {prompt.reason !== "unreachable" && <p className={noticeLine}>You go to {prompt.host} to sign in, then come back here.</p>}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Mail's update wants to reach: api.example.com": a newer build of the app whose backend may reach hosts the
 * installed one may not (alto.network). Allow installs it; Not now (or Escape) keeps the installed build, and Alto
 * asks again the next time the app opens.
 */
function NetworkUpdateDialog({ prompt }: { prompt: NetworkUpdatePrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerNetworkPrompt(prompt.id, allow);
  };
  return (
    <Dialog
      onClose={() => answer(false)}
      names={[prompt.appName]}
      heading={`${prompt.appName}'s update wants to reach: ${prompt.hosts}`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        With {prompt.to}, <Name>{prompt.appName}</Name>'s backend could send your data there; {prompt.from} can't. Not now keeps {prompt.from}, and Alto asks again the
        next time you open <Name>{prompt.appName}</Name>.
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Not now
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Allow
        </button>
      </div>
    </Dialog>
  );
}

/** Models and efforts to offer for each agent, by the lists' ids. Any other the agent knows can be typed. */
const CHOICES: Record<string, Record<"agent-models" | "agent-efforts", string[]>> = {
  claude: { "agent-models": ["fable", "opus", "sonnet", "haiku"], "agent-efforts": ["low", "medium", "high", "xhigh", "max"] },
  codex: { "agent-models": ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"], "agent-efforts": ["low", "medium", "high", "xhigh", "max"] },
};

/**
 * "Inbox wants to start an agent": an app's alto.agents.start (src/agents/sessions/agent-start.ts). The person picks the agent
 * (the app's provider first), one of their online hosts, a folder there (the last ones picked come first), and the model
 * and effort (what the app asked for; empty is the agent's own choice), and sees the session's name and the agent's first words, the app's brief. Start makes the session with the app's file open in it; what goes wrong (a host gone
 * offline) shows here, to try again. Escape or Cancel: the app's call answers null.
 */
function AgentStartDialog({ prompt }: { prompt: AgentStartPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const [hosts, setHosts] = useState<AgentbaseHostView[]>();
  const [mayAdd, setMayAdd] = useState<boolean>();
  const [host, setHost] = useState<string>();
  const [folder, setFolder] = useState(() => lastPick().folder ?? "");
  const [provider, setProvider] = useState(prompt.provider);
  const [model, setModel] = useState(prompt.model ?? "");
  const [effort, setEffort] = useState(prompt.effort ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    readHosts().then(
      ({ hosts: all, mayAdd }) => {
        setHosts(all);
        setMayAdd(mayAdd);
        const online = all.filter((h) => h.online);
        const last = lastPick().host;
        setHost(online.find((h) => h.id === last)?.id ?? online[0]?.id);
        // The folder kept was on another host: none here.
        if (last && online[0] && !online.some((h) => h.id === last)) setFolder("");
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  const answer: typeof answerAgentStartPrompt = (id, session) => {
    if (answered.current) return;
    answered.current = true;
    answerAgentStartPrompt(id, session);
  };
  const setUp = useSetUpWords(mayAdd);
  const online = hosts?.filter((h) => h.online) ?? [];
  const picked = online.find((h) => h.id === host);
  /** An older one would start the agent on another model than this sheet says: it gets none, and the sheet says so. */
  const chooses = picked?.hello?.choices === true;
  const cant = picked && cantStart(picked, { provider });
  /** Not confirmed here: the computer picked can ask instead. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const start = (asksThere = false) => {
    if (!picked || cant) return;
    setBusy(true);
    setError(undefined);
    setUnconfirmed(false);
    prompt.start({ host: picked, asksThere, provider, ...(folder.trim() ? { folder: folder.trim() } : {}), ...(chooses && model.trim() ? { model: model.trim() } : {}), ...(chooses && effort.trim() ? { effort: effort.trim() } : {}) }).then(
      (session) => answer(prompt.id, session),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setUnconfirmed(e instanceof NotConfirmed);
        setBusy(false);
      },
    );
  };
  return (
    <Dialog
      onClose={() => answer(prompt.id, null)}
      names={[prompt.appName]}
      heading={`${prompt.appName} wants to start an agent`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {PROVIDER_NAMES[provider] ?? provider} starts on the host you pick, in a session named “<Name>{prompt.name}</Name>” with <Name>{prompt.appName}</Name>’s file open. <Name>{prompt.appName}</Name> sees only that session and when the agent ends a turn, never your files or what the agent does on that host.
      </p>
      {prompt.brief && (
        <>
          <p className={noticeLine}>Its first words:</p>
          <blockquote className={installAddress}>{prompt.brief}</blockquote>
        </>
      )}
      {hosts && !hosts.length && <p className={noticeLine}>No hosts yet. {setUp && setUp.replace(/\.?$/, ".")}</p>}
      {hosts && hosts.length > 0 && !online.length && <p className={noticeLine}>None of your hosts is online. Open {appsOn(...hosts)} on one, then try again.</p>}
      {online.length > 0 && (
        <form
          className="agent-start mt-4 flex flex-col gap-3 [&_label]:flex [&_label]:items-center [&_label]:gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (armed) start();
          }}
        >
          <fieldset className="m-0 p-0 border-0 flex flex-col gap-1.5" disabled={busy}>
            <legend className="mb-1.5 text-muted-foreground">Agent</legend>
            {Object.entries(PROVIDER_NAMES).map(([kind, label]) => (
              <label key={kind}>
                <input type="radio" name="agent-provider" checked={kind === provider} onChange={() => (setProvider(kind), setModel(""), setEffort(""))} /> {label}
              </label>
            ))}
          </fieldset>
          <fieldset className="m-0 p-0 border-0 flex flex-col gap-1.5" disabled={busy}>
            <legend className="mb-1.5 text-muted-foreground">Host</legend>
            {online.map((h) => (
              <label key={h.id}>
                <input type="radio" name="agent-host" checked={h.id === host} onChange={() => setHost(h.id)} /> <Name>{h.name}</Name>
              </label>
            ))}
          </fieldset>
          <input
            type="text"
            className="w-full box-border"
            aria-label="Folder"
            placeholder={newFolderIn(picked)}
            value={folder}
            disabled={busy}
            onChange={(e) => setFolder(e.target.value)}
          />
          <div className="flex gap-3 [&_label]:flex-1 [&_label]:min-w-0 [&_label]:flex-col [&_label]:items-stretch [&_label]:gap-1.5 [&_input]:w-full [&_input]:box-border">
            {(
              [
                ["Model", "agent-models", chooses ? model : "", setModel],
                ["Effort", "agent-efforts", chooses ? effort : "", setEffort],
              ] as const
            ).map(([label, list, value, set]) => (
              <label key={label}>
                <span className="text-muted-foreground">{label}</span>
                <input type="text" list={list} placeholder="The agent’s own" autoComplete="off" spellCheck={false} value={value} disabled={busy || !chooses} onChange={(e) => set(e.target.value)} />
              </label>
            ))}
          </div>
          {Object.entries(CHOICES[provider] ?? {}).map(([list, words]) => (
            <datalist key={list} id={list}>
              {words.map((w) => (
                <option key={w} value={w} />
              ))}
            </datalist>
          ))}
          {cant && <p className={noticeLine}>{cant}</p>}
          {picked && !cant && !chooses && (
            <p className={noticeLine}>
              <Name>{picked.name}</Name> can’t take a model or effort yet{prompt.model || prompt.effort ? `, so ${[prompt.model, prompt.effort && `${prompt.effort} effort`].filter(Boolean).join(" and ")} from ${prompt.appName} ${prompt.model && prompt.effort ? "are" : "is"} left out` : ""}. Update {appOn(picked.hello)} on it to pick them.
            </p>
          )}
          {error && (
            <p className={errorLine} role="alert">
              {error}
            </p>
          )}
          <div className={dialogActions}>
            <button type="button" className="ghost" onClick={() => answer(prompt.id, null)}>
              Cancel
            </button>
            {unconfirmed && picked && (
              <button type="button" className="ghost" disabled={busy} onClick={() => start(true)}>
                Ask on <Name>{picked.name}</Name>
              </button>
            )}
            <button type="submit" disabled={!armed || busy || !picked || !!cant}>
              Start
            </button>
          </div>
        </form>
      )}
      {!online.length && (
        <>
          {error && (
            <p className={errorLine} role="alert">
              {error}
            </p>
          )}
          <div className={dialogActions}>
            <button type="button" className="ghost" autoFocus onClick={() => answer(prompt.id, null)}>
              Cancel
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

/** A session as the attach picker names it: "Claude Code on Mac mini", or where it runs on no computer, its state. */
const SESSION_STATE: Record<AgentAttachPrompt["sessions"][number]["state"], string> = { starting: "Starting", working: "Working", idle: "Idle", offline: "Offline", ended: "Ended", error: "Stopped" };

/**
 * "Inbox wants to join an agent session": an app's alto.agents.attach (src/agents/sessions/agent-start.ts). The person picks one
 * of their live sessions, which the app never sees until it is picked (the one it named, picked first); Join opens
 * the app's file in it and its agent hears that file too. What goes wrong shows here, to try again. Escape or Cancel:
 * the app's call answers null.
 */
function AgentAttachDialog({ prompt }: { prompt: AgentAttachPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const [picked, setPicked] = useState(() => prompt.sessions.find((s) => s.id === prompt.picked)?.id ?? prompt.sessions[0]?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const answer: typeof answerAgentAttachPrompt = (id, session) => {
    if (answered.current) return;
    answered.current = true;
    answerAgentAttachPrompt(id, session);
  };
  const join = () => {
    if (!picked) return;
    setBusy(true);
    setError(undefined);
    prompt.attach(picked).then(
      (session) => answer(prompt.id, session),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const none = !prompt.sessions.length;
  return (
    <Dialog
      onClose={() => answer(prompt.id, null)}
      names={[prompt.appName]}
      heading={`${prompt.appName} wants to join an agent session`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        <Marked names={[prompt.appName]}>
          {none
            ? "You have no live agent sessions. Start one in Settings, under Agents, then try again."
            : `${prompt.appName}’s file opens in the session you pick, and its agent hears ${prompt.appName} too. ${prompt.appName} sees only that session, never your other ones.`}
        </Marked>
      </p>
      <form
        className="agent-attach mt-4 flex flex-col gap-3 [&_label]:flex [&_label]:items-center [&_label]:gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (armed && !none) join();
        }}
      >
        {!none && (
          <fieldset className="m-0 p-0 border-0 flex flex-col gap-1.5" disabled={busy}>
            <legend className="mb-1.5 text-muted-foreground">Session</legend>
            {prompt.sessions.map((s) => (
              <label key={s.id}>
                <input type="radio" name="agent-session" checked={s.id === picked} onChange={() => setPicked(s.id)} /> <Name>{s.name}</Name>
                <span className="text-muted-foreground">{s.provider && s.host ? `${s.provider} on ${s.host}${s.state === "offline" ? ", offline" : ""}` : SESSION_STATE[s.state]}</span>
              </label>
            ))}
          </fieldset>
        )}
        {error && (
          <p className={errorLine} role="alert">
            {error}
          </p>
        )}
        <div className={dialogActions}>
          <button type="button" className="ghost" autoFocus={none} onClick={() => answer(prompt.id, null)}>
            Cancel
          </button>
          {!none && (
            <button type="submit" disabled={!armed || busy || !picked}>
              Join
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
