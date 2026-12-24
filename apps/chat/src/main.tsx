// Chat's page: the person's conversations with the assistant, which makes apps for them. The conversations are the
// person's home file (backend/src/host.ts): the list is its state, and what was said in one is asked for as it opens.
// The page itself answers (assistant.ts), on the person's own model, and writes the answer to the file as it goes; an
// answer goes on while another conversation is open, and stops with the page.
//
// It runs in a tab of its own and beside another app (a narrow panel), so everything works at 320px. Drawn with the kit
// (alto-ui/kit, .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, AiMagicIcon, ArrowDown01Icon, ArrowUp02Icon, Attachment01Icon, AudioWave01Icon, BookOpen01Icon, Cancel01Icon, Clock01Icon, Copy01Icon, Delete02Icon, File01Icon, Folder01Icon, LeftToRightListBulletIcon, PackageIcon, PencilEdit02Icon, RefreshIcon, SourceCodeIcon, StopIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type AssistantContext, type EmbeddedSelection, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { copyText } from "alto-ui/clipboard";
import { keep, kept } from "alto-ui/kept";
import { type AnyIcon, Confirm, Icon, IconButton, Item, Line, Menu, Notice, ShimmerText, Sidebar, SidebarGroup, SidebarItem, Skeleton, Toasts, Trace, TraceStep, Waiting, type Toast } from "alto-ui/kit";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import { someIdeas } from "../../../workers/dashboard/src/lib/dev-ideas.ts";
import { chatModel, CLAUDE_MODELS, DEFAULT_CHAT_MODEL, GPT_MODELS } from "../../../workers/dashboard/src/lib/dev-models.ts";
import type { Attached, Head, Message, Part, State, Stop } from "../backend/src/chat";
import type { Commands } from "../backend/src/host";
import { answer, type Progress } from "./assistant";
import { canDictate, dictate } from "./dictate";
import { ACCEPT, attach } from "./files";
import { countOld, moveOld } from "./old";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const newId = () => crypto.randomUUID();
type Answer = Extract<Message, { from: "assistant" }>;
type Step = Extract<Part, { type: "step" }>;

/** This device, so a page knows whether an answer is written here: then its lock says whether it still is. */
const DEVICE = (() => {
  const id = kept<string>("device") ?? newId();
  keep("device", id);
  return id;
})();
/** What the page that writes an answer in `chat` holds while it does. */
const lockOf = (chat: string) => `chat:${chat}`;

/** An answer written on another device is taken for stopped once nothing came of it for this long. */
const QUIET_MS = 4 * 60_000;

/** The conversation the address names (/c/<id>), so a link to one opens it. */
const named = () => /^\/c\/([A-Za-z0-9_-]+)$/.exec(location.pathname)?.[1];
/** The conversation that just made an app, for the panel Alto opens beside it, whose page may only start then. */
const justMade = () => {
  const made = kept<{ chat: string; at: number }>("made");
  return made && Date.now() - made.at < 60_000 ? made.chat : undefined;
};

function Live({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  if (!state) return <Waiting connection={connection} worker={worker} what="conversations" />;
  return <Chats state={state} commands={commands} connection={connection} canEdit={canEdit} worker={worker} />;
}

type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<Awaited<ReturnType<Commands[K]>>> };

/** A conversation as this page has it: its messages at a revision of the file's, or why they couldn't be read. */
interface Held {
  messages: Message[];
  rev: number;
  failed?: string;
}
/** An answer being written, by this page or another here. */
interface Run {
  stop(): void;
  now: Progress;
}

/**
 * Chat's pages in this browser: the one in a tab and the one in the assistant's panel. The one that answers tells the
 * others how far it is, as another may be what the person looks at: the panel, once a new app is shown beside it.
 */
type Told = { chat: string; now: Progress | null } | { stop: string } | { look: string };
const pages = new BroadcastChannel("chat-pages");
const tellPages = (what: Told) => pages.postMessage(what);

async function readAll(worker: LiveWorker, chat: string): Promise<Message[]> {
  const all: Message[] = [];
  for (let after: number | undefined = 0; after !== undefined; ) {
    const got: { messages: Message[]; next?: number } = await worker.call("messages", chat, after);
    all.push(...got.messages);
    after = got.next;
  }
  return all;
}

