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
// The state and commands are the file's Statewire host's, over cloudTransport; nothing is kept
// here. Agents need an account, so signed out there is no inbox. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md), in Stickies' and Welcome's words.
import "./styles.css";
import { InboxIcon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type AgentSession, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { asSeen } from "alto-ui/as-seen";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { shortcutKey } from "alto-ui/keys";
import { Confirm, Icon, Toasts, Waiting, type Connection, type Toast } from "alto-ui/kit";
import { Panels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { TRY_AGAIN, useOnce } from "alto-ui/once";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import { allSeen, seenIn, titleFrom, type State, type Thread } from "../shared/inbox";
import type { Commands } from "../backend/src/host";
import { BRIEF, endedAlready, sessionWords, useSessionCleanup, useSessions, type SessionPick } from "./sessions";
import { Bar, dayOf, EMPTY, ThreadList, ThreadView, type Box } from "./thread-view";

type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };

/** The id of the notice that a session couldn't be ended: there is one, however often it is tried. */
const ENDING = -1;

/** This page's changes the file hasn't answered yet: a thread and the person's words show at once. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const now = Date.now();
  if (command.method === "newThread") {
    const [id] = command.params;
    if (!draft.threads.some((t) => t.id === id)) draft.threads.unshift({ id, title: "", at: now, lastAt: now });
    return;
  }
  if (command.method === "remove") {
    const [id, saw] = command.params;
    if (!allSeen(draft, id, saw)) return;
    draft.threads = draft.threads.filter((t) => t.id !== id);
    draft.messages = draft.messages.filter((m) => m.thread !== id);
    return;
  }
  if (command.method === "ended") {
    const [id] = command.params;
    if (draft.ending) draft.ending = draft.ending.filter((s) => s.id !== id);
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
    if (thread.session && thread.session.id !== command.params[1].id && !asSeen(thread.session.id, command.params[2])) return;
    thread.session = command.params[1];
    delete thread.endedSession;
  }
  if (command.method === "archive") {
    if (!allSeen(draft, thread.id, command.params[1])) return;
    thread.archived = now;
    delete thread.session;
    delete thread.endedSession;
  }
  if (command.method === "unarchive") delete thread.archived;
  if (command.method === "unbind" && thread.session && asSeen(thread.session.id, command.params[1])) delete thread.session;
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
  const { state, commands, connection, outbox } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  if (!state) return <Waiting connection={connection} worker={worker} what="threads" />;
  return <Inbox state={state} send={commands} outbox={outbox} canEdit={canEdit} connection={connection} />;
}

/**
 * The inbox: its threads in the sidebar, newest first and grouped by day, and the open thread with its composer. The
 * first message of a thread without a session starts one (alto.agents.start), and deleting a thread ends the session
 * it started.
 */
function Inbox({ state, send, outbox, canEdit, connection }: { state: State; send: Send; outbox: StatewireClient.Outbox; canEdit: boolean; connection: Connection }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [picked, setPicked] = useState<string>();
  /** The thread open now, picked or not. */
  const [last, setLast] = useState<string>();
  const [deleting, setDeleting] = useState<Thread>();
  const [ending, setEnding] = useState<Thread>();
  const [archiving, setArchiving] = useState<{ thread: Thread; offline: boolean }>();
  const [fresh, setFresh] = useState(0);
  // Newest first; the thread picked or written in (an archived one too), or the one already open until it is archived, or the
  // newest one not archived, and one deleted elsewhere hands over to that.
  const threads = [...state.threads].sort((a, b) => b.lastAt - a.lastAt);
  const active = threads.filter((t) => !t.archived);
  const thread = threads.find((t) => t.id === picked) ?? active.find((t) => t.id === last) ?? active[0];
  if (thread?.id !== last) setLast(thread?.id);
  // A thread whose session ended keeps it (endedSession, the file's), and says so until it has another. Alto tells the
  // file as it ends (onSessionEnded); a page that hears it end first says so too (only an end heard live: alto.agents
  // lists the viewer's own sessions, not the file's, so one missing from it may be another editor's, still live); and
  // one that ended while the file couldn't be told is settled as the page starts (settle).
  const sessions = useSessions(
    state.threads.some((t) => t.session) || !!state.ending?.length,
    (id) => void run(send.ended(id)),
    async (live) => void (await send.settle(live)),
  );
  const { why, dismiss: dismissEnding } = useSessionCleanup(state, sessions, canEdit, send.ended);
  const notices = useMemo<Toast[]>(() => (why ? [...toasts, { id: ENDING, text: "The thread's session couldn't be ended yet", detail: `Its agent may go on. Inbox tries again while it is open. ${why}`, problem: true }] : toasts), [toasts, why]);

  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  /** Whether it worked; what went wrong is said. */
  const run = (work: Promise<unknown>) =>
    work.then(
      () => true,
      (e: unknown) => (problem(e), false),
    );

  /** What is written in each thread's box and not sent, or on its way (`sending`): it is there again when the person comes back to the thread. */
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  /** The threads this page deleted, and those it made that the file doesn't have yet: what stands in their boxes stays there. */
  const [apart] = useState(() => new Set<string>());
  /** The thread shown last. */
  const shown = useRef<string>(undefined);
  // One deleted somewhere else: what was being written there goes to a new one.
  useEffect(() => {
    if (!canEdit) return;
    for (const [id, { text }] of Object.entries(boxes)) {
      if (apart.has(id) || !text.trim() || state.threads.some((t) => t.id === id)) continue;
      setBoxes(({ [id]: _, ...rest }) => rest);
      newThread(text, id === shown.current);
      setToasts((all) => [...all, { id: Date.now(), text: "That thread was deleted since, so what you wrote is in a new one.", problem: true }]);
    }
    shown.current = thread?.id;
  });
  function newThread(text?: string, open = true) {
    const id = crypto.randomUUID();
    if (text) setBoxes((all) => ({ ...all, [id]: { text } }));
    apart.add(id);
    void run(send.newThread(id)).then((made) => made && apart.delete(id));
    if (!open) return;
    setPicked(id);
    setFresh((n) => n + 1);
  }
  // ⌘N, where the browser lets the page have it.
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && shortcutKey(e) === "n") {
        e.preventDefault();
        newThread();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const once = useOnce(outbox);
  /** By thread, the session started for it whose bind the file hasn't answered. */
  const begun = useRef(new Map<string, string>()).current;
  /**
   * Sends the person's words in `t`: a thread without a session starts one first (Alto's sheet; cancelled, nothing is
   * sent and the words stay typed), and is bound to it before the words go, so its agent hears them.
   */
  async function say(t: Thread, text: string): Promise<boolean> {
    setToasts([]);
    try {
      if (!t.session) {
        // One started before, and not known to be bound, is taken while it is there: trying again starts no second one.
        const was = begun.get(t.id);
        const started = (was ? (await alto.agents.list()).find((s) => s.id === was) : undefined) ?? (await alto.agents.start({ name: t.title || titleFrom(text), brief: BRIEF }));
        if (!started) return false;
        begun.set(t.id, started.id);
        await send.bind(t.id, { id: started.id, name: started.name, host: started.host, provider: started.provider }, "");
        begun.delete(t.id);
      }
      await once(t.id, (id) => send.say(t.id, id, text));
      return true;
    } catch (e) {
      // Deleted somewhere else since: the page says so as it goes, and the words are in a new one.
      if (refusedAs(e) !== "not-found") problem(carriedOut(e) ? new Error(TRY_AGAIN) : e);
      return false;
    }
  }

  /** Sends what stands in `t`'s box. Once sent, the box empties, unless something new was typed in it meanwhile. */
  async function submit(t: Thread): Promise<boolean> {
    const sent = boxes[t.id]?.text ?? "";
    if (!sent.trim() || boxes[t.id]?.sending) return false;
    setBoxes((all) => ({ ...all, [t.id]: { text: sent, sending: true } }));
    const ok = await say(t, sent);
    setBoxes((all) => {
      const now = all[t.id];
      return now ? { ...all, [t.id]: { text: ok && now.text === sent ? "" : now.text } } : all;
    });
    return ok;
  }

  /**
   * Whether `t`'s session is the viewer's own and Inbox started it, so they may end it: one of their sessions with this
   * file (alto.agents lists only theirs) that it started. Another editor's stays theirs to end.
   */
  const mayEnd = (t?: Thread) => !!t?.session && sessions.get(t.session.id)?.startedHere === true;

  /** Deletes a thread; once the file has, its session ends too (state.ending), and is in the viewer's Trash. */
  async function remove(t: Thread) {
    apart.add(t.id);
    // Refused, it is there again: so is the person, unless they went on.
    if (t.id === thread?.id) setPicked(t.id);
    if (!(await run(send.remove(t.id, seenIn(state, t.id))))) apart.delete(t.id);
  }
  /** Ends `t`'s session; one already gone just lets go of the thread. */
  async function end(t: Thread) {
    if (!t.session) return;
    if (await run(alto.agents.end(t.session.id).catch(endedAlready))) await run(send.unbind(t.id, t.session.id));
  }

  /** Hands `t` to `session` (the thread.bound event tells its agent), and lets go of the one it leaves. */
  async function bindTo(t: Thread, session: AgentSession) {
    const left = t.session;
    if (left?.id === session.id) return;
    await send.bind(t.id, { id: session.id, name: session.name, host: session.host, provider: session.provider }, left?.id ?? "");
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
      await send.unbind(t.id, left.id);
      await release(left.id, t.id);
    } catch (e) {
      problem(e);
    }
  }
  const pick: SessionPick = { start: startFor, attach: attachTo, detach };

  /**
   * Archives `t`, and once the file has, its session ends too (state.ending): Inbox's own is ended, one it joined is let
   * go (detached), and one another thread still uses stays. Ending one whose agent works, or may work on a computer that is offline, waits for the person to say stop it (`stop`); the
   * others archive at once, since their agent goes on.
   */
  async function archive(t: Thread, stop = false) {
    const saw = seenIn(state, t.id);
    try {
      const s = t.session;
      if (s) {
        const live = (await alto.agents.list()).find((x) => x.id === s.id);
        const shared = state.threads.some((x) => x.id !== t.id && !x.archived && x.session?.id === s.id);
        const ends = !shared && live?.startedHere === true;
        // Offline: what it said before its computer went is no longer known, and it may still be at work there.
        if (ends && (live?.state === "working" || live?.state === "offline") && !stop) return setArchiving({ thread: t, offline: live.state === "offline" });
      }
      const open = t.id === thread?.id;
      // They may have gone to another thread meanwhile: that one stays.
      if (open) setPicked((now) => (now === picked || now === t.id ? undefined : now));
      try {
        await send.archive(t.id, saw);
      } catch (e) {
        // It stays: the person is back where they were, unless they went on.
        if (open) setPicked((now) => now ?? t.id);
        throw e;
      }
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
          main: <Bar thread={thread} canEdit={canEdit} mayEnd={mayEnd(thread)} state={thread?.session ? sessions.get(thread.session.id)?.state : undefined} onAdd={() => newThread()} onDelete={setDeleting} onEnd={setEnding} onDetach={(t) => void detach(t)} onShow={(t) => t.session && void run(alto.agents.show(t.session.id))} onArchive={(t) => void archive(t)} onUnarchive={(t) => void run(send.unarchive(t.id))} />,
        }}
        left={sidebar}
      >
        {!thread ? (
          <div className="thread">
            <div className="alone">
              <p>{canEdit ? "No threads yet. Start one and an agent on your host answers it here." : "No threads yet."}</p>
              {canEdit && (
                <button type="button" className="solid-btn" onClick={() => newThread()}>
                  New thread
                </button>
              )}
            </div>
          </div>
        ) : (
          thread && <ThreadView key={thread.id} thread={thread} messages={state.messages.filter((m) => m.thread === thread.id)} box={boxes[thread.id] ?? EMPTY} onType={(text) => (setPicked(thread.id), setBoxes((all) => ({ ...all, [thread.id]: { ...all[thread.id], text } })))} ending={state.ending ?? []} canEdit={canEdit} focus={fresh} pick={pick} state={thread.session ? sessions.get(thread.session.id)?.state : undefined} ended={!thread.session && thread.endedSession ? sessionWords(thread.endedSession) : undefined} onSend={() => submit(thread)} onUnarchive={() => void run(send.unarchive(thread.id))} />
        )}
      </Panels>
      <Confirm open={!!deleting} onOpenChange={(open) => !open && setDeleting(undefined)} title="Delete this thread?" action="Delete" onAction={() => void remove(deleting!)}>
        {mayEnd(deleting) ? "Its messages are gone for good, and its session ends too." : "Its messages are gone for good."}
      </Confirm>
      <Confirm open={!!archiving} onOpenChange={(open) => !open && setArchiving(undefined)} title={archiving?.offline ? "Stop the agent?" : "The agent is working"} action="Stop and archive" onAction={() => void archive(archiving!.thread, true)}>
        {archiving?.offline
          ? "Its host is offline, and the agent may still be working. Archiving ends its session now, and the agent stops once the host is back."
          : "Archiving now stops it mid-turn and ends its session. The thread moves to Archived."}
      </Confirm>
      <Confirm open={!!ending} onOpenChange={(open) => !open && setEnding(undefined)} title="End this session?" action="End session" onAction={() => void end(ending!)}>
        Its agent stops, and the session is in Trash for 30 days. The thread stays here.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={notices} onClose={(id) => (id === ENDING ? dismissEnding() : setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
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
