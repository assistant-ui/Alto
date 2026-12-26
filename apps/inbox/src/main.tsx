// Inbox's page: the person's threads with the agents on their computers. Each thread talks to one agent session: on its
// first message the page starts one (alto.agents.start: Alto's own sheet picks the computer and the folder), binds the
// thread to it, and the person's words reach that session's agent as the file's `message` event; its answers come back
// through the file's reply tool and simply appear. The composer's session menu hands a thread to another session
// instead: a new one, one that has this file open already, or another of the person's live sessions through Alto's
// picker (alto.agents.attach); its agent hears `thread.bound` and reads what came before. A session no thread uses any
// more is detached (this file closed there), and one Inbox started is ended after UNUSED_MS (in the menu till then, to
// pick again). The page hears its sessions' states as they change (alto.agents.watch): "Working…" while the agent
// works; and when a thread's session ends (Alto tells the file: onSessionEnded), the thread lets go of it and says so,
// with "Continue in a new session".
// The state and commands are the file's Statewire host's (backend/src/host.ts), over cloudTransport; nothing is kept
// here. Agents need an account, so signed out there is no inbox. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md), in Stickies' and Welcome's words.
import "./styles.css";
import { Add01Icon, Archive01Icon, ArchiveArrowUpIcon, ArrowUp02Icon, ComputerIcon, Delete02Icon, InboxIcon, Link01Icon, LinkSquare02Icon, StopCircleIcon, Unlink01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type AgentSession, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { commitFirst, composing } from "alto-ui/keys";
import { Confirm, Icon, IconButton, Item, Line, Menu, Notice, ShimmerText, Sidebar, SidebarGroup, SidebarItem, SidebarSection, Toasts, useNarrow, Waiting, type Toast } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { MAX_CHARS, titleFrom, type Message, type State, type Thread, type ThreadSession } from "../backend/src/inbox";
import type { Commands } from "../backend/src/host";

/**
 * What alto.agents.end answers that means the thread's session is gone: "no-session", one that ended or isn't the
 * viewer's. "forbidden" is the viewer's own live session that Inbox didn't start, so it throws, as anything else does.
 */
const endedAlready = (e: unknown) => {
  if (!(e instanceof CloudError && e.code === "no-session")) throw e;
};

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** The first words of every session a thread starts: who it answers, and where to look. */
const BRIEF =
  "You are answering threads in this person's Inbox, an Alto file open in this session as inbox. Use `session inbox --help`. Start with its threads and answer any message there that has no reply yet. After that, each new message reaches you as an inbox message event naming its thread: answer it with reply { thread, text }.";

/** How long a session Inbox started stays once no thread uses it (to be picked again), before Inbox ends it. */
const UNUSED_MS = 2 * 60_000;

type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };
type Connection = Parameters<typeof Toasts>[0]["connection"];