function Chats({ state, commands, connection, canEdit, worker }: { state: State; commands: Send; connection: Parameters<typeof Toasts>[0]["connection"]; canEdit: boolean; worker: LiveWorker }) {
  const [open, setOpen] = useState(() => named() ?? justMade());
  const [held, setHeld] = useState<Record<string, Held>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  /** Answers other pages here are writing. */
  const [others, setOthers] = useState<Record<string, Progress>>({});
  // What the person has in front, while Alto shows this page beside it.
  const [front, setFront] = useState<AssistantContext | null>(null);
  const [selection, setSelection] = useState<EmbeddedSelection | null>(null);
  /** The selection that went along with a message, or was taken off: not offered again. */
  const [left, setLeft] = useState<EmbeddedSelection | null>(null);
  useEffect(() => alto.onAssistantContext(setFront), []);
  useEffect(() => alto.onSelection(setSelection), []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [deleting, setDeleting] = useState<Head>();
  const [model, setModel] = useState(() => chatModel(kept<string>("model") ?? DEFAULT_CHAT_MODEL).id);
  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  // As they are now, for what goes on after a render.
  const now = useRef({ state, runs, held, front });
  now.current = { state, runs, held, front };

  const head = state.chats.find((c) => c.id === open);
  const shown = open ? held[open] : undefined;
  // One deleted elsewhere, or an address of none, is a new conversation.
  const fresh = !head && !shown;
  const go = useCallback((id: string | undefined) => {
    setOpen(id);
    history.replaceState(null, "", id ? `/c/${id}` : "/");
  }, []);
  useEffect(() => {
    if (!open || head || runs[open]) return;
    // Its first message may be on its way to the file.
    const gone = setTimeout(() => {
      if (now.current.held[open]?.rev === 0) return;
      setHeld(({ [open]: _, ...rest }) => rest);
      go(undefined);
    }, 0);
    return () => clearTimeout(gone);
  }, [open, head, runs, go]);

  const running: Run | undefined = open ? (runs[open] ?? (others[open] && { now: others[open], stop: () => tellPages({ stop: open }) })) : undefined;
  useEffect(() => {
    const hear = ({ data }: MessageEvent<Told>) => {
      if ("stop" in data) now.current.runs[data.stop]?.stop();
      else if ("look" in data) go(data.look);
      else setOthers(({ [data.chat]: _, ...rest }) => (data.now ? { ...rest, [data.chat]: data.now } : rest));
    };
    pages.addEventListener("message", hear);
    return () => pages.removeEventListener("message", hear);
  }, [go]);

  // Read as it opens, and again when another page changed it. This page's own answer is newer than the file's.
  const stale = !!open && !!head && !runs[open] && shown?.rev !== head.rev;
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!stale || !open || !head) return;
    let current = true;
    const rev = head.rev;
    readAll(worker, open).then(
      (messages) => current && !now.current.runs[open] && setHeld((all) => ({ ...all, [open]: { messages, rev } })),
      (e: unknown) => current && setHeld((all) => ({ ...all, [open]: { messages: all[open]?.messages ?? [], rev, failed: errorText(e) } })),
    );
    return () => void (current = false);
  }, [stale, open, head?.rev, worker, again]);

  /** A message of `chat` on this page, and in the file: the revision the file has then. */
  const put = (chat: string, message: Message) => setHeld((all) => {
    const messages = all[chat]?.messages ?? [];
    const next = messages.some((m) => m.id === message.id) ? messages.map((m) => (m.id === message.id ? message : m)) : [...messages, message];
    return { ...all, [chat]: { messages: next, rev: all[chat]?.rev ?? 0 } };
  });
  const save = async (chat: string, message: Message) => {
    const { rev } = await commands.write(chat, message);
    setHeld((all) => (all[chat] ? { ...all, [chat]: { ...all[chat], rev: Math.max(rev, all[chat].rev) } } : all));
  };

  /** Asks the model about `messages`, and keeps what it answers under `id`. */
  async function run(chat: string, messages: Message[], id: string, about?: Head["made"]) {
    if (now.current.runs[chat]) return;
    const stop = new AbortController();
    let progress: Progress = { parts: [] };
    const show = () => {
      setRuns((all) => ({ ...all, [chat]: { stop: () => stop.abort(), now: progress } }));
      tellPages({ chat, now: progress });
    };
    const message = (extra: Partial<Answer>): Answer => ({ id, from: "assistant", parts: progress.parts, ...(progress.model && !sameModel(model, progress.model) && { model: progress.model }), ...extra });
    // One write at a time, the newest last; a failed one is made up for by the next, and the last one says so.
    let writing: Promise<unknown> = Promise.resolve();
    const write = (extra: Partial<Answer>) => (writing = writing.then(() => save(chat, message(extra))));
    show();
    // Held as long as this page is there and answers, so another one here knows.
    let done = () => {};
    void navigator.locks.request(lockOf(chat), () => new Promise<void>((resolve) => (done = resolve)));
    void write({ going: DEVICE }).catch(() => {});
    const work = {
      made: about ?? now.current.state.chats.find((c) => c.id === chat)?.made,
      make(made: { id: string; name: string }) {
        work.made = made;
        // Alto shows it, with the assistant's panel beside it: that page goes to this conversation.
        keep("made", { chat, at: Date.now() });
        tellPages({ look: chat });
        void commands.about(chat, made).catch(problem);
      },
    };
    let ended: Stop | undefined;
    try {
      await answer({
        messages, model, work, front: inFront(now.current.front), signal: stop.signal,
        tell: (next) => {
          progress = next;
          show();
          if (next.stepped) void write({ going: DEVICE }).catch(() => {});
        },
      });
    } catch (e) {
      ended = stop.signal.aborted ? { code: "stopped", message: "Stopped." } : { code: e instanceof CloudError ? e.code : "error", message: errorText(e) };
    }
    const last = message(ended ? { stop: ended } : {});
    put(chat, last);
    await writing.catch(() => {});
    await save(chat, last).catch((e: unknown) => !(e as { code?: string })?.code?.includes("gone") && problem(e));
    done();
    tellPages({ chat, now: null });
    setRuns(({ [chat]: _, ...rest }) => rest);
  }

  async function ask(text: string, files: Attached[]): Promise<boolean> {
    const chat = !fresh && open ? open : newId();
    const message: Message = { id: newId(), from: "person", text, ...(files.length && { files }) };
    const messages = [...(held[chat]?.messages ?? []), message];
    put(chat, message);
    go(chat);
    try {
      await save(chat, message);
    } catch (e) {
      // Not kept: the words go back to the box.
      setHeld((all) => ({ ...all, [chat]: { ...all[chat]!, messages: all[chat]!.messages.filter((m) => m.id !== message.id) } }));
      if (chat !== open) go(undefined);
      problem(e);
      return false;
    }
    // A new conversation beside a draft Chat may change is about that draft.
    const made = fresh && front?.draft ? { id: front.draft, name: front.app.name } : undefined;
    if (made) await commands.about(chat, made).catch(problem);
    void run(chat, messages, newId(), made);
    return true;
  }
  /** The last answer again, in its place; or one where a page closed before there was any. */
  const retry = () => {
    const all = shown!.messages;
    const last = all[all.length - 1]!;
    const before = last.from === "assistant" ? all.slice(0, -1) : all;
    if (last.from === "assistant") setHeld((h) => ({ ...h, [open!]: { ...h[open!]!, messages: before } }));
    void run(open!, before, last.from === "assistant" ? last.id : newId());
  };

  async function remove(chat: Head) {
    runs[chat.id]?.stop();
    try {
      await commands.remove(chat.id);
      setHeld(({ [chat.id]: _, ...rest }) => rest);
      if (chat.id === open) go(undefined);
    } catch (e) {
      problem(e);
    }
  }

  // Alto starts the page again for a new build only while no answer is being written.
  const busy = Object.keys(runs).length > 0;
  useEffect(() => alto.onRestart(() => (busy ? false : undefined)), [busy]);

  // Conversations of Alto's own chat in this browser: asked about once, and from the list any time after a no.
  const [old, setOld] = useState<{ count: number; asked: boolean; done?: number }>();
  useEffect(() => {
    const said = kept<"no" | "moved">("old-chats");
    if (canEdit && said !== "moved") void countOld().then((count) => count && setOld({ count, asked: said === "no" }), () => {});
  }, [canEdit]);
  async function move() {
    setOld((o) => o && { ...o, done: 0 });
    try {
      const n = await moveOld(commands.bring, (done, count) => setOld({ count, asked: true, done }));
      keep("old-chats", "moved");
      setOld(undefined);
      setToasts([{ id: Date.now(), text: `${conversations(n)} moved to your account.` }]);
    } catch (e) {
      setOld((o) => o && { ...o, asked: true, done: undefined });
      problem(e);
    }
  }

  const pick = (id: string) => {
    keep("model", id);
    setModel(id);
  };
  return (
    <>
      <Panels
        glassHeader
        headers={{ left: <span className="chat-name"><AppName /></span>, main: <Bar head={head} here={!!head?.made && front?.draft === head.made.id} canEdit={canEdit} onNew={() => go(undefined)} onDelete={setDeleting} onProblem={problem} /> }}
        left={<List old={old?.asked ? old : undefined} onMove={() => void move()} chats={state.chats} open={open} running={{ ...others, ...runs }} onOpen={go} />}
      >
        <section className="chat" aria-label={head?.title ?? "New conversation"}>
          {fresh ? (
            <Hello canEdit={canEdit} onPick={(text) => void ask(text, [])}>
              {old && !old.asked && (
                <Notice icon={Clock01Icon} title={`Move your ${conversations(old.count)} from Alto's earlier chat here?`}>
                  <p>They are only in this browser. Moved to your account, they are on all your devices. They stay in this browser too.</p>
                  <p className="chat-ways">
                    <button type="button" className="outline-btn" onClick={() => void move()}>Move them</button>
                    <button type="button" className="muted-btn" onClick={() => (keep("old-chats", "no"), setOld({ ...old, asked: true }))}>Not now</button>
                  </p>
                </Notice>
              )}
            </Hello>
          ) : (
            <Thread
              key={open}
              chat={open!}
              held={shown}
              running={running}
              at={head?.at ?? Date.now()}
              canEdit={canEdit}
              onRetry={retry}
              onReload={() => (setHeld((all) => ({ ...all, [open!]: { ...all[open!]!, rev: -1, failed: undefined } })), setAgain((n) => n + 1))}
            />
          )}
          {canEdit && <Composer key={fresh ? "to-new" : `to-${open}`} chat={fresh ? "new" : open!} empty={fresh} running={running} waiting={!fresh && !shown} model={model} onModel={pick} onSend={ask} onStop={() => running?.stop()} quote={selection !== left ? selection : null} onQuoted={(gone) => setLeft(gone ? selection : null)} about={fresh && front?.draft ? front.app.name : undefined} onProblem={problem} mayRestart={() => !Object.keys(now.current.runs).length} />}
        </section>
      </Panels>
      <Confirm open={!!deleting} onOpenChange={(on) => !on && setDeleting(undefined)} title="Delete this conversation?" action="Delete" onAction={() => remove(deleting!)}>
        {deleting?.made ? `It is gone on all your devices. The draft of ${deleting.made.name} stays in your Library.` : "It is gone on all your devices."}
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** Whether `answered`, a provider's own id, is the model that was asked for. */
const sameModel = (asked: string, answered: string) => {
  const plain = (id: string) => id.replace(/^.*\//, "").replace(/\./g, "-");
  return plain(answered).startsWith(plain(asked)) || plain(asked).startsWith(plain(answered));
};

const conversations = (n: number) => `${n} ${n === 1 ? "conversation" : "conversations"}`;

/** "Today", "Yesterday", or the day: how the sidebar groups conversations. */
function dayOf(at: number): string {
  const day = new Date(at).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  if (day === today) return "Today";
  if (day >= today - 90_000_000) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function List({ old, onMove, chats, open, running, onOpen }: { /** What is left in Alto's own chat here; `done`: how many of them moved, while they move. */ old?: { count: number; done?: number }; onMove: () => void; chats: Head[]; open?: string; running: Record<string, unknown>; onOpen: (id: string) => void }) {
  const { closeSheet } = usePanels();
  const days = new Map<string, Head[]>();
  for (const c of [...chats].sort((a, b) => b.at - a.at)) days.set(dayOf(c.at), [...(days.get(dayOf(c.at)) ?? []), c]);
  return (
    <Sidebar label="Conversations">
      {!chats.length && !old && <p className="chat-none">No conversations yet.</p>}
      {old && (
        <SidebarGroup label="Alto's earlier chat">
          {old.done !== undefined ? <p className="chat-none" role="status">Moving {old.done} of {old.count}</p> : <SidebarItem icon={Clock01Icon} onClick={onMove}>Move {conversations(old.count)} here</SidebarItem>}
        </SidebarGroup>
      )}
      {[...days].map(([day, some]) => (
        <SidebarGroup key={day} label={day}>
          {some.map((c) => (
            <SidebarItem key={c.id} selected={c.id === open} note={running[c.id] ? "…" : undefined} onClick={() => (onOpen(c.id), closeSheet())}>
              {c.title}
            </SidebarItem>
          ))}
        </SidebarGroup>
      ))}
    </Sidebar>
  );
}

/** Over the conversation: a new one, this one's name with what can be done to it, and across from them its app. */
function Bar({ head, here, canEdit, onNew, onDelete, onProblem }: { head?: Head; /** Its app is what Alto shows beside this. */ here: boolean; canEdit: boolean; onNew: () => void; onDelete: (head: Head) => void; onProblem: (e: unknown) => void }) {
  const show = () => alto.drafts.open(head!.made!.id).catch((e: unknown) => onProblem(e instanceof CloudError && e.code === "no-draft" ? new Error(`${head!.made!.name} isn't in this browser: it was deleted, or made in another one.`) : e));
  return (
    <div className="chat-bar">
      <div className="bar-side">
        {canEdit && head && (
          <div className="pill">
            <IconButton icon={Add01Icon} label="New conversation" onClick={onNew} />
          </div>
        )}
        {head &&
          (canEdit ? (
            <Menu label="Conversation" trigger={<button type="button" className="pill is-words chat-title"><span>{head.title}</span></button>}>
              <Item icon={Delete02Icon} danger onSelect={() => onDelete(head)}>Delete conversation</Item>
            </Menu>
          ) : (
            <p className="pill is-words chat-title"><span>{head.title}</span></p>
          ))}
      </div>
      <div className="bar-side">
        {!canEdit && <p className="pill is-words"><span>View only</span></p>}
        {head?.made && !here && (
          <button type="button" className="pill is-words chat-app" onClick={() => void show()}>
            <Icon name={PackageIcon} />
            <span>Open {head.made.name}</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** A new conversation: the assistant's face, and a few apps to ask for, or what it asks first (`children`). */
function Hello({ canEdit, onPick, children }: { canEdit: boolean; onPick: (text: string) => void; children?: ReactNode }) {
  const [ideas] = useState(() => someIdeas(4));
  return (
    <div className="chat-hello">
      <img src="/icon.svg" alt="" width={56} height={56} />
      <h1>What do you want to make?</h1>
      {children}
      {canEdit && !children && (
        <ul>
          {ideas.map((idea) => (
            <li key={idea.label}>
              <button type="button" className="pill is-words" onClick={() => onPick(idea.ask)}><span>{idea.label}</span></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Thread({ chat, held, running, at, canEdit, onRetry, onReload }: { chat: string; held?: Held; running?: Run; at: number; canEdit: boolean; onRetry: () => void; onReload: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // The newest words stay in view until the person scrolls away from them.
  const follow = useRef(true);
  /** Where this put it last: above that, the person scrolled, whether the browser has said so yet or not. */
  const put = useRef(0);
  useLayoutEffect(() => {
    const el = box.current!;
    if (el.scrollTop < put.current - 4) follow.current = false;
    if (follow.current) el.scrollTop = el.scrollHeight;
    put.current = el.scrollTop;
  });
  const messages = held?.messages ?? [];
  const last = messages[messages.length - 1];
  // Being written by another page: one here holds its lock, and one on another device goes on writing.
  const going = !running && last?.from === "assistant" ? last.going : undefined;
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!going) return;
    let gone = false;
    const look = async () => {
      const over = going === DEVICE ? !(await navigator.locks.query()).held?.some((l) => l.name === lockOf(chat)) : Date.now() - at > QUIET_MS;
      if (!gone) setQuiet(over);
    };
    void look();
    const timer = setInterval(() => void look(), 3000);
    return () => ((gone = true), clearInterval(timer));
  }, [going, chat, at]);
  return (
    <div
      className="chat-scroll"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {!held ? (
        <div className="chat-messages" role="status" aria-label="Opening the conversation">
          <Skeleton width="60%" height={16} />
          <Skeleton width="80%" height={16} />
          <Skeleton width="45%" height={16} />
        </div>
      ) : (
        <ol className="chat-messages" aria-label="Messages">
          {held.failed && <li><Notice tone="problem" title="This conversation can't be read" action={{ label: "Try again", run: onReload }}>{held.failed}</Notice></li>}
          {messages.map((m) => (m.from === "person" ? <Asked key={m.id} message={m} /> : running && m.id === last?.id && m.going ? null : <Answered key={m.id} parts={m.parts} model={m.model} onAgain={canEdit && !running && m.id === last?.id && !m.going && !m.stop ? onRetry : undefined} />))}
          {running && <Answered parts={running.now.parts} doing={running.now.doing} live />}
          {going && !quiet && <li><ShimmerText>{going === DEVICE ? "Answering in another window" : "Answering on another device"}</ShimmerText></li>}
          {!running && last?.from === "assistant" && last.stop && <li><Why stop={last.stop} onRetry={canEdit ? onRetry : undefined} /></li>}
          {!running && (going ? quiet : last?.from === "person") && <li><Why stop={{ code: "closed", message: "Chat closed before this was answered." }} onRetry={canEdit ? onRetry : undefined} /></li>}
        </ol>
      )}
    </div>
  );
}

function Asked({ message }: { message: Extract<Message, { from: "person" }> }) {
  return (
    <li className="chat-asked">
      {message.files && <Files files={message.files} />}
      {message.text && <p>{message.text}</p>}
    </li>
  );
}

const Files = ({ files, onRemove }: { files: Attached[]; onRemove?: (i: number) => void }) => (
  <ul className="chat-files" aria-label="Attached">
    {files.map((f, i) => (
      <li key={i}>
        {f.type === "image" ? <img src={f.data} alt="" /> : <Icon name={File01Icon} />}
        <span>{f.name}</span>
        {onRemove && <IconButton icon={Cancel01Icon} label={`Remove ${f.name}`} onClick={() => onRemove(i)} />}
      </li>
    ))}
  </ul>
);

/** A tool as a line of the trace: while it runs, once it ran, when it couldn't. */
const TOOLS: Record<string, [icon: AnyIcon, doing: string, done: string, failed: string]> = {
  create_dev_app: [PackageIcon, "Making", "Made", "Couldn't make"],
  write_file: [PencilEdit02Icon, "Writing", "Wrote", "Couldn't write"],
  read_file: [File01Icon, "Reading", "Read", "Couldn't read"],
  delete_file: [Delete02Icon, "Deleting", "Deleted", "Couldn't delete"],
  list_files: [Folder01Icon, "Listing the files", "Listed the files", "Couldn't list the files"],
  get_app_logs: [SourceCodeIcon, "Reading the logs", "Read the logs", "Couldn't read the logs"],
  skill: [BookOpen01Icon, "Reading how to do it", "Read how to do it", "Couldn't read how to do it"],
  plan: [LeftToRightListBulletIcon, "Planning", "Planned", "Couldn't plan"],
};
const tool = (name: string) => TOOLS[name] ?? [AiMagicIcon, "Working", "Did a step", "Couldn't do a step"];
const what = ({ name, input }: Step) => {
  if (name === "create_dev_app") return String(input.name ?? "the app");
  if (name === "plan" && Array.isArray(input.steps)) return `${input.steps.length} ${input.steps.length === 1 ? "step" : "steps"}`;
  return ["write_file", "read_file", "delete_file"].includes(name) ? String(input.path ?? "a file") : "";
};

/** What came back from a step, or what was sent where that says more. */
function detail({ name, input, output }: Step): ReactNode {
  if (name === "plan" && Array.isArray(input.steps)) return <ol>{input.steps.map((s, i) => <li key={i}>{String(s)}</li>)}</ol>;
  const text = name === "write_file" ? String(input.content ?? "") : typeof output === "string" ? output : JSON.stringify(output, null, 2);
  return text && <pre tabIndex={0}>{text}</pre>;
}

/** One thing the assistant did; one that failed starts open, on why. */
function Did({ step }: { step: Step }) {
  const [icon, , done, failed] = tool(step.name);
  const bad = step.error !== undefined;
  return <TraceStep icon={icon} title={`${bad ? failed : done} ${what(step)}`.trim()} status={bad ? "failed" : undefined} defaultOpen={bad}>{(bad ? <p>{step.error}</p> : detail(step)) || undefined}</TraceStep>;
}

/** Under an answer: its words copied, and the newest one written again. */
function Under({ parts, onAgain }: { parts: Part[]; onAgain?: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const back = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(back);
  }, [copied]);
  const words = parts.flatMap((p) => (p.type === "text" ? [p.text.trim()] : [])).join("\n\n");
  if (!words && !onAgain) return null;
  return (
    <div className="chat-under" data-newest={onAgain ? "" : undefined}>
      {words && <IconButton swap size={14} icon={copied ? Tick02Icon : Copy01Icon} label={copied ? "Copied" : "Copy"} onClick={() => void copyText(words).then(() => setCopied(true), () => {})} />}
      {onAgain && <IconButton size={14} icon={RefreshIcon} label="Regenerate" onClick={onAgain} />}
    </div>
  );
}

function Answered({ parts, doing, model, live, onAgain }: { parts: Part[]; doing?: string; model?: string; live?: boolean; onAgain?: () => void }) {
  // Steps in a row are one trace.
  const groups: Part[][] = [];
  for (const p of parts) {
    const group = groups[groups.length - 1];
    if (p.type === "step" && group?.[0]?.type === "step") group.push(p);
    else groups.push([p]);
  }
  const lastText = parts[parts.length - 1]?.type === "text";
  return (
    <li className="chat-answer">
      {groups.map((group, i) => {
        const [first] = group;
        if (first!.type === "text") return <p key={i}>{first!.text}</p>;
        const steps = (group as Step[]).map((s, j) => <Did key={j} step={s} />);
        // Several are one line once the answer went on.
        const over = !live || i < groups.length - 1;
        return <Trace key={i}>{over && steps.length > 2 ? <TraceStep icon={AiMagicIcon} title={`Took ${steps.length} steps`}><Trace>{steps}</Trace></TraceStep> : steps}</Trace>;
      })}
      {live && (doing ? <Trace><TraceStep icon={tool(doing)[0]} title={tool(doing)[1]} status="running" /></Trace> : !lastText && <span role="status"><ShimmerText>Thinking</ShimmerText></span>)}
      {model && <small>Answered by {model}, not the model you picked.{!/claude/.test(model) ? "" : " ChatGPT's models need the AI Gateway app."}</small>}
      {!live && <Under parts={parts} onAgain={onAgain} />}
    </li>
  );
}

/** Why there is no answer, or not the whole of one, and what to do about it. */
function Why({ stop, onRetry }: { stop: Stop; onRetry?: () => void }) {
  const again = onRetry && { label: "Try again", run: onRetry };
  if (stop.code === "stopped") return <Notice title="Stopped" action={again} />;
  const has = /refused|gateway/i.test(stop.message);
  if (stop.code === "not-configured")
    return (
      // There is a key, but the company refused it, or the person's AI Gateway has none: Alto's words say which.
      <Notice tone="warning" title={has ? "Chat can't use your AI key" : "Chat needs an AI key"} action={again}>
        <p>{has ? stop.message : "It answers with your own key, so you pay the AI company and nobody else. Add one in Settings, then try again."}</p>
        <p className="chat-ways">
          <button type="button" className="outline-btn" onClick={() => void alto.openSettings().catch(() => {})}>Open Settings</button>
          <button type="button" className="muted-btn" onClick={() => void alto.openExternal("https://platform.claude.com/settings/keys").catch(() => {})}>Get a key from Anthropic</button>
        </p>
      </Notice>
    );
  if (stop.code === "denied")
    return (
      <Notice tone="warning" title="Chat isn't allowed to use AI" action={again}>
        <p>Allow it in Settings, under App permissions, then try again.</p>
        <p className="chat-ways"><button type="button" className="outline-btn" onClick={() => void alto.openSettings().catch(() => {})}>Open Settings</button></p>
      </Notice>
    );
  return <Notice tone={stop.code === "closed" ? undefined : "problem"} title={stop.code === "closed" ? "No answer yet" : "Chat couldn't answer"} action={again}>{stop.message}</Notice>;
}

/** What is in front, for the model: other people's words, and said so. */
function inFront(front: AssistantContext | null): string | undefined {
  if (!front || front.draft) return undefined;
  const names = JSON.stringify({ app: front.app.name, ...(front.file && { file: front.file.name }) });
  return `In Alto the person has this open beside you, by the names others gave it: ${names}. You can't read it or change it; if they ask about it, have them select or paste what they mean.`;
}

function Composer({ chat, empty, running, waiting, model, onModel, onSend, onStop, onProblem, mayRestart, quote, onQuoted, about }: {
  chat: string;
  empty: boolean;
  running?: Run;
  /** The conversation isn't read yet. */
  waiting: boolean;
  model: string;
  onModel: (id: string) => void;
  onSend: (text: string, files: Attached[]) => Promise<boolean>;
  onStop: () => void;
  onProblem: (e: unknown) => void;
  /** Whether the page may start again now: no answer is being written. */
  mayRestart: () => boolean;
  /** What is selected in the app in front; it goes along with a message, unless the person takes it off. */
  quote: EmbeddedSelection | null;
  /** It went along or was taken off, or is back as the message couldn't be kept. */
  onQuoted: (gone: boolean) => void;
  /** The draft a new conversation would be about. */
  about?: string;
}) {
  // Words not sent yet come back with the conversation, after a restart of the page too.
  const [text, setText] = useState(() => kept<string>(`text:${chat}`) ?? "");
  const type = (next: string) => (setText(next), keep(`text:${chat}`, next || undefined));
  const [files, setFiles] = useState<Attached[]>([]);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  // Ready to type, where the page has the focus already: a frame may not take it.
  useEffect(() => {
    if (document.hasFocus()) box.current!.focus();
  }, []);

  const add = async (list: Iterable<File>) => {
    for (const file of list) {
      try {
        const one = await attach(file);
        setFiles((all) => [...all, one]);
      } catch (e) {
        onProblem(e);
      }
    }
  };
  // Dictation: what is said goes after what the box had.
  const [listening, setListening] = useState<{ stop(): void }>();
  const speak = () => {
    const before = text.trim();
    setListening(
      dictate({
        heard: (said) => type([before, said].filter(Boolean).join(" ")),
        ended: (problem) => {
          setListening(undefined);
          if (problem) onProblem(new Error(problem));
        },
        mayRestart,
      }),
    );
  };
  useEffect(() => () => listening?.stop(), [listening]);
  const ready = !!(text.trim() || files.length) && !sending && !waiting && !running;
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!ready) return;
    listening?.stop();
    setSending(true);
    const quoted: Attached[] = quote ? [{ name: quote.label, type: "text", data: `Selected in ${quote.app.name}${quote.lines ? `, lines ${quote.lines.join(" to ")}` : ""}: ${quote.text ?? quote.label}` }] : [];
    const sent = { text: text.trim(), files: [...files, ...quoted] };
    type("");
    setFiles([]);
    onQuoted(true);
    if (!(await onSend(sent.text, sent.files))) {
      setText((now) => now || sent.text);
      setFiles((now) => (now.length ? now : files));
      onQuoted(false);
    }
    setSending(false);
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void submit(e as unknown as FormEvent);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    void add(e.clipboardData.files);
  };
  return (
    <form className="field chat-composer" aria-label="Write" onSubmit={submit} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void add(e.dataTransfer.files))}>
      {files.length > 0 && <Files files={files} onRemove={(i) => setFiles((all) => all.filter((_, j) => j !== i))} />}
      {quote && <Files files={[{ name: `${quote.label} in ${quote.app.name}`, type: "text", data: "" }]} onRemove={() => onQuoted(true)} />}
      <textarea ref={box} aria-label="Message" rows={1} placeholder={about ? `Ask for a change to ${about}` : empty ? "Describe an app" : "Ask for a change"} value={text} onChange={(e) => type(e.target.value)} onKeyDown={onKey} onPaste={onPaste} />
      <div className="chat-tools">
        <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => (void add([...e.target.files!]), (e.target.value = ""))} />
        <IconButton icon={Attachment01Icon} label="Attach" onClick={() => picker.current!.click()} />
        <Menu label="Model" side="top" align="end" width={280} trigger={<button type="button" className="tb chat-model">{chatModel(model).name}<Icon name={ArrowDown01Icon} size={14} /></button>}>
          {CLAUDE_MODELS.map((m) => <Item key={m.id} checked={m.id === model} end={m.description} onSelect={() => onModel(m.id)}>{m.name}</Item>)}
          <Line />
          {GPT_MODELS.map((m) => <Item key={m.id} checked={m.id === model} end="With AI Gateway" onSelect={() => onModel(m.id)}>{m.name}</Item>)}
        </Menu>
        {canDictate && (listening ? <IconButton icon={StopIcon} label="Stop dictating" className="send is-stop" onClick={() => listening.stop()} /> : <IconButton icon={AudioWave01Icon} label="Dictate" onClick={speak} />)}
        {running ? <IconButton icon={StopIcon} label="Stop" className="send is-stop" onClick={onStop} /> : <IconButton type="submit" icon={ArrowUp02Icon} label="Send" className="send" disabled={!ready} />}
      </div>
    </form>
  );
}

/** The person's conversations, their home file; signed out there is none. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  try {
    const id = (await alto.liveFile())?.actor;
    if (!id) return { problem: "Sign in to chat: your conversations are kept in your account." };
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: e instanceof CloudError && e.code === "signed-out" ? "Sign in to chat: your conversations are kept in your account." : errorText(e) };
  }
}

void start().then(({ worker, problem }) => createRoot(document.getElementById("root")!).render(worker ? <Live worker={worker} /> : <div className="alone" role="alert"><p>{problem}</p></div>));
