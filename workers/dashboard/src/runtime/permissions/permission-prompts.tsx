import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Dialog, dialogActions, useHeld } from "../../components/dialog";
import { LazyPart } from "../../components/error-boundary";
import { AppIcon } from "../../components/app-icon";
import { currentLimitNotice, dismissLimitNotice, onPrompts } from "./permissions";
import { promptLayerMounted } from "../../apps/updates/network-question";
import { onAnyPrompt, refuse, shownPrompt, shownValue, type PromptKind, type PromptValues } from "./prompt-kinds";
import { LimitNoticeBar } from "./spend-limit";
import { useArmed } from "../../components/use-armed";
import { errorLine, noticeLine } from "../../components/looks";
import { answerAgentAttachPrompt, answerAgentStartPrompt, lastPick, readsAgain, type AgentAttachPrompt, type AgentStartPrompt } from "../../agents/sessions/agent-start";
import { KeyDialog } from "../../agents/assistant/ai-key-dialog";
import { FileQuestionDialog } from "../../agents/assistant/file-question";
import { StartSheetDialog } from "../../agents/assistant/start-sheet";
import { NotConfirmed } from "../../account/identity/device-key";
import { setUpWords } from "../../platform/desktop/mac-app";
import { appOn, appsOn, cantStart, PROVIDER_NAMES } from "../../../../cloud/agents/sessions/protocol";
import { newFolderIn, readHosts, type AgentbaseHostView } from "../../agents/sessions/session-client";
import { Name, QuotedName } from "../../components/file-name";
import { installAddress } from "./prompt-looks";
import { SetupDialog, InsteadDialog, PromptDialog } from "./capability-dialogs";
import { ConnectionDialog, LeaveDialog, ConnectHostDialog } from "./connection-dialogs";
import { DeleteDialog, WithoutHostDialog, OtherFileDialog, OwnerDialog } from "./file-dialogs";
import { UrlInstallDialog, AddDialog, PressDialog, NetworkUpdateDialog } from "./install-dialogs";

/**
 * Alto's own questions, one at a time, in src/runtime/permissions/prompt-kinds.ts's order: "Riff wants to use your microphone",
 * "Set up AI", the AI key Alto's assistant answers with, another AI provider than the app asked for, a file owner's questions, an app's delete of a file, an app whose file may be on a host out of reach, an app to install, a connection, a sign-in that leaves the tab, an update
 * that wants to reach new hosts, an agent session an app starts or joins. Then the AI spend limit's notice bar. Each question for an app says under its name who
 * the app is by, as Alto checked it (src/apps/catalog/publisher.ts authorLine), never what the app says of itself.
 */