/** This page's changes the file hasn't answered yet: a thread and the person's words show at once. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const now = Date.now();
  if (command.method === "newThread") {
    const [id] = command.params;
    if (!draft.threads.some((t) => t.id === id)) draft.threads.unshift({ id, title: "", at: now, lastAt: now });
    return;
  }
  if (command.method === "remove") {
    const [id] = command.params;
    draft.threads = draft.threads.filter((t) => t.id !== id);
    draft.messages = draft.messages.filter((m) => m.thread !== id);
    return;
  }
  if (command.method === "ended") {
    const [id] = command.params;
    for (const t of draft.threads) {
      if (t.session?.id !== id) continue;
      t.endedSession = t.session;
      delete t.session;
    }
    return;
  }
  const thread = draft.threads.find((t) => t.id === command.params[0]);
  if (!thread) return;
  if (command.method === "bind") {
    thread.session = command.params[1];
    delete thread.endedSession;
  }
  if (command.method === "archive") {
    thread.archived = now;
    delete thread.session;
    delete thread.endedSession;
  }
  if (command.method === "unarchive") delete thread.archived;
  if (command.method === "unbind") delete thread.session;
  if (command.method === "say") {
    const [, id, text] = command.params;
    if (draft.messages.some((m) => m.id === id)) return;
    draft.messages.push({ id, thread: thread.id, at: now, from: "person", text });
    thread.title ||= titleFrom(text);
    thread.lastAt = now;
  }
}

function LiveInbox({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  if (!state) return <Waiting connection={connection} worker={worker} what="threads" />;
  return <Inbox state={state} send={commands} canEdit={canEdit} connection={connection} />;
}

/** "Today", "Yesterday", or the day: how the sidebar groups threads. */
function dayOf(at: number): string {
  const day = new Date(at).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  if (day === today) return "Today";
  if (day === today - 86_400_000) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "Claude Code on Mac mini", or the session's name where it runs on no computer of theirs. */
const sessionWords = (s: ThreadSession) => (s.provider && s.host ? `${s.provider} on ${s.host}` : s.name);

/**
 * The inbox: its threads in the sidebar, newest first and grouped by day, and the open thread with its composer. The
 * first message of a thread without a session starts one (alto.agents.start), and deleting a thread ends the session
 * it started.
 */
function Inbox({ state, send, canEdit, connection }: { state: State; send: Send; canEdit: boolean; connection: Connection }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [picked, setPicked] = useState<string>();
  const [deleting, setDeleting] = useState<Thread>();
  const [ending, setEnding] = useState<Thread>();
  const [archiving, setArchiving] = useState<{ thread: Thread; offline: boolean }>();
  const [fresh, setFresh] = useState(0);
  // Newest first; the thread picked (an archived one too), or the newest one not archived, and one deleted elsewhere
  // hands over to that.
  const threads = [...state.threads].sort((a, b) => b.lastAt - a.lastAt);
  const active = threads.filter((t) => !t.archived);
  const thread = threads.find((t) => t.id === picked) ?? active[0];
  // A thread whose session ended keeps it (endedSession, the file's), and says so until it has another. Alto tells the
  // file as it ends (onSessionEnded); a page that hears it end first says so too (only an end heard live: alto.agents
  // lists the viewer's own sessions, not the file's, so one missing from it may be another editor's, still live); and
  // one that ended while the file couldn't be told is settled as the page starts (settle).
  const sessions = useSessions(
    state.threads.some((t) => t.session),
    (id) => void run(send.ended(id)),
    async (live) => void (await send.settle(live)),
  );
  // A session Inbox started that no thread uses ends after UNUSED_MS, unless a thread takes it again meanwhile.
  const unused = [...sessions.values()].filter((s) => s.startedHere && !state.threads.some((t) => t.session?.id === s.id)).map((s) => s.id);
  useEffect(() => {
    const timers = unused.map((id) => setTimeout(() => void alto.agents.end(id).catch(() => {}), UNUSED_MS));
    return () => timers.forEach(clearTimeout);
  }, [unused.join(" ")]);

  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  /** Whether it worked; what went wrong is said. */
  const run = (work: Promise<unknown>) =>
    work.then(
      () => true,
      (e: unknown) => (problem(e), false),
    );

  function newThread() {
    const id = crypto.randomUUID();
    setPicked(id);
    setFresh((n) => n + 1);
    void run(send.newThread(id));
  }
  // ⌘N, where the browser lets the page have it.
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        newThread();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  /**
   * Sends the person's words in `t`: a thread without a session starts one first (Alto's sheet; cancelled, nothing is
   * sent and the words stay typed), and is bound to it before the words go, so its agent hears them.
   */
  async function say(t: Thread, text: string): Promise<boolean> {
    try {
      if (!t.session) {
        const started = await alto.agents.start({ name: t.title || titleFrom(text), brief: BRIEF });
        if (!started) return false;
        await send.bind(t.id, { id: started.id, name: started.name, host: started.host, provider: started.provider });
      }
      await send.say(t.id, crypto.randomUUID(), text);
      return true;
    } catch (e) {
      problem(e);
      return false;
    }
  }

  /**
   * Whether `t`'s session is the viewer's own and Inbox started it, so they may end it: one of their sessions with this
   * file (alto.agents lists only theirs) that it started. Another editor's stays theirs to end.
   */
  const mayEnd = (t?: Thread) => !!t?.session && sessions.get(t.session.id)?.startedHere === true;

  /** Deletes a thread; the session it started ends with it (the viewer's own: mayEnd), and is in their Trash. */
  async function remove(t: Thread) {
    const s = t.session;
    if (s && mayEnd(t)) {
      try {
        await alto.agents.end(s.id).catch(endedAlready);
      } catch (e) {
        return problem(e);
      }
    }
    await run(send.remove(t.id));
  }
  /** Ends `t`'s session; one already gone just lets go of the thread. */
  async function end(t: Thread) {
    if (!t.session) return;
    if (await run(alto.agents.end(t.session.id).catch(endedAlready))) await run(send.unbind(t.id));
  }

  /** Hands `t` to `session` (the thread.bound event tells its agent), and lets go of the one it leaves. */
  async function bindTo(t: Thread, session: AgentSession) {
    const left = t.session;
    if (left?.id === session.id) return;
    await send.bind(t.id, { id: session.id, name: session.name, host: session.host, provider: session.provider });
    if (left) await release(left.id, t.id);
  }
  /**
   * A session no thread but `leaving` uses: detached (this file closed in it, its agent no longer hears Inbox). One that
   * Inbox started stays open here, in the session menu, and ends after UNUSED_MS: Inbox never strands a session of its
   * own where it couldn't end it.
   */
  async function release(id: string, leaving: string) {
    if (state.threads.some((x) => x.id !== leaving && x.session?.id === id)) return;
    const mine = (await alto.agents.list()).find((s) => s.id === id);
    if (mine && !mine.startedHere) await alto.agents.detach(id);
  }
  /** A new session for `t`, from Alto's sheet; cancelled, nothing changes. */
  async function startFor(t: Thread) {
    try {
      const started = await alto.agents.start({ name: t.title || "New thread", brief: BRIEF });
      if (started) await bindTo(t, started);
    } catch (e) {
      problem(e);
    }
  }
  /** `t` to a live session: `id`, one with this file open, or with none, the one the person picks in Alto's picker. */
  async function attachTo(t: Thread, id?: string) {
    try {
      const joined = await alto.agents.attach(id);
      if (joined) await bindTo(t, joined);
    } catch (e) {
      problem(e);
    }
  }
  /** `t` without a session: its next message starts one. The session it leaves is let go (release). */
  async function detach(t: Thread) {
    const left = t.session;
    if (!left) return;
    try {
      await send.unbind(t.id);
      await release(left.id, t.id);
    } catch (e) {
      problem(e);
    }
  }
  const pick: SessionPick = { start: startFor, attach: attachTo, detach };

  /**
   * Archives `t`, and its session ends with it: Inbox's own is ended, one it joined is let go (detached), and one
   * another thread still uses stays. Ending one whose agent works, or may work on a computer that is offline, waits for the person to say stop it (`stop`); the
   * others archive at once, since their agent goes on.
   */
  async function archive(t: Thread, stop = false) {
    try {
      const s = t.session;
      if (s) {
        const live = (await alto.agents.list()).find((x) => x.id === s.id);
        const shared = state.threads.some((x) => x.id !== t.id && !x.archived && x.session?.id === s.id);
        const ends = !shared && live?.startedHere === true;
        // Offline: what it said before its computer went is no longer known, and it may still be at work there.
        if (ends && (live?.state === "working" || live?.state === "offline") && !stop) return setArchiving({ thread: t, offline: live.state === "offline" });
        if (ends) await alto.agents.end(s.id).catch(endedAlready);
        else if (!shared && live) await alto.agents.detach(s.id);
      }
      if (t.id === thread?.id) setPicked(undefined);
      await send.archive(t.id);
    } catch (e) {
      problem(e);
    }
  }

  const groups = new Map<string, Thread[]>();
  for (const t of active) groups.set(dayOf(t.lastAt), [...(groups.get(dayOf(t.lastAt)) ?? []), t]);
  const sidebar = (
    <ThreadList
      groups={groups}
      archived={threads.filter((t) => t.archived)}
      open={thread?.id}
      sessions={sessions}
      canEdit={canEdit}
      onOpen={setPicked}
      onArchive={(t) => void archive(t)}
      onUnarchive={(t) => void run(send.unarchive(t.id))}
    />
  );
  return (
    <>
      <Panels
        className="inbox"
        glassHeader
        headers={{
          left: (
            <span className="inbox-name">
              <Icon name={InboxIcon} />
              <span><AppName /></span>
            </span>
          ),
          main: <Bar thread={thread} canEdit={canEdit} mayEnd={mayEnd(thread)} state={thread?.session ? sessions.get(thread.session.id)?.state : undefined} onAdd={newThread} onDelete={setDeleting} onEnd={setEnding} onDetach={(t) => void detach(t)} onShow={(t) => t.session && void run(alto.agents.show(t.session.id))} onArchive={(t) => void archive(t)} onUnarchive={(t) => void run(send.unarchive(t.id))} />,
        }}
        left={sidebar}
      >
        {!thread ? (
          <div className="thread">
            <div className="alone">
              <p>{canEdit ? "No threads yet. Start one and an agent on your computer answers it here." : "No threads yet."}</p>
              {canEdit && (
                <button type="button" className="solid-btn" onClick={newThread}>
                  New thread
                </button>
              )}
            </div>
          </div>
        ) : (
          thread && <ThreadView key={thread.id} thread={thread} messages={state.messages.filter((m) => m.thread === thread.id)} canEdit={canEdit} focus={fresh} pick={pick} state={thread.session ? sessions.get(thread.session.id)?.state : undefined} ended={!thread.session && thread.endedSession ? sessionWords(thread.endedSession) : undefined} onSay={(text) => say(thread, text)} onUnarchive={() => void run(send.unarchive(thread.id))} />
        )}
      </Panels>
      <Confirm open={!!deleting} onOpenChange={(open) => !open && setDeleting(undefined)} title="Delete this thread?" action="Delete" onAction={() => remove(deleting!)}>
        {mayEnd(deleting) ? "Its messages are gone for good, and its session ends too." : "Its messages are gone for good."}
      </Confirm>
      <Confirm open={!!archiving} onOpenChange={(open) => !open && setArchiving(undefined)} title={archiving?.offline ? "Stop the agent?" : "The agent is working"} action="Stop and archive" onAction={() => archive(archiving!.thread, true)}>
        {archiving?.offline
          ? "Its computer is offline, and the agent may still be working. Archiving ends its session now, and the agent stops once the computer is back."
          : "Archiving now stops it mid-turn and ends its session. The thread moves to Archived."}
      </Confirm>
      <Confirm open={!!ending} onOpenChange={(open) => !open && setEnding(undefined)} title="End this session?" action="End session" onAction={() => end(ending!)}>
        Its agent stops, and the session is in Trash for 30 days. The thread stays here.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/**
 * The viewer's sessions that have this file open, by id, as they change (alto.agents.watch), once a thread has one:
 * each one's state for its dot. `gone` hears each that ends while the page watches; `settle` gets, once as the watch
 * starts, the viewer's live ones (alto.agents.list()), for the file to let go of those that ended while no page looked.
 */
function useSessions(any: boolean, gone: (id: string) => void, settle: (live: string[]) => Promise<void>): Map<string, AgentSession> {
  const [sessions, setSessions] = useState(new Map<string, AgentSession>());
  const [watching, setWatching] = useState(false);
  const goneRef = useRef(gone);
  goneRef.current = gone;
  const settleRef = useRef(settle);
  settleRef.current = settle;
  // Once a thread had one, the watch stays: a session no thread uses any more still ends here (UNUSED_MS).
  if (any && !watching) setWatching(true);
  useEffect(() => {
    if (!watching) return;
    const unwatch = alto.agents.watch((s) => {
      setSessions((all) => {
        const next = new Map(all);
        if (s.state === "ended") next.delete(s.id);
        else next.set(s.id, s);
        return next;
      });
      if (s.state === "ended") goneRef.current(s.id);
    });
    // Unread or refused: the next time the page opens settles them.
    alto.agents.list().then((live) => settleRef.current(live.map((s) => s.id))).catch(() => {});
    return unwatch;
  }, [watching]);
  return sessions;
}

/** A session's dot: gray until its state is known and while its computer is offline, navy while it works, red when it failed, faint once it ended. */
const Dot = ({ state }: { state?: AgentSession["state"] }) => <span className="inbox-dot" data-state={state} aria-hidden />;

/** The sidebar: the threads by day, each with Archive under the pointer, and the archived ones in their own section. */
function ThreadList({ groups, archived, open, sessions, canEdit, onOpen, onArchive, onUnarchive }: {
  groups: Map<string, Thread[]>;
  archived: Thread[];
  open?: string;
  sessions: Map<string, AgentSession>;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onArchive: (t: Thread) => void;
  onUnarchive: (t: Thread) => void;
}) {
  const { closeSheet, isOpen, toggle } = usePanels();
  const narrow = useNarrow();
  // On a phone the threads come first, as Stickies' board is a list there: the page opens on them.
  useEffect(() => {
    if (narrow && groups.size && !isOpen("left")) toggle("left");
  }, []);
  return (
    <Sidebar label="Threads">
      <SidebarSection label="Threads">
        {[...groups].map(([day, threads]) => (
          <SidebarGroup key={day} label={day}>
            {threads.map((t) => (
              <SidebarItem
                key={t.id}
                selected={t.id === open}
                note={t.session && <Dot state={sessions.get(t.session.id)?.state} />}
                end={canEdit && <IconButton icon={Archive01Icon} label="Archive" size={16} onClick={() => onArchive(t)} />}
                onClick={() => (onOpen(t.id), closeSheet())}
              >
                {t.title || "New thread"}
              </SidebarItem>
            ))}
          </SidebarGroup>
        ))}
      </SidebarSection>
      {archived.length > 0 && (
        <SidebarSection label="Archived" defaultOpen={false}>
          {archived.map((t) => (
            <SidebarItem
              key={t.id}
              selected={t.id === open}
              end={canEdit && <IconButton icon={ArchiveArrowUpIcon} label="Unarchive" size={16} onClick={() => onUnarchive(t)} />}
              onClick={() => (onOpen(t.id), closeSheet())}
            >
              {t.title || "New thread"}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
    </Sidebar>
  );
}

/** The main panel's header: New thread and the open thread's name with its menu; its session on the right. */
function Bar({ thread, canEdit, mayEnd, state, onAdd, onDelete, onEnd, onDetach, onShow, onArchive, onUnarchive }: {
  thread?: Thread;
  canEdit: boolean;
  state?: AgentSession["state"];
  onAdd: () => void;
  onDelete: (t: Thread) => void;
  onEnd: (t: Thread) => void;
  onDetach: (t: Thread) => void;
  onShow: (t: Thread) => void;
  /** The thread's session is the viewer's own, started by Inbox: End session is theirs. */
  mayEnd: boolean;
  onArchive: (t: Thread) => void;
  onUnarchive: (t: Thread) => void;
}) {
  return (
    <div className="inbox-bar">
      <div className="bar-side">
        {canEdit && (
          <div className="pill">
            <IconButton icon={Add01Icon} label="New thread" shortcut="mod+n" onClick={onAdd} />
          </div>
        )}
        {thread &&
          (canEdit ? (
            <Menu
              label="Thread"
              trigger={
                <button type="button" className="pill is-words">
                  <span>{thread.title || "New thread"}</span>
                </button>
              }
            >
              {thread.archived ? (
                <Item icon={ArchiveArrowUpIcon} onSelect={() => onUnarchive(thread)}>
                  Unarchive
                </Item>
              ) : (
                <Item icon={Archive01Icon} onSelect={() => onArchive(thread)}>
                  Archive thread
                </Item>
              )}
              <Item icon={Delete02Icon} danger onSelect={() => onDelete(thread)}>
                Delete thread
              </Item>
            </Menu>
          ) : (
            <p className="pill is-words">
              <span>{thread.title || "New thread"}</span>
            </p>
          ))}
      </div>
      <div className="bar-side">
        {!canEdit && (
          <p className="pill is-words">
            <span>View only</span>
          </p>
        )}
        {thread?.session && (
          <Menu
            label="Session"
            align="end"
            trigger={
              <button type="button" className="pill is-words inbox-session" aria-label={sessionWords(thread.session)}>
                <Dot state={state} />
                <span>{sessionWords(thread.session)}</span>
              </button>
            }
          >
            {canEdit ? (
              <>
                <Item icon={LinkSquare02Icon} onSelect={() => onShow(thread)}>
                  Open in Agents
                </Item>
                <Item icon={Unlink01Icon} onSelect={() => onDetach(thread)}>
                  Detach
                </Item>
                {mayEnd && (
                  <Item icon={StopCircleIcon} danger onSelect={() => onEnd(thread)}>
                    End session
                  </Item>
                )}
              </>
            ) : (
              <Item disabled>{thread.session.name}</Item>
            )}
          </Menu>
        )}
      </div>
    </div>
  );
}

/**
 * One thread: its messages in a column that scrolls under the header, the person's on a sheet as a sticky is and the
 * agent's on the ground, and the composer floating at its foot. A thread with nothing in it yet shows its orb.
 */
function ThreadView({ thread, messages, canEdit, focus, pick, state, ended, onSay, onUnarchive }: {
  thread: Thread;
  messages: Message[];
  canEdit: boolean;
  focus: number;
  pick: SessionPick;
  state?: AgentSession["state"];
  /** Its session ended: what it was called. */
  ended?: string;
  onSay: (text: string) => Promise<boolean>;
  onUnarchive: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);
  // The newest message in view as it comes.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, state, ended]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const sent = text;
    if (!sent.trim() || sending) return;
    setSending(true);
    // Once sent, the box empties, unless something new was typed in it meanwhile.
    void onSay(sent)
      .then((ok) => ok && setText((now) => (now === sent ? "" : now)))
      .finally(() => setSending(false));
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) submit(e);
  };

  return (
    <div className="thread">
      <div className="thread-scroll">
        {!messages.length ? (
          <div className="thread-empty">
            <Orb seed={thread.session?.name ?? thread.id} size={96} radius={48} />
            <p>{thread.session ? `Write to ${sessionWords(thread.session)}.` : "Write something, and an agent on your computer starts to answer it."}</p>
          </div>
        ) : (
          <ol className="messages" aria-label="Messages">
            {messages.map((m) =>
              m.from === "person" ? (
                <li key={m.id} className="said">
                  {m.text}
                </li>
              ) : (
                <li key={m.id} className="answer">
                  <span className="by">{m.by || "Agent"}</span>
                  <p>{m.text}</p>
                </li>
              ),
            )}
            {state === "offline" && messages.at(-1)?.from === "person" && <li className="answer">{`${thread.session?.host || "Its computer"} is offline. The agent answers once it is back.`}</li>}
            {(state === "working" || state === "starting") && (
              <li className="answer">
                <ShimmerText>{state === "working" ? "Working…" : "Starting…"}</ShimmerText>
              </li>
            )}
          </ol>
        )}
        {ended && !thread.archived && (
          <div className="thread-note">
            <Notice title="This thread's session ended" action={canEdit ? { label: "Continue in a new session", run: () => void pick.start(thread) } : undefined}>
              {`${ended} stopped. A new session reads this thread first.`}
            </Notice>
          </div>
        )}
        <div ref={end} />
      </div>
      {thread.archived ? (
        <div className="composer archived">
          <Notice title="Archived" action={canEdit ? { label: "Unarchive", run: onUnarchive } : undefined}>
            Unarchive it to write here. Its next message starts a session.
          </Notice>
        </div>
      ) : canEdit && (
        <form className="field composer" aria-label="Write" onSubmit={submit}>
          <textarea ref={box} aria-label="Message" rows={1} placeholder="Write a message" maxLength={MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
          <SessionMenu thread={thread} pick={pick} state={state} />
          <IconButton type="submit" icon={ArrowUp02Icon} label="Send" className="send" disabled={!text.trim() || sending} />
        </form>
      )}
    </div>
  );
}

/** What the composer's session menu does with the open thread (Inbox's bindTo and release). */
type SessionPick = { start: (t: Thread) => Promise<void>; attach: (t: Thread, id?: string) => Promise<void>; detach: (t: Thread) => Promise<void> };

/**
 * The composer's session menu, as Board's composer has its agent picker: the thread's session, the others that have
 * this file open (read as it opens), New session…, Another session… (Alto's picker of the person's live sessions), and
 * Detach.
 */
function SessionMenu({ thread, pick, state }: { thread: Thread; pick: SessionPick; state?: AgentSession["state"] }) {
  const [open, setOpen] = useState<AgentSession[]>();
  const read = (shown: boolean) => {
    if (!shown) return;
    alto.agents.list().then(setOpen, () => setOpen([]));
  };
  const bound = thread.session;
  const others = (open ?? []).filter((s) => s.id !== bound?.id);
  return (
    <Menu
      label="Session"
      tip={bound ? sessionWords(bound) : "Session"}
      side="top"
      align="end"
      width={280}
      onOpenChange={read}
      trigger={<button type="button" className="ib composer-session" aria-label="Session">{bound ? <Dot state={open?.find((s) => s.id === bound.id)?.state ?? state} /> : <Icon name={ComputerIcon} />}</button>}
    >
      {bound && (
        <Item checked media={<Dot state={open?.find((s) => s.id === bound.id)?.state ?? state} />} end={bound.host || undefined} onSelect={() => {}}>
          {bound.name}
        </Item>
      )}
      {others.map((s) => (
        <Item key={s.id} media={<Dot state={s.state} />} end={s.host || undefined} onSelect={() => void pick.attach(thread, s.id)}>
          {s.name}
        </Item>
      ))}
      {(bound || others.length > 0) && <Line />}
      <Item icon={Add01Icon} onSelect={() => void pick.start(thread)}>
        New session…
      </Item>
      <Item icon={Link01Icon} onSelect={() => void pick.attach(thread)}>
        Another session…
      </Item>
      {bound && (
        <>
          <Line />
          <Item icon={Unlink01Icon} onSelect={() => void pick.detach(thread)}>
            Detach
          </Item>
        </>
      )}
    </Menu>
  );
}

function Alone({ children }: { children: string }) {
  return (
    <div className="alone" role="alert">
      <p>{children}</p>
    </div>
  );
}

/** The person's Inbox, their home file; signed out there is none, since its agents run on their account. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  try {
    const id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Inbox" }))?.ids[0];
    if (!id) return { problem: "Open Inbox from Alto's Home." };
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out") return { problem: "Sign in to talk to your agents." };
    return { problem: errorText(e) };
  }
}

void start().then(({ worker, problem }) => createRoot(document.getElementById("root")!).render(worker ? <LiveInbox worker={worker} /> : <Alone>{problem ?? ""}</Alone>));