export function PermissionPrompts() {
  // Re-rendered whenever the question on screen changes, of whatever kind (src/runtime/permissions/prompt-kinds.ts keeps the order).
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
          <ShownDialog kind={shown.kind} value={shown.value} />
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
const DIALOGS: { [K in PromptKind]: (value: PromptValues[K]) => ReactNode } = {
  permission: (p) => <PromptDialog key={p.id} prompt={p} />,
  setup: (notice) => <SetupDialog notice={notice} />,
  instead: (p) => <InsteadDialog key={p.id} prompt={p} />,
  owner: (p) => <OwnerDialog key={p.id} prompt={p} />,
  delete: (p) => <DeleteDialog key={p.id} prompt={p} />,
  home: (p) => (p.other === undefined ? <WithoutHostDialog key={p.id} prompt={p} /> : <OtherFileDialog key={p.id} prompt={p} />),
  press: (p) => <PressDialog key={p.id} prompt={p} />,
  add: (p) => <AddDialog key={p.id} prompt={p} />,
  "url-install": (p) => <UrlInstallDialog key={p.id} prompt={p} />,
  connection: (p) => <ConnectionDialog key={p.id} prompt={p} />,
  leave: (p) => <LeaveDialog key={p.id} prompt={p} />,
  "connect-host": (p) => <ConnectHostDialog key={p.id} prompt={p} />,
  network: (p) => <NetworkUpdateDialog key={p.id} prompt={p} />,
  "assistant-key": (q) => <KeyDialog key={q.id} question={q} />,
  "assistant-file": (q) => <FileQuestionDialog key={q.id} question={q} />,
  "agent-start": (p) => <AgentStartDialog key={p.id} prompt={p} />,
  "assistant-start": (p) => <StartSheetDialog key={p.id} sheet={p} />,
  "agent-attach": (p) => <AgentAttachDialog key={p.id} prompt={p} />,
};

function ShownDialog<K extends PromptKind>(shown: { kind: K; value: PromptValues[K] }) {
  return DIALOGS[shown.kind](shown.value);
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
  const armed = useArmed();
  const [hosts, setHosts] = useState<AgentbaseHostView[]>();
  const [mayAdd, setMayAdd] = useState<boolean>();
  const [host, setHost] = useState<string>();
  const [folder, setFolder] = useState(() => lastPick().folder ?? "");
  const [provider, setProvider] = useState(prompt.provider);
  const [model, setModel] = useState(prompt.model ?? "");
  const [effort, setEffort] = useState(prompt.effort ?? "");
  const [busy, setBusy] = useState(false);
  const held = useHeld(busy);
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
  const setUp = setUpWords(mayAdd);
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
      (session) => answerAgentStartPrompt(prompt.id, session),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setUnconfirmed(e instanceof NotConfirmed);
        setBusy(false);
      },
    );
  };
  return (
    <Dialog
      busy={held}
      running={busy}
      onClose={() => answerAgentStartPrompt(prompt.id, null)}
      heading={`${prompt.appName} wants to start an agent`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {PROVIDER_NAMES[provider] ?? provider} starts on the host you pick, in a session named <QuotedName max={80}>{prompt.name}</QuotedName> with {prompt.appName}’s file open. From then on {prompt.appName} can read the whole conversation, tool results included, and stop the agent, without asking you again. The agent can read files and run commands on that host, and what it finds can show up there.
      </p>
      <p className={noticeLine}>It can also give the agent work at any time, without asking you again. The agent is told that {prompt.appName} wrote it, not you, and may run commands for it on that host.</p>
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
              {picked.name} can’t take a model or effort yet{prompt.model || prompt.effort ? `, so ${[prompt.model, prompt.effort && `${prompt.effort} effort`].filter(Boolean).join(" and ")} from ${prompt.appName} ${prompt.model && prompt.effort ? "are" : "is"} left out` : ""}. Update {appOn(picked.hello)} on it to pick them.
            </p>
          )}
          {error && (
            <p className={errorLine} role="alert">
              {error}
            </p>
          )}
          <div className={dialogActions}>
            <button type="button" className="ghost" disabled={held} onClick={() => answerAgentStartPrompt(prompt.id, null)}>
              {busy && !held ? "Close" : "Cancel"}
            </button>
            {unconfirmed && picked && (
              <button type="button" className="ghost" disabled={busy} onClick={() => start(true)}>
                Ask on {picked.name}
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
            <button type="button" className="ghost" autoFocus onClick={() => answerAgentStartPrompt(prompt.id, null)}>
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
  const armed = useArmed();
  const [picked, setPicked] = useState(() => prompt.sessions.find((s) => s.id === prompt.picked)?.id ?? prompt.sessions[0]?.id);
  const [busy, setBusy] = useState(false);
  const held = useHeld(busy);
  const [error, setError] = useState<string>();
  const join = () => {
    if (!picked) return;
    setBusy(true);
    setError(undefined);
    prompt.attach(picked).then(
      (session) => answerAgentAttachPrompt(prompt.id, session),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const none = !prompt.sessions.length;
  const session = prompt.sessions.find((s) => s.id === picked);
  const reader = session?.reader;
  const again = session && readsAgain(session, prompt.appName);
  return (
    <Dialog
      busy={held}
      running={busy}
      onClose={() => answerAgentAttachPrompt(prompt.id, null)}
      heading={`${prompt.appName} wants to join an agent session`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {none
          ? "You have no live agent sessions. Start one in Settings, under Agents, then try again."
          : `${prompt.appName}’s file opens in the session you pick, and its agent hears ${prompt.appName} too. ${prompt.appName} sees only that session, never your other ones.`}
      </p>
      {again && <p className={noticeLine}>{prompt.appName} started this agent. Once its file is open there, {again}.</p>}
      {reader && !again && (
        <p className={noticeLine}>
          The app of <QuotedName max={80}>{reader}</QuotedName> can read this agent’s conversation, also what it reads in {prompt.appName}’s file.
        </p>
      )}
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
                <span className="text-muted-foreground wrap-anywhere">{s.problem ?? (s.provider && s.host ? `${s.provider} on ${s.host}${s.state === "offline" ? ", offline" : ""}` : SESSION_STATE[s.state])}</span>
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
          <button type="button" className="ghost" autoFocus={none} disabled={held} onClick={() => answerAgentAttachPrompt(prompt.id, null)}>
            {busy && !held ? "Close" : "Cancel"}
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
