// Chat's page: the person's conversations with the assistant, which answers them and can make apps for them. The conversations are the
// person's home file (backend/src/host.ts): the list is its state, and what was said in one is asked for as it opens.
// The page itself answers (assistant.ts), on the person's own model, and writes the answer to the file as it goes; an
// answer goes on while another conversation is open, and stops with the page.
//
// It runs in a tab of its own and beside another app (a narrow panel), so everything works at 320px. Drawn with the kit
// (alto-ui/kit, .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, AiMagicIcon, ArchiveIcon, ArchiveArrowUpIcon, AtIcon, ArrowDown01Icon, ArrowExpand01Icon, ArrowUpDownIcon, Attachment01Icon, BookOpen01Icon, Clock01Icon, CloudUploadIcon, Delete02Icon, Download01Icon, Edit02Icon, File01Icon, FilterHorizontalIcon, FilterIcon, Folder01Icon, GitForkIcon, LeftToRightListBulletIcon, MoreHorizontalIcon, PackageIcon, PaintBrush01Icon, PencilEdit02Icon, PinIcon, RefreshIcon, SourceCodeIcon, ViewIcon } from "@hugeicons/core-free-icons";
import { alto, CloudError, LiveWorker, type AssistantContext, type EmbeddedSelection } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { byDay } from "alto-ui/by-day";
import { commitFirst, composing } from "alto-ui/keys";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { isRetryable } from "alto-ui/retry";
import { change, keep, kept } from "alto-ui/kept";
import { onPageAway, onPageBack } from "alto-ui/on-page-away";
import { ownKept, type Follow } from "alto-ui/own-kept";
import { ownPicture } from "alto-ui/own-picture";
import { AgentDots, AppName as TagName, type AnyIcon, byTags, Composer as ComposerBox, Confirm, Dialog, Icon, IconButton, Item, LikeIcon, Line, ListRow, Menu, Notice, ShimmerText, Sidebar, SidebarGroup, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Sub, TagField, type TagBox, Toasts, Trace, TraceStep, Waiting, type Toast } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/copy-button";
import { ClaudeLogo, OpenaiLogo } from "alto-ui/kit/logos";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { Float, menuKey, useAt } from "alto-ui/kit/sign-menu";
import { editOf, moved, placed, type Edit } from "alto-ui/kit/tag-field";
import { useCanWrite } from "alto-ui/live";
import { saveName } from "alto-ui/save-name";
import { useFoot } from "alto-ui/use-foot";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import { leaves, look, mine, mineIs } from "./mine";
import { keptOver } from "./over-restart";
import { useDictation } from "./dictation";
import type { MayRestart } from "alto-ui/dictate";
import { isIdea, someIdeas, type Idea } from "./ideas";
import { useGateway } from "./gateway";
import { addKey, askForKey, KEYS_PAGE, useKeyNeeded } from "./key";
import { askable, chatModel, CLAUDE_MODELS, DEFAULT_CHAT_MODEL, GPT_MODELS } from "./models";
import type { OldMessage } from "../../../workers/dashboard/src/lib/chats.ts";
import { tryAgain, type Opened } from "../../shared/open-file";
import { beganBy, marked, MAX_TITLE, sawTurn, withoutWriter, type Attached, type Head, type Linked, type Listed, type Made, type Message, type Part, type State, type Stop, sameFavorite } from "../shared/chat";
import type { Commands } from "../backend/src/host";
import type { Place } from "./pick";
import { markOf } from "alto-ui/as-seen";
import { agents, askRefusedAgain, failed, threadWait, useAgents, useHead, useHosts, useRemote, useRefused, type Host, type Remote } from "./agents";
import { answer, CHANGES, inFileName, isCut, isSomething, workedInFiles, type InFile, type Progress } from "./assistant";
import { SAID_NO, type FrontOffer } from "../../../packages/sdk/src/experimental-assistant.ts";
import { ACCEPT, attach } from "alto-ui/attach";
import { fromTable } from "alto-ui/from-table";
import { iconOf, joined, linked as linkedAs, LinkMenu, nameFor, tagged, tagOf, useLinks, without, withTag, type LinkRow, type Named } from "./linking";
import { useHistory } from "./panel";
import { onSaid } from "./said";
import { BROWSER, MODES as AGENT_MODES, placesOf, providersOf, Silent, starIcon, Watch, Who, type NewPlace, type Stars } from "./watch";
import { Picker, settle, type Provider } from "./pick";
import { dropOld, hereOld, idOf, listOld, mayDrop, moveOld, originalHere, readOld, sayWhose, type Compared, type Here, type OldChat } from "./old";
import { inAccount, keepOriginal, originalFile, originalHas, originalOf, placeFor, type Found } from "./original";

const newId = () => crypto.randomUUID();
/** The end of an answer whose page closed. */
const CLOSED: Stop = { code: "closed", message: "Chat closed before this was answered." };
type Answer = Extract<Message, { from: "assistant" }>;
type Step = Extract<Part, { type: "step" }>;

/** This device, so a page knows whether an answer is written here: then its lock says whether it still is. */
const DEVICE = (() => {
  const id = kept<string>("device") ?? newId();
  keep("device", id);
  return id;
})();
/** What the page that writes an answer in `chat`, or sends the message `chat`, holds while it does. */
const lockOf = (chat: string) => `chat:${chat}`;
/** Holds it from now on, as long as this page is there, until what this gives is called. */
function hold(chat: string) {
  let done!: () => void;
  const over = new Promise<void>((resolve) => (done = resolve));
  void navigator.locks.request(lockOf(chat), () => over);
  return done;
}

/** Whether a page here is at the conversation's last message: it sends it, or answers in `chat`. Of another device it knows nothing. */
const isBusy = async (chat: string, message: string) => !!(await navigator.locks.query()).held?.some((l) => l.name === lockOf(chat) || l.name === lockOf(message));

/** An answer written on another device is taken for stopped once nothing came of it for this long. */
const QUIET_MS = 4 * 60_000;
/** A message is taken for left without an answer once this page has seen it for this long: another device may be about to start one. */
const START_MS = 10_000;

/** The conversation the address names (/c/<id>), so a link to one opens it. */
const named = () => /^\/c\/([A-Za-z0-9_-]+)$/.exec(location.pathname)?.[1];
/** The conversation that just made an app, for the panel Alto opens beside it, whose page may only start then. */
const justMade = () => {
  const made = kept<{ chat: string; at: number }>("made");
  return made && Date.now() - made.at < 60_000 ? made.chat : undefined;
};

const NONE: State = { chats: [] };

/** A conversation is named, pinned or archived at once, a model starred, and a conversation gone from the list as Delete is pressed, before the file answers; one that went on somewhere else since comes back. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "mark") {
    const [id, as] = command.params;
    draft.chats = draft.chats.map((c) => (c.id === id ? marked({ ...c }, as) : c));
  }
  if (command.method === "favor") {
    const [what, on] = command.params;
    const rest = (draft.favorites ?? []).filter((f) => !sameFavorite(f, what));
    draft.favorites = on ? [...rest, what] : rest;
  }
  if (command.method !== "remove") return;
  const [id, saw] = command.params;
  draft.chats = draft.chats.filter((c) => c.id !== id || (saw && !sawTurn(c.turn, saw)));
}

function Live({ worker, first }: { worker: LiveWorker; first?: First }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, outbox } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  // Until the list comes, the page is there with skeletons for what it doesn't know. It stays where the list can't come:
  // what the person wrote or sent meanwhile is only in it.
  return <Chats state={state ?? NONE} loading={!state} commands={commands} outbox={outbox} connection={connection} canEdit={canEdit} worker={worker} first={first} />;
}

type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<Awaited<ReturnType<Commands[K]>>> };

/** A conversation as this page has it: its messages at a revision of the file's, or why they couldn't be read. */
interface Held {
  messages: Message[];
  rev: number;
  failed?: string;
}
/** How the page on screen follows what is kept for the person (mine.ts), once it is there to. */
const following: Follow = { left: () => {}, known: () => {} };
/** A message the account hasn't said it has: the box it was sent from, where it goes, and its words, with what they link to, while they aren't back in that box. */
type Unsent = { id: string; box: string; chat: string; text?: string; links?: Named[] };
const unsent = () => mine.kept<Unsent[]>("unsent") ?? [];
// Other windows note theirs in the same list.
const note = (id: string, now?: Unsent) =>
  mine.change<Unsent[]>(
    "unsent",
    (was = []) => {
      const all = [...was.filter((m) => m.id !== id), ...(now ? [now] : [])];
      return all.length ? all : undefined;
    },
    "now",
  );
/** How far an answer being written is. Only what shows it hears each word (Writing): the page as a whole isn't drawn again for one. */
function streamed(now: Progress) {
  const hears = new Set<() => void>();
  return {
    get: () => now,
    set(next: Progress) {
      now = next;
      for (const hear of [...hears]) hear();
    },
    subscribe: (hear: () => void) => (hears.add(hear), () => void hears.delete(hear)),
  };
}
type Streamed = ReturnType<typeof streamed>;
/** An answer being written, by this page or another here. */
interface Run {
  stop(): void;
  now: Streamed;
  /** It has ended, and is being saved: it shows as any other, and nothing else is asked until it is. */
  over?: true;
  /** For one written here: the conversation's newest turn, each time it may be another. */
  hear?(turn?: string): void;
}

/**
 * Chat's pages in this browser: the one in a tab and the one in the assistant's panel. The one that answers tells the
 * others how far it is, as another may be what the person looks at: the panel, once a new app is shown beside it. `over`: what
 * it came to, which is being saved; `now` is null once it is, and `changed` where the file has another's in its place.
 */
type Told = { chat: string; now: Progress | null; changed?: boolean } | { chat: string; over: Answer } | { stop: string } | { look: string };
const pages = new BroadcastChannel("chat-pages");
const tellPages = (what: Told) => pages.postMessage(what);

/** Everything said in `chat`, and the conversation as the list had it before that was read: none where the list doesn't have it, or the file runs a build from before it said so. */
async function readChat(worker: LiveWorker, chat: string): Promise<{ messages: Message[]; head?: Head }> {
  const messages: Message[] = [];
  let head: Head | undefined;
  for (let after: number | undefined = 0; after !== undefined; ) {
    const got: { messages: Message[]; next?: number; head?: Head } = await worker.call("messages", chat, after);
    if (!after) head = got.head;
    messages.push(...got.messages);
    after = got.next;
  }
  return { messages, head };
}
const readAll = async (worker: LiveWorker, chat: string) => (await readChat(worker, chat)).messages;
/** The conversation the page starts on, asked for before the list is here (start). */
type First = { chat: string; got: ReturnType<typeof readChat> };

function Chats({ state, loading, commands, outbox, connection, canEdit, worker, first }: { state: State; /** The list isn't here yet, so nothing is known to be missing from it. */ loading: boolean; commands: Send; outbox: StatewireClient.Outbox; connection: Parameters<typeof Waiting>[0]["connection"]; canEdit: boolean; worker: LiveWorker; first?: First }) {
  const [open, setOpen] = useState(() => named() ?? justMade());
  const [held, setHeld] = useState<Record<string, Held>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  /** Answers other pages here are writing. */
  const [others, setOthers] = useState<Record<string, Run>>({});
  // What the person has in front, while Alto shows this page beside it.
  const [front, setFront] = useState<AssistantContext | null>(null);
  const [selection, setSelection] = useState<EmbeddedSelection | null>(null);
  /** The selection that went along with a message, or was taken off: not offered again. */
  const [left, setLeft] = useState<EmbeddedSelection | null>(null);
  useEffect(() => alto.onAssistantContext(setFront), []);
  useEffect(() => alto.onSelection(setSelection), []);
  /** What the app in front lets the assistant use. */
  const [offer, setOffer] = useState<FrontOffer | null>(null);
  useEffect(() => alto.experimental.assistant.onOffer(setOffer), []);
  const [toasts, setToasts] = useState<(Toast & { busy?: true; /** That a message is back in its box. */ unsent?: true })[]>([]);
  /** No longer: it is sent, or was there. */
  const sentAfterAll = () => setToasts((all) => (all.some((t) => t.unsent) ? all.filter((t) => !t.unsent) : all));
  const [deleting, setDeleting] = useState<Head>();
  /** The one being named. */
  const [naming, setNaming] = useState<{ open: boolean; chat?: Head }>({ open: false });
  // Good news goes by itself; a problem stays until it is closed, and what is under way until it is done.
  useEffect(() => {
    if (!toasts.length || toasts.some((t) => t.problem || t.busy)) return;
    const gone = setTimeout(() => setToasts([]), toasts.some((t) => t.action) ? 20_000 : 6000);
    return () => clearTimeout(gone);
  }, [toasts]);
  // The pick stays kept while no app can answer it: it counts again once one holds the role.
  const [picked, setPicked] = useState(() => kept<string>("model") ?? DEFAULT_CHAT_MODEL);
  const gateway = useGateway();
  const needsKey = useKeyNeeded();
  const model = askable(picked, gateway);
  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  /** The same for what an answer still saves: that its conversation was deleted meanwhile is nothing to say. */
  const unlessDeleted = (e: unknown) => refusedAs(e) !== "gone" && problem(e);
  // As they are now, for what goes on after a render.
  const now = useRef({ state, loading, runs, others, held, front, offer, outbox });
  now.current = { state, loading, runs, others, held, front, offer, outbox };
  /**
   * One answer in `chat`, from right at the person's press that asks for it: a name of its own, which Alto keeps what it asked them
   * for this message under, and the file in front: whatever is in front by the time it is written, it works in this one.
   */
  const asking = (chat: string): Asking => {
    const { offer, held } = now.current;
    const id = newId();
    // The names come with the tools, of one tab: what else is known of the front may be a moment ahead or behind.
    return { id, ...(offer?.tools.length && { file: { key: offer.key, names: JSON.stringify({ app: offer.app, ...(offer.file !== undefined && { file: offer.file }) }), tools: offer.tools, selected: offer.selected, undone: offer.undone, call: offer.begin(chat, { worked: workedInFiles(held[chat]?.messages ?? []), message: id }).call } }) };
  };
  /**
   * The links Alto was told of on this page, so that it isn't asked for each answer: "<message> <from> <to>". By the message, as one
   * linked again later comes with what it read since. Another page, or this one
   * after a reload, tells the old links again: what the linked one read since then counts too, so Alto may ask once more than needed, never less.
   */
  const toldLinked = useRef(new Set<string>()).current;
  /** Tells Alto that `chat` has what each conversation linked in `messages` had read in files. One that is gone may have read any. */
  const tellLinked = async (chat: string, messages: readonly Message[]) => {
    const links = messages.flatMap((m) => (m.from === "person" ? (m.files ?? []).flatMap(({ link }) => (link?.kind === "chat" ? [{ from: link.to, told: `${m.id} ${link.to} ${chat}` }] : [])) : [])).filter(({ told }) => !toldLinked.has(told));
    for (const from of new Set(links.map((l) => l.from))) {
      const worked = await readAll(worker, from).then(workedInFiles, (e: unknown) => refusedAs(e) === "gone" || Promise.reject(e));
      await alto.experimental.assistant.copied(from, chat, { worked, toWorked: workedInFiles(messages) });
      for (const l of links) if (l.from === from) toldLinked.add(l.told);
    }
  };

  // The conversation the page starts on may be here before the list, which has the word on it once it comes.
  const [ahead, setAhead] = useState<Head>();
  const early = useRef(first);
  useEffect(() => {
    let current = true;
    first?.got.then(({ messages, head }) => {
      if (!current || !head || !now.current.loading) return;
      setAhead(head);
      setHeld((all) => (all[head.id] ? all : { ...all, [head.id]: { messages, rev: head.rev } }));
    }, () => {});
    return () => void (current = false);
  }, [first]);
  const head = state.chats.find((c) => c.id === open) ?? (loading && ahead?.id === open ? ahead : undefined);
  const shown = open ? held[open] : undefined;
  // One deleted elsewhere, or an address of none, is a new conversation.
  const fresh = !head && !shown && !(loading && open);
  /** Nothing can come now: why is said over the box, where a narrow page shows it too. */
  const cant = loading && connection.degraded;
  /** Counts the times an idea was put in the box, or what was written elsewhere went there: the box starts again with what is in it. */
  const [boxes, setBoxes] = useState(0);
  /** The same for each box a message went back to, or out of: another one on the page keeps its cursor. */
  const [backs, setBacks] = useState<Record<string, number>>({});
  const startAgain = (box: string) => setBacks((all) => ({ ...all, [box]: (all[box] ?? 0) + 1 }));
  /** Counts the times it became known whose words are kept here: the box on the page takes up what is in it. */
  const [known, setKnown] = useState(0);
  const go = useCallback((id: string | undefined) => {
    setOpen(id);
    history.replaceState(null, "", id ? `/c/${id}` : "/");
  }, []);
  useEffect(() => {
    if (loading || !open || head || runs[open]) return;
    // Its first message may be on its way to the file.
    const gone = setTimeout(() => {
      if (now.current.held[open]?.rev === 0) return;
      setHeld(({ [open]: _, ...rest }) => rest);
      if (boxGoes(open)) setBoxes((n) => n + 1);
      go(undefined);
    }, 0);
    return () => clearTimeout(gone);
  }, [loading, open, head, runs, go]);
  /** The conversations this page deleted, or is deleting: what is written in their boxes goes with them. */
  const removed = useRef(new Set<string>()).current;
  // The same for each other one: what was written there and not sent could never be found again. One may have been deleted
  // while no page was open.
  useEffect(() => {
    if (loading || !worker.roles.includes("owner")) return;
    let current = true;
    const missing = () => {
      const { state, held, runs } = now.current;
      const there = new Set(["new", named(), ...state.chats.map((c) => c.id), ...unsent().flatMap((m) => (m.text === undefined ? [] : [m.chat])), ...removed]);
      return [...new Set([...mine.keys("text:"), ...attached.keys()])].filter((box) => !there.has(box) && !runs[box] && held[box]?.rev !== 0);
    };
    // Later: another page here may be sending the first message of one. And the list can be behind: the file knows, and
    // where it can't be asked, the words stay for the next look.
    const look = setTimeout(async () => {
      const none = await Promise.all(missing().map((box) => readChat(worker, box).then(({ head, messages }) => (head || messages.length ? [] : [box]), () => [])));
      if (!current) return;
      const still = missing();
      const gone = none.flat().filter((box) => still.includes(box) && boxGoes(box));
      if (!gone.length) return;
      // Only a new one's box has more in it now: the person may be typing in another.
      if (!named()) setBoxes((n) => n + 1);
      setToasts((all) => [...all, { id: Date.now(), text: `${gone.length === 1 ? "A conversation was" : "Conversations were"} deleted since, so what you were writing there is in the box of a new one.` }]);
    }, 1500);
    return () => {
      current = false;
      clearTimeout(look);
    };
  }, [loading, state.chats, known, worker]);

  const running: Run | undefined = open ? (runs[open] ?? others[open]) : undefined;
  useEffect(() => {
    const hear = ({ data }: MessageEvent<Told>) => {
      if ("stop" in data) now.current.runs[data.stop]?.stop();
      else if ("look" in data) go(data.look);
      else if ("over" in data) {
        const { chat, over } = data;
        if (now.current.held[chat]) put(chat, over);
        setOthers((all) => (all[chat] ? { ...all, [chat]: { ...all[chat], over: true } } : all));
      } else if (!data.now) {
        if (data.changed) readAnew(data.chat);
        setOthers(({ [data.chat]: _, ...rest }) => rest);
      } else {
        const { chat, now: next } = data;
        const there = now.current.others[chat];
        if (there) there.now.set(next);
        else setOthers((all) => ({ ...all, [chat]: { now: streamed(next), stop: () => tellPages({ stop: chat }) } }));
      }
    };
    pages.addEventListener("message", hear);
    return () => pages.removeEventListener("message", hear);
  }, [go]);
  // A page that closes mid-answer doesn't say so, but its lock is free then.
  const elsewhere = Object.keys(others).sort().join(" ");
  useEffect(() => {
    if (!elsewhere) return;
    const look = async (chat: string) => (await isBusy(chat, chat)) || setOthers(({ [chat]: _, ...rest }) => rest);
    const timer = setInterval(() => elsewhere.split(" ").forEach((chat) => void look(chat)), 3000);
    return () => clearInterval(timer);
  }, [elsewhere]);
  useEffect(() => {
    for (const chat in runs) runs[chat]!.hear?.(state.chats.find((c) => c.id === chat)?.turn);
  }, [state.chats, runs]);

  // Read as it opens, and again when another page changed it. This page's own answer is newer than the file's.
  const stale = !!open && !!head && !runs[open] && shown?.rev !== head.rev;
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!stale || !open || !head) return;
    let current = true;
    const rev = head.rev;
    // What was asked for ahead of the list may still be on its way, and is as good if nothing changed since.
    const asked = early.current?.chat === open ? early.current.got.catch(() => undefined) : undefined;
    early.current = undefined;
    (async () => {
      const got = await asked;
      return got?.head?.rev === rev ? got.messages : readAll(worker, open);
    })().then(
      (messages) => current && !now.current.runs[open] && setHeld((all) => ({ ...all, [open]: { messages, rev } })),
      (e: unknown) => current && setHeld((all) => ({ ...all, [open]: { messages: all[open]?.messages ?? [], rev, failed: errorText(e) } })),
    );
    return () => void (current = false);
  }, [stale, open, head?.rev, worker, again]);

  /** This page's own turns in a conversation (chat.ts Saw). */
  const sent = useRef<Record<string, Set<string>>>({});
  /** A message of `chat` on this page, and in the file: the revision the file has then. */
  const put = (chat: string, message: Message) => setHeld((all) => {
    const messages = all[chat]?.messages ?? [];
    const next = messages.some((m) => m.id === message.id) ? messages.map((m) => (m.id === message.id ? message : m)) : [...messages, message];
    return { ...all, [chat]: { ...(all[chat] ?? { rev: 0 }), messages: next } };
  });
  /** What this page shows of `chat` isn't what the file has: it is read again. */
  const readAnew = (chat: string) => setHeld((all) => (all[chat] ? { ...all, [chat]: { ...all[chat], rev: -1 } } : all));
  const save = async (chat: string, message: Message, how: { run?: string; over?: string } = {}) => {
    const turn = how.run ?? message.id;
    (sent.current[chat] ??= new Set()).add(turn);
    const there = now.current.state.chats.some((c) => c.id === chat);
    const { rev } = await commands.write(chat, message, { ...how, ...(there && { there }) });
    // Up to date still only if this was the one change since: with another's in between, it is read again.
    setHeld((all) => (all[chat]?.rev === rev - 1 ? { ...all, [chat]: { ...all[chat], rev } } : all));
    return rev;
  };
  /** Everything said in `chat` as the file has it now, which has at least revision `rev`. */
  const read = async (chat: string, rev: number): Promise<Held> => {
    const held = { messages: await readAll(worker, chat), rev };
    setHeld((all) => ({ ...all, [chat]: held }));
    return held;
  };

  /** Asks the model about `messages`, and keeps what it answers under `id`, in the place of `again`, the answer that was there: that stays until there is something in the new one. */
  async function run(chat: string, messages: Message[], id: string, { id: turn, file }: Asking, about?: Head["made"], again?: Answer) {
    if (now.current.runs[chat]) return;
    const stop = new AbortController();
    const progress = streamed({ parts: [] });
    let over = false;
    let heard = beganBy(now.current.state.chats.find((c) => c.id === chat)?.turn ?? "");
    /** Another's turn may have ended this answer: a save tells now, not after a next step, which may change a file. */
    const hear = (turn = "") => {
      if (beganBy(turn) === heard) return;
      heard = beganBy(turn);
      if (heard !== how.run && !over && !stop.signal.aborted) step();
    };
    const message = (extra: Partial<Answer>): Answer => {
      const { parts, model: answered } = progress.get();
      if (again?.parts.length && !parts.some(isSomething)) {
        if (!extra.going) return withoutWriter(again, extra.stop);
        return { ...again, going: extra.going, retained: again.going ? again.retained : true };
      }
      return { id, from: "assistant", parts, ...(again && { again: true }), ...(answered && !sameModel(model, answered) && { model: answered }), ...extra };
    };
    const how = { run: newId(), ...(again && { over: markOf(again) }) };
    // One write at a time, the newest last; a failed one is made up for by the next, and the last one says so.
    let writing: Promise<unknown> = Promise.resolve();
    const write = (extra: Partial<Answer>) => (writing = writing.catch(() => {}).then(() => save(chat, message(extra), how)));
    let saving = 0;
    /** What was saved of it last. */
    let saved: Progress | undefined;
    // Written again or deleted somewhere else: this one needn't go on.
    const step = () => (saving++, (saved = progress.get()), void write({ going: DEVICE }).catch((e: unknown) => (refusedAs(e) === "changed" || refusedAs(e) === "gone") && stop.abort()).finally(() => saving--));
    setRuns((all) => ({ ...all, [chat]: { stop: () => stop.abort(), now: progress, hear } }));
    tellPages({ chat, now: progress.get() });
    // So another page here knows that this one answers.
    const done = hold(chat);
    step();
    // One step can take longer than QUIET_MS: another device hears that this one is still at it. Never behind another save, as the last one waits for all.
    const beat = setInterval(() => saving || stop.signal.aborted || step(), QUIET_MS / 2);
    // The words since the last step are only in this page, and the answer ends with it. Alto asks before it closes the app's tab, and then the page hears nothing more.
    const leave = () => void (stop.signal.aborted || progress.get() === saved || step());
    const offs = [onPageAway(leave), alto.onRestart(leave)];
    const work = {
      made: about ?? now.current.state.chats.find((c) => c.id === chat)?.made,
      make(made: { id: string; name: string }) {
        const saw = work.made?.id ?? null;
        work.made = made;
        // Alto shows it, with the assistant's panel beside it: that page goes to this conversation.
        keep("made", { chat, at: Date.now() });
        tellPages({ look: chat });
        void commands.about(chat, made, saw).catch(unlessDeleted);
      },
    };
    let ended: Stop | undefined;
    try {
      // Before any of it goes to the model, whichever way this answer was asked for: what a conversation linked in these messages
      // read in files, this one has read too.
      await tellLinked(chat, messages);
      await answer({
        chat, turn, id, messages, model, work, file, front: inFront(now.current.front), signal: stop.signal,
        tell: (next) => {
          progress.set(next);
          tellPages({ chat, now: next });
          if (next.stepped) step();
        },
      });
    } catch (e) {
      ended = stop.signal.aborted ? { code: "stopped", message: "Stopped." } : { code: e instanceof CloudError ? e.code : "error", message: errorText(e) };
    } finally {
      clearInterval(beat);
      for (const off of offs) off();
      over = true;
    }
    const last = message(ended ? { stop: ended } : {});
    // The answer that was there stays as it was.
    if (ended && last.stop !== ended && !stop.signal.aborted) problem(new Error(ended.message));
    put(chat, last);
    setRuns((all) => ({ ...all, [chat]: { ...all[chat]!, over: true } }));
    tellPages({ chat, over: last });
    await writing.catch(() => {});
    let changed = false;
    await save(chat, last, how).catch((e: unknown) => {
      // What stays is shown.
      if ((changed = refusedAs(e) === "changed")) readAnew(chat);
      unlessDeleted(carriedOut(e) ? new Error("An answer may not be saved whole, as your account didn't confirm it. Copy it if you need it.") : e);
    });
    done();
    tellPages({ chat, now: null, changed });
    setRuns(({ [chat]: _, ...rest }) => rest);
  }

  /** Puts an idea in the box of a new conversation, to read and send. What is attached there stays. */
  const fill = (idea: Idea) => (putIn("new", idea.ask, []), setBoxes((n) => n + 1));
  /** The idea to take the place of what the person typed, once they say so. */
  const [replacing, setReplacing] = useState<Idea>();
  /** Sent before from this box, and the account may have it: whatever is in the box now takes its place, so it is there once. */
  const sentFrom = (box: string) => unsent().find((m) => m.box === box && m.text === undefined);
  /**
   * Right at the press that asks for an answer while no AI key is there: Alto asks for the key, and then what Chat may spend. What
   * was written waits in its box, and `alone`, the words where they are all there is to send, goes off also if Alto leaves this page for the
   * key's own. The answer's turn begins here, as no press comes later. Undefined: not now.
   */
  async function beforehand(alone?: string): Promise<Early | undefined> {
    const box = fresh ? "new" : open!;
    const chat = sentFrom(box)?.chat ?? (fresh ? newId() : open!);
    const turn = asking(chat);
    // In a file it works only by a press on the page that sends it: there the words stay in the box.
    if (alone && !turn.file) mine.keep(`waits:${box}`, { text: alone, at: Date.now() } satisfies Waits, "now");
    // While this page is here it sends them itself, and no other does.
    const here = hold(waitsIn(box));
    try {
      if (needsKey && !(await askForKey())) return undefined;
      if ((await alto.permissions.request("ai")) === "granted") return { chat, turn };
      setToasts([{ id: Date.now(), text: "Chat isn't allowed to use AI. You can allow it in Settings, under App permissions." }]);
    } catch (e) {
      problem(e);
    } finally {
      mine.keep(`waits:${box}`, undefined, "now");
      here();
    }
    return undefined;
  }
  /** Where a message goes, and its answer's turn: right at the press. */
  function outgoing(early?: Early) {
    const box = fresh ? "new" : open!;
    const again = sentFrom(box);
    const { id, chat } = again ?? { id: newId(), chat: early?.chat ?? (fresh ? newId() : open!) };
    return { id, chat, box, again: !!again, turn: early?.chat === chat ? early.turn : asking(chat) };
  }
  /** Sends a message, with what is `quoted` in it. One that can't be sent is back in its box, but for the quote, and this says false. */
  const ask = (text: string, own: Attached[], quoted: Attached[], early: Early | undefined): Promise<boolean> => {
    const next = outgoing(early);
    return deliver(next, text, own, quoted, () => {
      putBack(next.box, text, own);
      startAgain(next.box);
      // Where it couldn't be read or saved, that is said already.
      setToasts((all) => all !== toasts && all.some((t) => t.problem) ? all : [{ id: Date.now(), text: "This conversation changed since you wrote. Your message is still in the box: read what is new, then send it.", problem: true, unsent: true }]);
    });
  };
  /**
   * All that a message waits for is in here, after its note: should the page close meanwhile, its words are back in the box.
   * `changed`: the last answer couldn't be ended, so nothing was sent.
   */
  async function deliver(next: ReturnType<typeof outgoing>, text: string, own: Attached[], quoted: Attached[], changed: () => void): Promise<boolean> {
    const { id, chat, box, again } = next;
    // Until its answer began, or it can't be sent or answered: no page here says meanwhile that it wasn't, or answers it too.
    const sent = hold(id);
    note(id, { id, box, chat, text, links: own.flatMap(({ name, link, at }) => (link ? [{ name, link, at }] : [])) });
    try {
      const seen = unfinished(chat);
      if (seen && !(await ended(chat, seen))) {
        changed();
        note(id, again ? { id, box, chat } : undefined);
        return false;
      }
      return await send(next, text, own, quoted, changed);
    } finally {
      sent();
    }
  }
  /** The message `id` to `chat`; `again`: the account may have it. */
  async function send({ id, chat, box, again, turn }: ReturnType<typeof outgoing>, text: string, own: Attached[], quoted: Attached[], changed: () => void): Promise<boolean> {
    const files = [...own, ...quoted];
    const before: Held = held[chat] ?? { messages: [], rev: 0 };
    const message: Message = { id, from: "person", text, ...(files.length && { files }) };
    const was = before.messages.find((m) => m.id === id);
    let messages = [...before.messages, message];
    put(chat, message);
    // Not back to the one they were in at the press: they may have gone to another since.
    if (chat !== open) go(chat);
    let rev: number;
    try {
      rev = await save(chat, message);
    } catch (e) {
      // Not kept, or nobody knows: the words go back to the box.
      setHeld((all) => (all[chat] ? { ...all, [chat]: { ...all[chat], messages: all[chat].messages.flatMap((m) => (m.id !== message.id ? [m] : was ? [was] : [])) } } : all));
      if (refusedAs(e) === "went-on") {
        // What is there under this name stays, and this is a message of its own.
        note(id);
        return deliver(outgoing(), text, own, quoted, changed);
      }
      if (refusedAs(e) === "gone") {
        // Deleted somewhere else since: the words are kept for a new conversation.
        note(id);
        setHeld(({ [chat]: _, ...rest }) => rest);
        const here = named() === chat;
        if (here) go(undefined);
        boxGoes(chat);
        putBack("new", text, own);
        startAgain("new");
        setToasts([{ id: Date.now(), text: `That conversation was deleted since, so your message is back in ${here ? "the box" : "the box of a new one"}.`, problem: true }]);
        return false;
      }
      const at = named();
      if (chat !== open) {
        // Its conversation is none after all: what was written there meanwhile goes to the new one's box too.
        boxGoes(chat);
        // They may have gone to another one meanwhile, and be writing there.
        if (at === chat) go(undefined);
      }
      putBack(box, text, own);
      startAgain(box);
      note(id, { id, box, chat });
      // Statewire would send one that waits once it is connected again. One on its way can't be taken back.
      for (const { id: waits, command } of now.current.outbox.entries)
        try {
          if ((command.params[1] as Message | undefined)?.id === id) outbox.remove(waits);
        } catch {}
      setToasts([{ id: Date.now(), text: carriedOut(e) ? "Your account didn't confirm this message, so it is back in the box. Send it again once Chat is connected: it is kept only once." : errorText(e), ...(chat !== open && at && at !== chat && { detail: "Your message is in the box of a new conversation." }), problem: true, unsent: true }]);
      return false;
    }
    note(id);
    sentAfterAll();
    // A new conversation beside a draft Chat may change is about that draft.
    const made = fresh && front?.draft ? { id: front.draft, name: front.app.name } : undefined;
    if (made) await commands.about(chat, made, null).catch(problem);
    // This page may not have heard yet of what another device added: the file's revision tells. Never answered on a part.
    if (again || before.failed || rev !== before.rev + 1)
      try {
        ({ messages } = await read(chat, rev));
      } catch (e) {
        setToasts([{ id: Date.now(), text: `Kept, but not answered yet: what was said before can't be read now. ${errorText(e)}`, problem: true }]);
        return true;
      }
    // It was there, and the conversation went on from it.
    if (again && messages.at(-1)?.id !== message.id) return true;
    void run(chat, messages, newId(), turn, made);
    return true;
  }
  const askingKey = useRef(false);
  /** Asks for an answer by a button, with what `beforehand` gives while no AI key is there. Where the person says no, nothing is asked, and a second press meanwhile does nothing. */
  const withKey = async (then: (early: Early | undefined, seen: Message | undefined) => unknown) => {
    // Before the dialog: what comes in while it is open, the person didn't mean.
    const seen = shown?.messages.at(-1);
    if (!needsKey) return then(undefined, seen);
    if (askingKey.current) return;
    askingKey.current = true;
    const early = await beforehand().finally(() => (askingKey.current = false));
    if (early) return then(early, seen);
  };
  const deleted = () => problem(new Error("That conversation was deleted since."));
  /** The conversation as the account has it now; undefined where its last message is being answered, or isn't `seen` any more: the one the person had before them at the press. */
  const lastSeen = async (seen: Message | undefined) => {
    const was = JSON.stringify(seen);
    const all = (await read(open!, head?.rev ?? 0).catch(problem))?.messages;
    const last = all?.at(-1);
    if (all && !last) {
      setHeld(({ [open!]: _, ...rest }) => rest);
      return void deleted();
    }
    // The page that sends it answers it, or does already.
    if (last && (await isBusy(open!, last.id))) return;
    // Another device went on with it meanwhile, or finished that answer: now it shows, and nothing is written over it.
    if (!all || !last || JSON.stringify(last) !== was) return;
    return all;
  };
  /** The last answer in `chat`, where that isn't finished. */
  const unfinished = (chat: string): Answer | undefined => {
    const last = chat === open ? now.current.held[chat]?.messages.at(-1) : undefined;
    return last?.from === "assistant" && last.going ? last : undefined;
  };
  /** Before anything is sent to `chat`: `seen`, its unfinished last answer, is ended, so that a device still writing it stops, and no two do the same. False: it changed meanwhile, or can't be ended. */
  async function ended(chat: string, seen: Answer): Promise<boolean> {
    const last = (await lastSeen(seen))?.at(-1);
    if (last?.from !== "assistant") return false;
    const stop: Stop = last.going === DEVICE || Date.now() - (head?.at ?? 0) > QUIET_MS ? CLOSED : { code: "stopped", message: "Stopped." };
    const closed = withoutWriter(last, stop);
    try {
      await save(chat, closed, { run: newId(), over: markOf(last) });
    } catch (e) {
      if (refusedAs(e) === "changed") readAnew(chat);
      else problem(e);
      return false;
    }
    put(chat, closed);
    return true;
  }
  /** The last answer again, in its place; or one where a page closed before there was any. `seen`: the last message at the press. */
  const retry = async (early: Early | undefined, seen: Message | undefined) => {
    const turn = early?.turn ?? asking(open!);
    const all = await lastSeen(seen);
    if (!all) return;
    const last = all.at(-1)!;
    const before = last.from === "assistant" ? all.slice(0, -1) : all;
    if (last.from === "assistant") setHeld((h) => ({ ...h, [open!]: { ...h[open!]!, messages: before } }));
    if (last.from === "assistant") void run(open!, before, last.id, turn, head?.made, last);
    else void run(open!, before, newId(), turn, head?.made);
  };
  /** Goes on from the last answer, `seen` at the press. */
  const goOn = async (early: Early | undefined, seen: Message | undefined) => {
    // Alto asked for the key meanwhile, and another device deleted the conversation or went on with it: now that shows.
    const held = now.current.held[open!];
    if (!held) return deleted();
    if (JSON.stringify(held.messages.at(-1)) !== JSON.stringify(seen)) return;
    // They typed nothing, so nothing goes back to the box.
    return deliver(outgoing(early), "Go on", [], [], () => {});
  };

  async function remove(chat: Head) {
    runs[chat.id]?.stop();
    // As it was when the question opened, with what this page did since: what another device adds meanwhile keeps it.
    const { turn = null, original = null } = chat;
    const own = [...(sent.current[chat.id] ?? []), ...unsent().flatMap((m) => (m.chat === chat.id ? [m.id] : []))];
    const wasOpen = chat.id === open;
    removed.add(chat.id);
    if (wasOpen) go(undefined);
    try {
      await commands.remove(chat.id, { turn, original, own });
      alto.experimental.assistant.deleted(chat.id);
      putIn(chat.id, "", []);
      attached.delete(chat.id);
      setHeld(({ [chat.id]: _, ...rest }) => rest);
    } catch (e) {
      removed.delete(chat.id);
      if (wasOpen && refusedAs(e) === "changed" && !named()) go(chat.id);
      problem(e);
    }
  }

  const mark = (chat: Head, as: Parameters<Commands["mark"]>[1]) => commands.mark(chat.id, as).catch(problem);
  function rename(title: string) {
    setNaming({ ...naming, open: false });
    if (title.trim() !== naming.chat!.title) void mark(naming.chat!, { title });
  }
  function archive(chat: Head) {
    if (chat.archived) return void mark(chat, { archived: false });
    if (chat.id === open) go(undefined);
    setToasts([{ id: Date.now(), text: "Archived", action: { label: "Undo", run: () => void mark(chat, { archived: false, ...(chat.pinned && { pinned: true }) }) } }]);
    void mark(chat, { archived: true });
  }
  async function fork(chat: Head) {
    const id = newId();
    try {
      const tell = async () => alto.experimental.assistant.copied(chat.id, id, { worked: workedInFiles(await readAll(worker, chat.id)) });
      await tell();
      // A file from before this answers nothing.
      const made: { turn: string | null } | undefined = await commands.fork(chat.id, id);
      // Once more with it there: what was read in a file in between is in it too. A copy the account wasn't told of doesn't stay,
      // unless somebody wrote in it since (Saw).
      await tell().catch(async (e: unknown) => {
        const gone = made && (await commands.remove(id, { turn: made.turn, original: null, own: [] }).then(() => (alto.experimental.assistant.deleted(id), true), () => false));
        throw gone ? e : new Error(`Alto couldn't note what the copy of “${chat.title}” has read, and the copy is in your list. Delete it, then fork again.`);
      });
      // Read again once it is in the list, which may come later than the answer.
      setHeld((all) => ({ ...all, [id]: { messages: all[chat.id]?.messages ?? [], rev: 0 } }));
      setReading(undefined);
      go(id);
    } catch (e) {
      problem(e);
    }
  }
  const does: Does = {
    onRename: (chat) => setNaming({ open: true, chat }),
    onPin: (chat) => void mark(chat, { pinned: !chat.pinned }),
    onFork: (chat) => void fork(chat),
    onArchive: archive,
    onSave: (h) => void originalFile(worker, h.id).then((file) => { const url = URL.createObjectURL(file); saveFile(url, saveName(h.title, ".jsonl", "Conversation")); setTimeout(() => URL.revokeObjectURL(url), 60_000); }).catch(problem),
    onDelete: setDeleting,
  };

  // Alto starts the page again for a new build only while no answer is being written, and nothing attached waits to be
  // sent: a file in a box is only in this page (its words are kept, mine.ts).
  const busy = Object.keys(runs).length > 0;
  useEffect(() => alto.onRestart(() => (busy || holdsFiles() ? false : undefined)), [busy]);

  // Conversations of Alto's own chat in this browser. Asked about once; after that they are in the list, to read, move or
  // delete, as long as there are any: nothing else shows them. What the account has of each is in the list's own heads.
  const [old, setOld] = useState<{ here: Here[]; asked: boolean; chats?: OldChat[]; moving?: { done: number; all: number } }>();
  /** This browser has some that nobody's account is known for (old.ts HereNow): whether they are this person's is asked. */
  const [unsure, setUnsure] = useState(false);
  /** What is shown in a conversation's place: one of Alto's earlier chat, or (experimental, agents.ts) the agent on a computer of the person's. One state, so whatever takes the person to a conversation leaves both. */
  type Reading = { chat: OldChat; messages?: Message[]; failed?: string };
  const [beside, setBeside] = useState<Reading | { host: string; thread: string } | undefined>(() => keptOver("watched"));
  const reading = beside && "chat" in beside ? beside : undefined;
  const watched = beside && "host" in beside ? beside : undefined;
  /** An answer that comes late changes the earlier chat it is for, and nothing while something else is shown. */
  const setReading = (to: Reading | undefined | ((now: Reading | undefined) => Reading | undefined)) => setBeside((now) => (typeof to !== "function" ? to : now && "chat" in now ? to(now) : now));
  const setWatched = (host: string, thread: string) => setBeside({ host, thread });
  /** Which messages the open one's original has, once it is known. */
  const [covers, setCovers] = useState<{ of: string; messages: ReadonlySet<string> }>();
  const moved = head?.original !== undefined ? head.id : undefined;
  useEffect(() => {
    if (!moved) return;
    let current = true;
    originalHas(worker, moved).then((messages) => current && setCovers({ of: `${moved} ${head!.original}`, messages }), () => {});
    return () => void (current = false);
  }, [worker, moved, head?.original]);
  /** What this browser's copies were compared to be, as they were then and with the original the account had then. */
  const [compared, setCompared] = useState(() => kept<Record<string, Compared>>("compared") ?? {});
  const compare = (id: string, as: Compared) =>
    setCompared((all) => {
      change<Record<string, Compared>>("compared", (was) => ({ ...was, [id]: as }));
      return { ...all, [id]: as };
    });
  const kind = ({ id, at }: Here): Kept => {
    const there = state.chats.find((c) => c.id === idOf(id));
    if (!there) return "here";
    const { original } = there;
    if (original === undefined) return "part";
    // It holds as long as neither changed. A new title leaves the time as it was, so the list's is looked at too.
    const as = compared[id];
    const title = old?.chats?.find((c) => c.id === id)?.title;
    const same = as?.at === at && as.original === original;
    if (same && (title === undefined || title === as.title)) return as.found === "all" ? "whole" : as.found === "missing" ? "older" : as.found;
    // Safari forgets what was compared when it quits. One of the same time is the one that moved from here; a later one may
    // be another browser's. A delete asks the account in any case.
    return original < at ? "older" : original === at && !same ? "whole" : "unknown";
  };
  const isIn = (c: Here) => ["whole", "more"].includes(kind(c));
  const toMove = old?.here.filter((c) => !isIn(c) && !["title", "apart"].includes(kind(c))) ?? [];
  /** Those that are only in this browser: what Chat offers to move by itself. */
  const onlyHere = old?.here.filter((c) => kind(c) === "here") ?? [];
  // Once some have moved, those the account has whole; before, all of them.
  const whole = old?.here.filter(isIn) ?? [];
  /** The one a link was for, while it is only in this browser. Alto gives its title only from a press, so that is what Show it is. */
  const [link, setLink] = useState(named);
  const linked = link ? onlyHere.find((c) => idOf(c.id) === link) : undefined;
  // A link pressed while Chat is open already: Alto changes this page's address and says so, as Back does, which may be to a new one.
  useEffect(() => {
    const moved = () => {
      const id = named();
      setReading(undefined);
      setOpen(id);
      setLink(id);
    };
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);
  const toDrop = whole.length ? whole : (old?.here ?? []);
  useEffect(() => {
    if (canEdit && !loading) void hereOld().then(({ here, unsure }) => {
      setUnsure(unsure);
      if (here.length) setOld({ here, asked: !!kept("old-chats") });
    }, () => {});
  }, [canEdit, loading]);
  const dropping = useRef(false);
  // An old tab of Alto may have gone on with one: read again when the person comes back here.
  const look = useRef(() => {});
  /** Counts the lists the person asked for: a press brings the focus too, and what is read for that never takes the place of one. */
  const reads = useRef(0);
  look.current = () => {
    if (!canEdit || loading || old?.moving || dropping.current) return;
    const turn = reads.current;
    void (async () => {
      const chats = old?.chats && (await listOld(false));
      const now = await hereOld();
      setUnsure(now.unsure);
      const here = chats?.map(({ id, at }) => ({ id, at })) ?? now.here;
      setOld((o) => (o?.moving || dropping.current || turn !== reads.current ? o : here.length ? { here, asked: o?.asked ?? !!kept("old-chats"), ...(chats && { chats }) } : undefined));
    })().catch(() => {});
  };
  useEffect(() => onPageBack(() => look.current()), []);
  // Experimental (agents.ts): the person's computers, and the one whose agent is watched. None for everybody else.
  const hosts = useHosts();
  const refused = useRefused();
  /** What a place has, as far as it is known here: this browser's models, and a host's agents as Alto keeps them. */
  const offers = (at: string) => {
    if (at === BROWSER.id) return ownModels(gateway);
    const on = hosts.find((h) => h.id === at);
    return on?.agents && providersOf(on.agents, on);
  };
  /** The models the person starred, kept with their conversations, so they are the same wherever they sign in. */
  const stars: Stars = { favorites: state.favorites, onFavor: canEdit ? (what, on) => void commands.favor(what, on).catch(problem) : undefined, offers };
  /** A new conversation on `host`, or in this browser without one, with what stood in the box the person was at: nothing is sent. */
  const startOn = ({ host, words, pick: to }: NewPlace) => {
    // A starred model of this browser, pressed from an agent's conversation: the new one is asked with it.
    if (!host && to?.model) pick(to.model);
    if (words) mine.keep("text:new", [mine.kept<string>("text:new"), words].filter(Boolean).join("\n\n"), "now");
    else if (open && !fresh) boxGoes(open);
    setReading(undefined);
    go(undefined);
    setBoxes((n) => n + 1);
    setPlace(host);
  };
  const watching = hosts.find((h) => h.id === watched?.host);
  const watchedHead = useHead(watching?.id ?? "", watching && watched?.thread);
  /** The computer a new conversation would run on, in place of this browser. */
  const [place, setPlace] = useState(() => keptOver("host"));
  const placed = hosts.find((h) => h.id === place && h.online);
  const told = (text: string) => setToasts([{ id: Date.now(), text, problem: true }]);
  /** Takes an agent's conversation that has ended out of Chat, on all devices. */
  const hideFar = (host: Host, thread: string) =>
    agents.hide(host.id, thread).then(
      () => {
        if (watched?.host === host.id && watched.thread === thread) setBeside(undefined);
        setToasts([{ id: Date.now(), text: `Removed from Chat. It stays on ${host.name}.` }]);
      },
      (e: unknown) => {
        const why = failed(e, host);
        if (why) told(why);
      },
    );
  useEffect(() => void (open && setReading(undefined)), [open]);
  // What a page that closed was still sending is back in its box. The lock of one that is open is free once it is done.
  useEffect(() => {
    for (const { text, links, ...m } of unsent())
      if (text !== undefined)
        void navigator.locks.request(lockOf(m.id), () => {
          if (unsent().find((o) => o.id === m.id)?.text === undefined) return;
          putBack(m.box, text, [], links ?? []);
          note(m.id, m);
          startAgain(m.box);
        });
  }, [known]);
  // What the person said to Chat elsewhere in Alto is in a new conversation's box, after what is there, once it is known
  // whose box it is: only then is it kept.
  useEffect(
    () =>
      onSaid(({ id, text, links = [] }) => {
        const who = mine.who();
        if (!who || who === "nobody") return false;
        const had = mine.kept<string[]>("said") ?? [];
        if (!had.includes(id)) {
          const all = joined({ text: mine.kept<string>("text:new") ?? "", links: mine.kept<Named[]>("links:new") ?? [] }, { text, links });
          if (all.links.length) mine.keep("links:new", all.links, "now");
          mine.keep("text:new", all.text, "now");
          // The browser's storage is full, or off.
          if (mine.kept("text:new") !== all.text) return false;
          mine.change<string[]>("said", (was = []) => [...was.filter((one) => one !== id), id].slice(-20), "now");
        }
        setReading(undefined);
        setLink(undefined);
        go(undefined);
        setBoxes((n) => n + 1);
        return true;
      }),
    [known, go],
  );
  following.left = () => (attached.clear(), setBoxes((n) => n + 1));
  // What they had written before is in the boxes again, over what they wrote since.
  following.known = (before, now) => {
    const waiting = now.get("unsent") as Unsent[] | undefined;
    if (waiting) mine.change<Unsent[]>("unsent", (_, there = []) => [...there.filter((m) => !waiting.some((w) => w.id === m.id)), ...waiting], "now");
    for (const box of new Set([...now.keys()].flatMap((key) => /^(?:text|links):(.*)$/.exec(key)?.[1] ?? []))) {
      const all = joined({ text: before(`text:${box}`) ?? "", links: before(`links:${box}`) ?? [] }, { text: (now.get(`text:${box}`) as string | undefined) ?? "", links: (now.get(`links:${box}`) as Named[] | undefined) ?? [] });
      putIn(box, all.text, all.links);
    }
    setKnown((n) => n + 1);
  };
  // A message that is back in its box, once it is seen to be there: it leaves the box, and nobody has to look for it.
  useEffect(() => {
    let current = true;
    for (const { id, box, chat, text } of unsent()) {
      if (text !== undefined || !state.chats.some((c) => c.id === chat)) continue;
      void readAll(worker, chat).then((messages) => {
        const there = messages.find((m) => m.id === id);
        if (!current || there?.from !== "person") return;
        const out = takeOut(box, there);
        const left = mine.kept(`text:${box}`) || attached.get(box)?.length;
        // Written otherwise by now, that takes its place, unless the conversation went on from it.
        if (!out && left && there === messages.at(-1)) return;
        note(id);
        sentAfterAll();
        startAgain(box);
        if (!left && box === "new" && fresh && !reading) go(chat);
      }, () => {});
    }
    return () => void (current = false);
  }, [state.chats, fresh, reading, boxes, backs, known, worker, go]);
  const oldAgain = async (listed: boolean) => {
    const chats = listed ? await listOld() : undefined;
    const here = chats?.map(({ id, at }) => ({ id, at })) ?? (await hereOld()).here;
    reads.current++;
    setOld(here.length ? { here, asked: true, ...(chats && { chats }) } : undefined);
    return chats;
  };
  const readOne = (chat: OldChat) => {
    go(undefined);
    setReading({ chat });
    readOld(chat.id).then((messages) => setReading((r) => (r?.chat === chat ? { chat, messages } : r)), (e: unknown) => setReading((r) => (r?.chat === chat ? { chat, failed: errorText(e) } : r)));
  };
  const showLinked = async ({ id }: Here) => {
    const chat = (await oldAgain(true))?.find((c) => c.id === id);
    if (chat) readOne(chat);
    setLink(undefined);
  };
  /** The person said whether those nobody's account is known for are theirs. */
  async function whose(yes: boolean | "undo") {
    const { here, unsure } = await sayWhose(yes);
    reads.current++;
    setUnsure(unsure);
    // Theirs after all: moving them is offered next.
    setOld((o) => (here.length ? { ...o, here, asked: yes !== true && !!o?.asked } : undefined));
    if (yes === "undo") setToasts([]);
    if (yes === false) setToasts([{ id: Date.now(), text: "They won't show in your account. Nothing was deleted.", action: { label: "Undo", run: () => void whose("undo").catch(problem) } }]);
  }
  async function move(chats: Here[]) {
    keep("old-chats", "asked");
    const tell = (done: number) => setOld((o) => o && { ...o, asked: true, moving: { done, all: chats.length } });
    tell(0);
    const not = await moveOld(chats, { place: (chat, at, lines) => placeFor(worker, chat, at, lines, Object.entries(compared).some(([id, as]) => idOf(id) === chat && as.found === "missing")), bring: commands.bring, keep: (chat, at, lines) => keepOriginal(worker, chat, at, lines), whole: commands.whole, compared: compare }, tell);
    if (!not.length) setToasts([{ id: Date.now(), text: `Your account has ${chats.length === 1 ? "it" : `all ${chats.length}`} now, whole.` }]);
    else {
      const names = not.flatMap(({ title }) => (title ? [`“${title}”`] : []));
      const which = names.length ? ` ${names.slice(0, 3).join(", ")}${not.length > Math.min(3, names.length) ? ` and ${not.length - Math.min(3, names.length)} more` : ""} ${not.length === 1 ? "isn't" : "aren't"} there whole yet:` : " Not all is there whole yet:";
      setToasts([{ id: Date.now(), text: `Your account has ${chats.length - not.length} of ${chats.length} now, whole.${which} ${errorText(not[0]!.why).replace(/\.?$/, ".")} Nothing was deleted here.`, problem: true }]);
    }
    await oldAgain(!!old?.chats).catch(problem);
  }
  /** Deletes these here, once the person said yes to Alto, one by one. What the list said the account has, the account is asked for again first. */
  async function drop(chats: Here[]) {
    dropping.current = true;
    await dropThese(chats).finally(() => (dropping.current = false));
  }
  async function dropThese(chats: Here[]) {
    const may = await mayDrop(chats).catch((e: unknown) => (problem(e), "no" as const));
    if (may === "reload") return setToasts([{ id: Date.now(), text: "Nothing was deleted: this Alto page is from before an update. Reload it, then delete them.", problem: true }]);
    if (may === "gone") {
      setToasts([{ id: Date.now(), text: `Nothing was deleted: ${chats.length === 1 ? "it" : "they"} changed or went away in another tab.`, problem: true }]);
      const open = chats.find((c) => c.id === reading?.chat.id);
      const now = await oldAgain(!!open || !!old?.chats).catch(problem);
      // The open one as it is now, so Delete is for that.
      const again = open && now?.find((c) => c.id === open.id);
      return again ? readOne(again) : open && setReading(undefined);
    }
    if (may === "no") return void (await oldAgain(!!old?.chats).catch(problem));
    keep("old-chats", "asked");
    // Reading a long one takes seconds.
    setToasts(chats.some((c) => kind(c) !== "here") ? [{ id: Date.now(), text: "Checking what your account has before anything is deleted…", busy: true }] : []);
    const left = { missing: 0, title: 0, added: 0, silent: 0 };
    for (const c of chats) {
      const said = kind(c);
      try {
        const check = ["whole", "more", "title", "unknown"].includes(said);
        const now = check ? await originalHere(c.id) : undefined;
        // Gone already, in another tab.
        if (check && !now) continue;
        let found: Found = "all";
        if (now) {
          const is = await inAccount(worker, idOf(c.id), now.lines, true);
          compare(c.id, { at: now.at, title: now.title, original: is.at, found: is.found });
          found = is.found;
        } else if (said !== "here" && !(await readAll(worker, idOf(c.id))).length) found = "missing";
        if (found === "missing") left.missing++;
        else if (found === "title" && said !== "title") left.title++;
        else if (!(await dropOld(c))) left.added++;
        else if (reading?.chat.id === c.id) setReading(undefined);
      } catch {
        left.silent++;
      }
    }
    const kept = left.missing + left.title + left.added + left.silent;
    const why = left.silent ? "your account didn't answer, so it isn't sure what it has" : left.missing ? "something in this browser isn't in your account" : left.title ? "its title, or the app it is about, is different in your account" : "something was added since you were asked";
    setToasts([{ id: Date.now(), ...(kept ? { text: `${chats.length === 1 ? "It wasn't" : `${conversations(kept)} ${kept === 1 ? "wasn't" : "weren't"}`} deleted: ${why}.`, problem: true } : { text: "Deleted from this browser." }) }]);
    await oldAgain(!!old?.chats).catch(problem);
  }

  const pick = (id: string) => {
    keep("model", id);
    setPicked(id);
  };
  /** The list has a part for Alto's earlier chat. */
  const earlier = !!old && (old.asked || !onlyHere.length);
  const answering = Object.keys({ ...others, ...runs }).sort().join(" ");
  // In Alto's panel the list is its head's History, and this page has none.
  const listed = useMemo((): Listed => {
    const ids = new Set(answering.split(" "));
    return { ...(!loading && { chats: state.chats.filter((c) => !c.archived).map(({ id, title, at, pinned, forked }) => ({ id, title, at, ...(pinned && { pinned }), ...(forked && { forked }), ...(ids.has(id) && { running: true as const }) })) }), ...(open && { open }), ...(earlier && { earlier }) };
  }, [state.chats, loading, answering, open, earlier]);
  const inHead = useHistory(listed, (id) => (setReading(undefined), go(id)));
  /** Before the page starts again for the microphone: an answer being written is cut by it, and a file in a box is only here until it is sent or taken out. */
  const midAnswer = () => Object.keys(now.current.runs).length > 0;
  const mayRestart = () => (holdsFiles() ? ("unsent" as const) : undefined);
  const composer = (onWriting?: (writing: boolean) => void) => canEdit && !reading && (
    <Composer known={known} key={`${boxes} ${backs[fresh ? "new" : open!]} ${fresh ? "to-new" : `to-${open}`}`} chat={fresh ? "new" : open!} empty={fresh} onWriting={onWriting} running={running} waiting={!fresh && (!shown || (!head && shown.rev === 0))} model={model} gateway={gateway} onModel={pick} needsKey={needsKey} onBefore={beforehand} onSend={ask} onStop={() => running?.stop()} chats={state.chats} read={(chat) => readAll(worker, chat)} quote={selection !== left ? selection : null} onQuoted={(gone) => setLeft(gone ? selection : null)} about={fresh && front?.draft ? front.app.name : undefined} onProblem={problem} mayRestart={mayRestart} answering={midAnswer} places={hosts.length > 0 ? placesOf(hosts, refused) : undefined} onPlace={setPlace} onElsewhere={fresh ? undefined : startOn} host={fresh ? placed : undefined} onStarted={(thread) => (setPlace(undefined), placed && setWatched(placed.id, thread))} onTold={told} {...stars} />
  );
  return (
    <>
      <Panels
        glassHeader
        headers={{ left: <span className="chat-name"><AppName /></span>, main: watching && watched ? <FarBar host={watching} thread={watched.thread} /> : <Bar head={head} waiting={loading && !!open && !head} canEdit={canEdit} does={does} running={!!running} /> }}
        left={inHead ? undefined : <List old={old && earlier ? { ...old, toMove: toMove.length, rest: toMove.every((c) => kind(c) !== "here"), kind, reading: reading?.chat.id, onShow: () => void oldAgain(true).catch(problem), onRead: readOne, onMove: () => void move(toMove), toDrop, onDrop: () => void drop(toDrop) } : undefined} chats={state.chats} loading={loading} open={watching ? undefined : open} hosts={hosts} watched={watched} onWatch={(id, thread) => (go(undefined), setWatched(id, thread))} onHide={(host, thread) => void hideFar(host, thread)} running={{ ...others, ...runs }} onOpen={(id) => (setReading(undefined), go(id))} onNew={canEdit ? () => (setReading(undefined), go(undefined)) : undefined} does={canEdit ? does : undefined} />}
      >
        <section className="chat" aria-label={watching && watched ? watchedHead?.title || "Conversation" : reading?.chat.title ?? head?.title ?? (fresh ? "New conversation" : "Conversation")}>
          {watching && watched ? (
            <Watch key={`${watching.id} ${watched.thread}`} host={watching} thread={watched.thread} hosts={hosts.length > 0 ? hosts : undefined} onElsewhere={hosts.length > 0 ? startOn : undefined} onProblem={told} mayRestart={mayRestart} answering={midAnswer} {...stars} />
          ) : reading ? (
            <>
              <Thread
                key={reading.chat.id}
                chat={reading.chat.id}
                held={reading.messages || reading.failed ? { messages: reading.messages ?? [], rev: 0, failed: reading.failed } : undefined}
                at={reading.chat.at}
                past
                canEdit={false}
                onRetry={() => {}}
                onReload={() => readOne(reading.chat)}
              />
              <Past
                kind={kind(reading.chat)}
                busy={!!old?.moving}
                onMove={() => void move([reading.chat])}
                onOpen={() => (setReading(undefined), go(idOf(reading.chat.id)))}
                onDrop={() => void drop([{ id: reading.chat.id, at: reading.chat.at }])}
              />
            </>
          ) : fresh ? (
            <Hello composer={composer} canEdit={canEdit} on={placed?.name} needsKey={needsKey} app={offer?.starters.length ? { name: offer.app, starters: offer.starters } : undefined} onPick={(idea) => (isIdea(mine.kept<string>("text:new")?.trim() || idea.ask) || offer?.starters.includes(mine.kept<string>("text:new")?.trim() ?? "") ? fill(idea) : setReplacing(idea))}>
              {unsure && canEdit ? (
                <Notice icon={Clock01Icon} title="This browser has earlier chats from before Alto kept accounts apart. Are they yours?">
                  <p>If they are, you can read them here and move them to your account. Nobody else can see them here afterwards.</p>
                  <p className="chat-ways">
                    <button type="button" className="outline-btn" onClick={() => void whose(true).catch(problem)}>They're mine</button>
                    <button type="button" className="muted-btn" onClick={() => void whose(false).catch(problem)}>Not mine</button>
                  </p>
                </Notice>
              ) : linked && !old?.moving ? (
                <Notice icon={Clock01Icon} title="This link is for a conversation from Alto's earlier chat">
                  <p>It is only in this browser. You can read it here, and move it to your account.</p>
                  <p className="chat-ways">
                    <button type="button" className="outline-btn" onClick={() => void showLinked(linked).catch(problem)}>Show it</button>
                    <button type="button" className="muted-btn" onClick={() => setLink(undefined)}>Not now</button>
                  </p>
                </Notice>
              ) : old && !old.asked && onlyHere.length > 0 && (
                <Notice icon={Clock01Icon} title={`Move your ${conversations(onlyHere.length)} from Alto's earlier chat here?`}>
                  <p>They are only in this browser. Moved to your account, they are on all your devices, with every step and picture. This browser keeps its copy until you delete it.</p>
                  <p className="chat-ways">
                    <button type="button" className="outline-btn" onClick={() => void move(onlyHere)}>Move them</button>
                    <button type="button" className="muted-btn" onClick={() => (keep("old-chats", "asked"), setOld({ ...old, asked: true }))}>Not now</button>
                  </p>
                </Notice>
              )}
            </Hello>
          ) : (shown || !cant) && (
            <Thread
              key={open}
              chat={open!}
              held={shown}
              original={head?.original !== undefined && covers?.of === `${head.id} ${head.original}` ? { has: covers.messages, of: (id) => originalOf(worker, open!, id), onProblem: problem } : undefined}
              running={running?.over ? undefined : running}
              made={head?.made}
              onProblem={problem}
              onLink={(link) => (link.kind !== "chat" ? void alto.openExternal(link.to).catch(problem) : loading || state.chats.some((c) => c.id === link.to) ? go(link.to) : setToasts([{ id: Date.now(), text: "That conversation was deleted." }]))}
              at={head?.at ?? Date.now()}
              canEdit={canEdit && !running}
              onRetry={() => void withKey(retry)}
              onGoOn={() => void withKey(goOn)}
              onReload={() => (setHeld((all) => ({ ...all, [open!]: { ...all[open!]!, rev: -1, failed: undefined } })), setAgain((n) => n + 1))}
            />
          )}
          {cant && <Waiting connection={connection} worker={worker} what="chat" />}
          {!fresh && !watching && composer()}
        </section>
      </Panels>
      <Naming {...naming} onOpenChange={(open) => setNaming((now) => ({ ...now, open }))} onName={rename} />
      <Confirm open={!!deleting} onOpenChange={(on) => !on && setDeleting(undefined)} title="Delete this conversation?" action="Delete" onAction={() => void remove(deleting!)}>
        It is gone on all your devices{deleting?.original !== undefined ? ", its original too" : ""}.{deleting?.made ? ` The draft of ${deleting.made.name} stays in Library.` : ""}{old?.here.some(({ id }) => idOf(id) === deleting?.id) ? " This browser keeps its copy from Alto's earlier chat, in the list." : ""}
      </Confirm>
      <Confirm open={!!replacing} onOpenChange={(on) => !on && setReplacing(undefined)} title="Replace what you typed?" action="Replace" refocus={() => atEnd(document.querySelector<TagBox>(".chat-composer .tag-field")!)} onAction={() => fill(replacing!)}>
        The suggestion takes its place in the box. Nothing is sent yet.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** The dialog that names a conversation. What is typed is in here alone: the page behind it isn't drawn again for each key. */
function Naming({ open, chat, onOpenChange, onName }: { open: boolean; chat?: Head; onOpenChange: (open: boolean) => void; onName: (title: string) => void }) {
  /** The words stay as it closes. */
  const [now, setNow] = useState({ open, title: "" });
  if (open !== now.open) setNow({ open, title: open ? chat!.title : now.title });
  const { title } = now;
  const name = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) onName(title);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rename conversation"
      foot={
        <>
          <button type="button" className="outline-btn" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="submit" form="name-chat" className="solid-btn" disabled={!title.trim()}>Rename</button>
        </>
      }
    >
      <form id="name-chat" onSubmit={name}>
        <label className="panel-named">
          <span>Name</span>
          <span className="field">
            <input autoComplete="off" maxLength={MAX_TITLE} value={title} onFocus={(e) => e.target.select()} onChange={(e) => setNow({ open, title: e.target.value })} />
          </span>
        </label>
      </form>
    </Dialog>
  );
}

/** Whether `answered`, a provider's own id, is the model that was asked for. */
const sameModel = (asked: string, answered: string) => {
  const plain = (id: string) => id.replace(/^.*\//, "").replace(/\./g, "-");
  return plain(answered).startsWith(plain(asked)) || plain(asked).startsWith(plain(answered));
};

const conversations = (n: number) => `${n} ${n === 1 ? "conversation" : "conversations"}`;

/** Where a conversation of Alto's earlier chat is, besides in this browser: nowhere, in the account with long steps cut and big pictures smaller, there but not as it is here now, there in a version that differs both ways, there but for its title or draft, there in one that nobody compared with this, whole with more besides, or whole. */
type Kept = "here" | "part" | "older" | "apart" | "title" | "unknown" | "more" | "whole";

/** What deleting these from this browser takes away for good. */
function lost(kinds: Kept[]): string {
  const n = kinds.length;
  const of = (kind: Kept) => kinds.filter((k) => k === kind).length;
  const say = (kind: Kept, one: string, some: (which: string, all: boolean) => string) => (of(kind) ? (n === 1 ? one : some(of(kind) === n ? "They" : of(kind) === 1 ? "One" : `${of(kind)}`, of(kind) === n)) : "");
  const are = (which: string) => (which === "One" ? "is" : "are");
  const said = [
    say("here", "It is nowhere else, so it is gone for good.", (which) => `${which} ${are(which)} nowhere else, and gone for good.`),
    say("part", "Your account has it with long steps cut and big pictures made smaller. What is missing there is only here, and gone for good.", (which) => `${which} ${are(which)} in your account with long steps cut and big pictures made smaller: what is missing there is gone for good.`),
    say("older", "Your account doesn't have it as it is here now. What is missing there is only here, and gone for good.", (which) => `${which} ${are(which)} in your account, but not as here now: what is missing there is gone for good.`),
    say("apart", "Your account has a different version of it. What is different here is only here, and gone for good.", (which) => `${which} ${are(which)} in your account in a different version: what is different here is gone for good.`),
    say("title", "Your account has every message of it. Only its title, or the app it is about, is different there.", (which) => `${which} ${are(which)} in your account with every message: only the title, or the app it is about, is different there.`),
    say("unknown", "Your account has a version of it that wasn't compared with this one yet. If something is missing there, it isn't deleted.", (which) => `${which} ${are(which)} in your account in a version that wasn't compared yet: if something is missing there, it isn't deleted.`),
  ].filter(Boolean);
  return said.length ? said.join(" ") : n === 1 ? `Your account has all of it${kinds[0] === "more" ? " and more" : ""}.` : "Your account has all of them, whole.";
}

/** The same, to read before Delete is pressed: Alto's own question can't know it. */
const lostIf = (kinds: Kept[]) => (kinds.every((k) => k === "whole" || k === "more") ? lost(kinds) : `If you delete ${kinds.length === 1 ? "it" : "them"}: ${lost(kinds).replace(/^(They|One|It|Your)\b/, (w) => w.toLowerCase())}`);

/** Under a conversation of Alto's earlier chat, where the box would be: where it is, and what can be done with it. */
function Past({ kind, busy, onMove, onOpen, onDrop }: { kind: Kept; busy: boolean; onMove: () => void; onOpen: () => void; onDrop: () => void }) {
  return (
    <div className="chat-past">
      <p>
        {kind === "here"
          ? "From Alto's earlier chat, only in this browser. Move it to your account to go on with it."
          : kind === "part"
            ? "Your account has this one with long steps cut and big pictures made smaller. All of it is only here."
            : kind === "older"
              ? "Your account doesn't have this one as it is here now. What is missing there is only here."
              : kind === "apart"
                ? "Your account has a different version of this one, so both stay as they are."
                : kind === "title"
                  ? "Your account has every message of this one. Only its title, or the app it is about, is different there."
                  : kind === "unknown"
                    ? "Your account has a version of this one. Bring this copy over to compare them, so that nothing in it is missing there."
                    : `Your account has all of this${kind === "more" ? " and more" : " one"}. This is the copy in this browser.`}
      </p>
      {kind !== "whole" && kind !== "more" && <p>{lostIf([kind])}</p>}
      <p className="chat-ways">
        {["whole", "more", "title", "apart"].includes(kind) ? (
          <button type="button" className="solid-btn" onClick={onOpen}>Go on with it</button>
        ) : (
          <button type="button" className="solid-btn" disabled={busy} onClick={onMove}>{kind === "here" ? "Move it" : "Bring the rest over"}</button>
        )}
        <button type="button" className="outline-btn" disabled={busy} onClick={onDrop}>Delete here</button>
      </p>
    </div>
  );
}

/** What is left in Alto's earlier chat in this browser, and what the list offers for it. */
interface OldList {
  here: Here[];
  chats?: OldChat[];
  moving?: { done: number; all: number };
  /** How many the account doesn't have whole; `rest`: it has a part of each of those. */
  toMove: number;
  rest: boolean;
  kind: (chat: Here) => Kept;
  reading?: string;
  /** Those that Delete is for. */
  toDrop: Here[];
  onShow: () => void;
  onRead: (chat: OldChat) => void;
  onMove: () => void;
  onDrop: () => void;
}

/** The conversations' rows before they are known: as many as were here the last time. */
const ListWait = ({ n }: { n: number }) =>
  n > 0 && (
    <div className="sidebar-group">
      <div className="chat-row-wait is-day"><Skeleton width={56} /></div>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="chat-row-wait"><Skeleton width={`${72 - ((i * 2) % 3) * 14}%`} /></div>
      ))}
    </div>
  );

/** How the list shows, kept on this device: Recents' groups, order and what is in it, and a section that is turned off. */
type ListView = { group: "none" | "date"; sort: "recent" | "name"; only: "all" | "made" | "forks" | "archived"; off?: "pinned" | "recents" };
const PLAIN: ListView = { group: "none", sort: "recent", only: "all" };

function List({ old, chats, loading, open, hosts, watched, onWatch, onHide, running, onOpen, onNew, does }: { old?: OldList; chats: Head[]; loading: boolean; open?: string; /** The person's computers, whose agents can be watched (agents.ts), and the one that is. */ hosts: Host[]; watched?: { host: string; thread: string }; onWatch: (host: string, thread: string) => void; /** Takes one that has ended out of Chat. */ onHide?: (host: Host, thread: string) => void; running: Record<string, unknown>; onOpen: (id: string) => void; onNew?: () => void; /** None where they are only read. */ does?: Does }) {
  const { closeSheet } = usePanels();
  const [had] = useState(() => kept<number>("listed") ?? 3);
  useEffect(() => void (!loading && keep("listed", Math.min(chats.length, 12))), [loading, chats.length]);
  const [view, setView] = useState<ListView>(() => ({ ...PLAIN, ...kept<Partial<ListView>>("list") }));
  const see = (to: Partial<ListView>) => {
    const next = { ...view, ...to };
    setView(next);
    keep("list", next);
  };
  // Experimental (agents.ts): the conversations of agents on the person's computers stand among their own, by time, each
  // as a row of the same kind with its computer's name beside it. None for everybody else.
  const remote = useRemote(hosts);
  const away = new Map(remote.map((r) => [`on ${r.host.id} ${r.thread.id}`, r]));
  // One without a time of its own stands after those that have one, never under a made-up date.
  chats = [...chats, ...[...away].map(([id, { thread }]): Head => ({ id, title: thread.title || "Conversation", at: (thread.at && Date.parse(thread.at)) || 0, rev: 0 }))];
  const pins = chats.filter((c) => c.pinned);
  const pinned = view.off === "pinned" ? [] : pins;
  // With nothing pinned Recents always is: one of the two has the buttons.
  const recents = view.off !== "recents" || !pinned.length;
  const order = (some: Head[]) => [...some].sort((a, b) => (view.sort === "name" ? a.title.localeCompare(b.title) : b.at - a.at));
  const shown = order(chats.filter((c) => !pinned.includes(c) && (view.only === "archived" ? c.archived : !c.archived && (view.only === "all" || (view.only === "made" ? c.made : c.forked)))));
  const set = recents && view.only !== "all";
  const choices = <K extends "group" | "sort" | "only">(key: K, of: Record<ListView[K], string>) =>
    (Object.entries(of) as [ListView[K], string][]).map(([value, name]) => (
      <Item key={value} checked={view[key] === value} onSelect={() => see({ [key]: value } as Partial<ListView>)}>{name}</Item>
    ));
  const filter = (
    <Menu label="Filter and sort" width={200} trigger={<IconButton icon={FilterHorizontalIcon} label={set ? "Filter and sort: a filter is set" : "Filter and sort"} fresh={set} />}>
      <Sub icon={LeftToRightListBulletIcon} label="Group by" width={160}>{choices("group", { none: "None", date: "Date" })}</Sub>
      <Sub icon={ArrowUpDownIcon} label="Sort by" width={160}>{choices("sort", { recent: "Last changed", name: "Name" })}</Sub>
      <Sub icon={FilterIcon} label="Filter by" width={160}>{choices("only", { all: "All", made: "With an app", forks: "Forks", archived: "Archived" })}</Sub>
      <Sub icon={ViewIcon} label="Show sections" width={160}>
        <Item checked={view.off !== "pinned"} disabled={!recents} onSelect={() => see({ off: view.off === "pinned" ? undefined : "pinned" })}>Pinned</Item>
        <Item checked={recents} disabled={!pinned.length} onSelect={() => see({ off: view.off === "recents" ? undefined : "recents" })}>Recents</Item>
      </Sub>
    </Menu>
  );
  const add = onNew && <IconButton icon={PencilEdit02Icon} label="New conversation" onClick={() => (onNew(), closeSheet())} />;
  /** One on a computer: what it does now where that matters, else where it is. */
  const far = (id: string, { host, thread }: Remote) => {
    const wait = threadWait(host, thread);
    return (
      <SidebarItem
        key={id}
        selected={watched?.host === host.id && watched.thread === thread.id}
        note={wait ? <span className="chat-agent-wait">{wait}</span> : thread.status === "running" ? <Working /> : needsYou(thread) ? "Needs you" : host.name}
        onClick={() => (onWatch(host.id, thread.id), closeSheet())}
        end={thread.status === "ended" && onHide && <Menu label={thread.title || "Conversation"} align="end" width={200} trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}><Item icon={Delete02Icon} onSelect={() => onHide(host, thread.id)}>Remove from Chat</Item></Menu>}
      >
        {thread.title || "Conversation"}
      </SidebarItem>
    );
  };
  const row = (c: Head) => away.has(c.id) ? far(c.id, away.get(c.id)!) : (
    <SidebarItem
      key={c.id}
      selected={c.id === open}
      note={running[c.id] ? <Working /> : c.forked && <><Icon name={GitForkIcon} size={14} /><span className="sr-only">Fork</span></>}
      end={does && <Menu label={c.title} align="end" width={180} trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}><ChatItems chat={c} running={!!running[c.id]} does={does} /></Menu>}
      onClick={() => (onOpen(c.id), closeSheet())}
    >
      {c.title}
    </SidebarItem>
  );
  return (
    <Sidebar label="Conversations">
      <SkeletonReveal loading={loading} skeleton={<ListWait n={had} />}>
        {pinned.length > 0 && <SidebarSection label="Pinned" keepAs="pinned" end={!recents && filter} act={add}>{order(pinned).map(row)}</SidebarSection>}
        {recents && (
          <SidebarSection label="Recents" keepAs="recents" end={filter} act={!pinned.length && add}>
            {!shown.length && !(old && !chats.length) && <p className="chat-none">{set ? "Nothing matches." : chats.length ? "Nothing else yet." : "No conversations yet."}</p>}
            {view.group === "date"
              ? byDay(shown.filter((c) => c.at), (c) => c.at).map(({ day, label, items }) => (
                  <SidebarGroup key={day} label={label}>
                    {order(items).map(row)}
                  </SidebarGroup>
                ))
              : shown.map(row)}
            {view.group === "date" && shown.filter((c) => !c.at).map(row)}
          </SidebarSection>
        )}
        {old && (
          <SidebarGroup label="Alto's earlier chat, in this browser">
            {old.moving ? (
              <p className="chat-none" role="status">Moving {old.moving.done} of {old.moving.all}</p>
            ) : (
              <>
                {old.chats?.map((c) => (
                  <SidebarItem key={c.id} selected={c.id === old.reading} note={{ here: undefined, part: "In part", older: "In part", apart: "Different", title: "Details differ", unknown: "Not compared", more: "Moved", whole: "Moved" }[old.kind(c)]} onClick={() => (old.onRead(c), closeSheet())}>
                    {c.title}
                  </SidebarItem>
                ))}
                {!old.chats && <SidebarItem icon={Clock01Icon} onClick={old.onShow}>Show {conversations(old.here.length)}</SidebarItem>}
                {old.toMove > 0 && <SidebarItem icon={CloudUploadIcon} onClick={old.onMove}>{old.rest ? `Bring the rest of ${old.toMove} over` : `Move ${old.toMove} to your account`}</SidebarItem>}
                <SidebarItem icon={Delete02Icon} onClick={old.onDrop}>
                  {old.toDrop.length < old.here.length ? `Delete the ${old.toDrop.length} that moved` : `Delete ${old.here.length === 1 ? "it" : `all ${old.here.length}`} here`}
                </SidebarItem>
                <p className="chat-none">{lostIf(old.toDrop.map(old.kind))} Apps you made stay in Library.</p>
              </>
            )}
          </SidebarGroup>
        )}
      </SkeletonReveal>
    </Sidebar>
  );
}

/** What can be done to a conversation. */
type Does = Record<"onRename" | "onPin" | "onFork" | "onArchive" | "onDelete" | /** Saves a moved one as it was, in a file. */ "onSave", (chat: Head) => void>;

/** The menu of a conversation, by its row and over it. `running`: it is being answered, and a copy would end in the middle of that. */
function ChatItems({ chat, running, does }: { chat: Head; running: boolean; does: Does }) {
  const [pops, setPops] = useState(0);
  return (
    <>
      <Item icon={Edit02Icon} onSelect={() => does.onRename(chat)}>Rename</Item>
      {!chat.archived && <Item keepOpen media={<LikeIcon key={pops} icon={PinIcon} on={!!chat.pinned} pops={pops} />} onSelect={() => (chat.pinned || setPops(pops + 1), does.onPin(chat))}>{chat.pinned ? "Unpin" : "Pin"}</Item>}
      <Item icon={GitForkIcon} disabled={running} onSelect={() => does.onFork(chat)}>Fork</Item>
      <Item icon={chat.archived ? ArchiveArrowUpIcon : ArchiveIcon} onSelect={() => does.onArchive(chat)}>{chat.archived ? "Unarchive" : "Archive"}</Item>
      {chat.original !== undefined && <Item icon={Download01Icon} onSelect={() => does.onSave(chat)}>Save the original</Item>}
      <Line />
      <Item icon={Delete02Icon} danger onSelect={() => does.onDelete(chat)}>Delete</Item>
    </>
  );
}

/** Over the conversation: its name, with what can be done to it. */
function Bar({ head, waiting, canEdit, does, running }: { head?: Head; /** There is one, and its name isn't here yet. */ waiting: boolean; canEdit: boolean; does: Does; running: boolean }) {
  if (!canEdit)
    return (
      <>
        <span>{head?.title}</span>
        <small className="view-only">View only</small>
      </>
    );
  if (waiting) return <span><Skeleton width={120} /></span>;
  return head && (
    <Menu label="Conversation" width={180} trigger={<button type="button" className="tb chat-title"><span>{head.title}</span><Icon name={ArrowDown01Icon} size={14} /></button>}>
      <ChatItems chat={head} running={running} does={does} />
    </Menu>
  );
}

/** A row's mark for one that is being answered: dots to the eye, which a screen reader doesn't say. */
const Working = () => <><span aria-hidden="true">…</span><span className="sr-only">Working</span></>;
/** It waits for the person, not at a usage limit. */
const needsYou = (thread: Remote["thread"]) => thread.status === "waiting" && !thread.waitsUntil;
/** Over an agent's conversation: its name, and where it is or that it waits for the person, as its row in the list, which a phone doesn't show beside it. */
function FarBar({ host, thread }: { host: Host; thread: string }) {
  const head = useHead(host.id, thread);
  const wait = head && threadWait(host, head);
  return (
    <>
      <span>{head?.title || host.name}</span>
      {head && (head.title || wait) && <small className="chat-where">{wait ?? (needsYou(head) ? "Needs you" : host.name)}</small>}
    </>
  );
}

/** A new conversation: the assistant, which looks down at what is written, the box, and under it a few things to ask, or what it asks first (`children`). */
function Hello({ composer, canEdit, on, needsKey, app, onPick, children }: { /** No AI key is there yet, which the assistant answers with. */ needsKey?: boolean; /** The app in front, with what it says to ask first: its words. */ app?: { name: string; starters: string[] }; /** The box, which says whether there are words in it. */ composer: (onWriting: (writing: boolean) => void) => ReactNode; canEdit: boolean; /** The computer picked for it, whose agent it is for: the ideas are the assistant's in this browser. */ on?: string; onPick: (idea: Idea) => void; children?: ReactNode }) {
  const [writing, setWriting] = useState(false);
  const some = useMemo(() => someIdeas(4), []);
  const ideas = app ? app.starters.map((ask) => ({ label: ask, ask })) : some;
  return (
    <div className="chat-hello">
      <AgentDots size={52} looking={writing} />
      <h1>{on ? `What should an agent do on ${on}?` : "How can I help?"}</h1>
      {composer(setWriting)}
      {canEdit && !on && needsKey && (
        <div className="chat-key">
          <p>Alto's assistant answers with an AI key of your own. <button type="button" onClick={() => void alto.openExternal(KEYS_PAGE).catch(() => {})}>Where do I get one?</button></p>
          <button type="button" className="outline-btn" onClick={addKey}>Add a key</button>
        </div>
      )}
      {children}
      {canEdit && !children && !on && app && <small>From {app.name}</small>}
      {canEdit && !children && !on && (
        <ul>
          {ideas.map((idea) => (
            <li key={idea.label}>
              <button type="button" className="pill is-words" onClick={() => onPick(idea)}><span>{idea.label}</span></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A conversation's shape while it is read: what was asked, and what came back. */
const ThreadWait = () => (
  <div className="chat-messages">
    {[["46%", 92, 84, 52], ["32%", 88, 64]].map(([asked, ...lines]) => (
      <Fragment key={asked}>
        <div className="chat-asked"><Skeleton width={asked} height={40} radius={16} /></div>
        <div className="chat-answer">{lines.map((width) => <Skeleton key={width} width={`${width}%`} />)}</div>
      </Fragment>
    ))}
  </div>
);

function Thread({ chat, held, original, running, made, onProblem, onLink, at, past, canEdit, onRetry, onGoOn, onReload }: { /** It moved here, and what was cut can be had whole. */ original?: Original; /** It is only read: nothing is being answered in it. */ past?: boolean; chat: string; held?: Held; running?: Run; /** The app it is about. */ made?: Made; onProblem?: (e: unknown) => void; onLink?: (link: Linked) => void; at: number; canEdit: boolean; onRetry: () => void; onGoOn?: () => void; onReload: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // The newest words stay in view until the person scrolls away from them.
  const foot = useFoot(box, 60);
  // What the person sends takes them back to them.
  const asked = !!running;
  useLayoutEffect(() => {
    if (asked) foot.toFoot();
  }, [asked]);
  const messages = held?.messages ?? [];
  const last = messages[messages.length - 1];
  // Being written by another page: one here holds its lock, and one on another device goes on writing.
  const going = !running && last?.from === "assistant" ? last.going : undefined;
  /** The last message, while it has no whole answer: a page here may be sending it still. */
  const open = !running && !past && (going || last?.from === "person") ? last!.id : undefined;
  /** The one nobody is at any more. */
  const [quietAt, setQuietAt] = useState<string>();
  const quiet = !!open && quietAt === open;
  useEffect(() => {
    if (!open) return;
    let gone = false;
    const since = performance.now();
    const look = async () => {
      const old = Date.now() - at > QUIET_MS;
      const over = going && going !== DEVICE ? old : !(await isBusy(chat, open)) && (!!going || old || performance.now() - since > START_MS);
      if (!gone) setQuietAt(over ? open : undefined);
    };
    void look();
    const timer = setInterval(() => void look(), 3000);
    return () => ((gone = true), clearInterval(timer));
  }, [open, going, chat, at]);
  // The app is under the newest answer that changed it, once that is done.
  const changed = made && messages.filter((m) => m.from === "assistant" && (!m.going || quiet || m !== last) && m.parts.some((p) => p.type === "step" && p.error === undefined && CHANGES.has(p.name))).at(-1)?.id;
  const finished = !running && last?.from === "assistant" && (!going || quiet) ? withoutWriter(last, CLOSED) : undefined;
  const notice = quiet && last?.from === "person" ? CLOSED : finished?.stop;
  // Trying again would repeat what the assistant already did.
  const goOn = canEdit && last?.from === "assistant" && (last.stop?.code === "cut" || last.parts.some((p) => p.type === "step" && p.error === undefined)) ? onGoOn : undefined;
  return (
    <div className="chat-scroll" ref={box} {...foot.handlers}>
      {!held && <span className="sr-only" role="status">Opening the conversation</span>}
      <SkeletonReveal loading={!held} skeleton={<ThreadWait />}>
        {held && <div role="log" aria-label="Messages"><ol className="chat-messages">
          {held.failed && <li><Notice tone="problem" title="This conversation can't be read" action={{ label: "Try again", run: onReload }}>{held.failed}</Notice></li>}
          {messages.map((m) => (m.from === "person" ? <Asked key={m.id} message={m} original={original?.has.has(m.id) ? original : undefined} onLink={m.files && onLink} /> : running && m.id === last?.id && m.going ? null : <Answered key={m.id} parts={m.parts} whole={original?.has.has(m.id) && !m.again ? () => original.of(m.id) : undefined} model={m.model} onAgain={canEdit && finished && m.id === finished.id && !finished.stop ? onRetry : undefined}>{m.id === changed && <App made={made!} rev={held.rev} onProblem={onProblem!} />}</Answered>))}
          {running && <Writing now={running.now} />}
          {going && !quiet && <li><ShimmerText>{going === DEVICE ? "Answering in another window" : "Answering on another device"}</ShimmerText></li>}
          {/* A notice is read out by itself, once. */}
          {notice && <li aria-live="off"><Why stop={notice} onRetry={canEdit ? onRetry : undefined} onGoOn={goOn} /></li>}
        </ol></div>}
      </SkeletonReveal>
    </div>
  );
}

/** What a browser shows as a picture and nothing else. */
const PICTURES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** A moved conversation's messages as they were. */
interface Original {
  /** The messages it has: what was said since the move has no other form than the one shown. */
  has: ReadonlySet<string>;
  of: (message: string) => Promise<OldMessage>;
  onProblem: (e: unknown) => void;
}

const Asked = memo(function Asked({ message, original, onLink }: { message: Extract<Message, { from: "person" }>; original?: Original; onLink?: (link: Linked) => void }) {
  /** What was attached, as it was: a picture in its full size in a page of its own, anything else saved: an SVG in a page of its own could run a script as Chat. */
  const open = (i: number) => {
    const page = window.open("", "_blank");
    original!.of(message.id).then(async (m) => {
      const part = (m.attachments ?? []).flatMap((a) => (a.content ?? []).filter((p) => (p.type === "image" && p.image.startsWith("data:")) || (p.type === "text" && p.text)))[i];
      const blob = part?.type === "image" ? await (await fetch(part.image)).blob() : new Blob([part?.type === "text" ? part.text : ""], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      if (page && PICTURES.has(blob.type)) page.location.href = url;
      else (page?.close(), saveFile(url, message.files![i]!.name));
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }).catch((e: unknown) => (page?.close(), original!.onProblem(e)));
  };
  // A link stands in the words where its tag was.
  const words = byTags(message.text, (message.files ?? []).flatMap((f) => (f.link ? [{ name: f.name, link: f.link, at: f.at }] : [])));
  const apart = message.files?.filter((f) => !f.link || !words.some((w) => typeof w !== "string" && w.name === f.name));
  return (
    <li className="chat-asked">
      <Who said="Message" />
      {!!apart?.length && <Files files={apart} onOpen={original && open} onLink={onLink} />}
      {message.text && <p>{words.map((w, i) => (typeof w === "string" ? w : <LinkTag key={i} {...w} onLink={onLink} />))}</p>}
    </li>
  );
});

function LinkTag({ onLink, ...named }: Named & { onLink?: (link: Linked) => void }) {
  const { icon, color } = tagOf(named);
  const name = <TagName media={icon} color={color}>{named.name}</TagName>;
  return onLink ? <button type="button" className="chat-link" onClick={() => onLink(named.link)}>{name}</button> : name;
}

/** Saves what is at `url` as `name`. */
function saveFile(url: string, name: string) {
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
}

const Files = ({ files, onOpen, onLink }: { files: Attached[]; /** Shows one as it was before it moved here. */ onOpen?: (i: number) => void; onLink?: (link: Linked) => void }) => (
  <ul className="chat-files" aria-label="Attached">
    {files.map((f, i) => {
      const picture = ownPicture(f.link?.icon ?? (f.type === "image" ? f.data : undefined));
      return (
        <li key={i}>
          {picture ? <img src={picture} alt="" /> : <Icon name={f.link ? iconOf(f.link, f.name) : File01Icon} />}
          {f.link && onLink ? <button type="button" className="chat-link" onClick={() => onLink(f.link!)}>{f.name}</button> : <span>{f.name}</span>}
          {onOpen && <IconButton icon={ArrowExpand01Icon} label={`Open ${f.name} as it was`} onClick={() => onOpen(i)} />}
        </li>
      );
    })}
  </ul>
);

/** A tool as a line of the trace: while it runs, once it ran, when it couldn't. */
const TOOLS: Record<string, [icon: AnyIcon, doing: string, done: string, failed: string]> = {
  create_dev_app: [PackageIcon, "Making", "Made", "Couldn't make"],
  add_kit: [PaintBrush01Icon, "Adding the kit", "Added the kit", "Couldn't add the kit"],
  write_file: [PencilEdit02Icon, "Writing", "Wrote", "Couldn't write"],
  read_file: [File01Icon, "Reading", "Read", "Couldn't read"],
  delete_file: [Delete02Icon, "Deleting", "Deleted", "Couldn't delete"],
  list_files: [Folder01Icon, "Listing the files", "Listed the files", "Couldn't list the files"],
  get_app_logs: [SourceCodeIcon, "Reading the logs", "Read the logs", "Couldn't read the logs"],
  skill: [BookOpen01Icon, "Reading how to do it", "Read how to do it", "Couldn't read how to do it"],
  plan: [LeftToRightListBulletIcon, "Planning", "Planned", "Couldn't plan"],
};
const fileTool = (name: string) => inFileName(name)?.replaceAll("_", " ").trim();
const tool = (name: string): (typeof TOOLS)[string] => {
  const there = fileTool(name);
  if (there) return [File01Icon, `In the file: ${there}`, `In the file: ${there}`, `Didn't work in the file: ${there}`];
  return OWN_TOOLS(name);
};
const OWN_TOOLS = (name: string) => fromTable(TOOLS, name) ?? [AiMagicIcon, "Working", "Did a step", "Couldn't do a step"];
const what = ({ name, input }: Step) => {
  if (name === "create_dev_app") return String(input.name ?? "the app");
  if (name === "plan" && Array.isArray(input.steps)) return `${input.steps.length} ${input.steps.length === 1 ? "step" : "steps"}`;
  return ["write_file", "read_file", "delete_file"].includes(name) ? String(input.path ?? "a file") : "";
};

/** What came back from a step, or what was sent where that says more. */
function detail({ name, input, output }: Step): ReactNode {
  if (name === "plan" && Array.isArray(input.steps)) return <ol>{input.steps.map((s, i) => <li key={i}>{String(s)}</li>)}</ol>;
  if (inFileName(name) !== undefined) return <pre tabIndex={0}>{[Object.keys(input).length > 0 && `Sent: ${JSON.stringify(input, null, 2)}`, output !== undefined && `Answer: ${typeof output === "string" ? output : JSON.stringify(output, null, 2)}`].filter(Boolean).join("\n\n")}</pre>;
  const text = name === "write_file" ? String(input.content ?? "") : typeof output === "string" ? output : JSON.stringify(output, null, 2);
  return text && <pre tabIndex={0}>{text}</pre>;
}

/** The person said no to Alto's question before it: theirs, and no failure. */
const saidNo = (step: Step) => step.error === SAID_NO;

/** One thing the assistant did. One of Chat's own that failed starts open, on why; in a file that is words and code for the model, and starts closed. */
function Did({ step: kept, whole }: { step: Step; /** The step as it was, where this one is cut. */ whole?: () => Promise<Step> }) {
  const [all, setAll] = useState<Step>();
  const [problem, setProblem] = useState<string>();
  const step = all ?? kept;
  const [icon, , done, failed] = tool(step.name);
  const there = fileTool(step.name);
  if (saidNo(step)) return <TraceStep icon={icon} title={there ? `You said no: ${there}` : "You said no"} />;
  const more = whole && !all && isCut([kept.input, kept.output, kept.error]) && (
    <p>
      <button type="button" className="muted-btn" onClick={() => whole().then(setAll, (e: unknown) => setProblem(errorText(e)))}>Show all of it</button> {problem}
    </p>
  );
  const bad = step.error !== undefined;
  const why = bad && <p>{step.error}</p>;
  const details = (!bad || there !== undefined) && detail(step);
  return <TraceStep icon={icon} title={`${bad ? failed : done} ${what(step)}`.trim()} status={bad ? "failed" : undefined} defaultOpen={bad && there === undefined}>{(why || details || more) && <>{why}{details}{more}</>}</TraceStep>;
}

/** The app an answer made or changed, which a press opens beside the conversation. `rev`: the conversation's, as its icon may have changed since. */
function App({ made, rev, onProblem }: { made: Made; rev: number; onProblem: (e: unknown) => void }) {
  const [draft, setDraft] = useState<{ icon?: string; gone?: true }>();
  const isGone = (e: unknown) => e instanceof CloudError && e.code === "no-draft";
  useEffect(() => {
    let current = true;
    alto.drafts.read(made.id).then(
      (files) => current && setDraft({ icon: files["/favicon.svg"] }),
      (e: unknown) => current && setDraft((d) => (isGone(e) ? { gone: true } : (d ?? {}))),
    );
    return () => void (current = false);
  }, [made.id, rev]);
  return (
    <button type="button" className="card chat-made" disabled={draft?.gone} onClick={() => void alto.drafts.open(made.id).catch((e: unknown) => (isGone(e) ? setDraft({ gone: true }) : onProblem(e)))}>
      <ListRow
        title={made.name}
        about={draft?.gone ? "Deleted, or made in another browser" : "Open the app"}
        media={draft && (draft.icon ? <img src={`data:image/svg+xml,${encodeURIComponent(draft.icon)}`} alt="" /> : <Icon name={PackageIcon} size={20} />)}
      />
    </button>
  );
}

/** Under an answer: its words copied, and the newest one written again. */
function Under({ parts, onAgain }: { parts: Part[]; onAgain?: () => void }) {
  const words = parts.flatMap((p) => (p.type === "text" ? [p.text.trim()] : [])).join("\n\n");
  if (!words && !onAgain) return null;
  return (
    <div className="chat-under" data-newest={onAgain ? "" : undefined}>
      {words && <CopyButton text={words} size={14} />}
      {onAgain && <IconButton size={14} icon={RefreshIcon} label="Regenerate" onClick={onAgain} />}
    </div>
  );
}

/** The step at `at` of an answer of Alto's earlier chat, all of it. */
function stepOf(m: OldMessage, at: number): Step {
  const call = m.content.filter((p) => p.type === "tool-call")[at];
  if (!call) throw new Error("The original doesn't have this step.");
  return { type: "step", name: call.toolName, input: call.args as Record<string, unknown>, ...(call.isError ? { error: String(call.result) } : { output: call.result }) };
}

const Answered = memo(function Answered({ parts, whole, doing, model, live, onAgain, children }: { /** What it made, after its words. */ children?: ReactNode; parts: Part[]; /** The answer as it was, for one that moved here with something cut. */ whole?: () => Promise<OldMessage>; doing?: string; model?: string; live?: boolean; onAgain?: () => void }) {
  // Steps in a row are one trace.
  const groups: Part[][] = [];
  for (const p of parts) {
    const group = groups[groups.length - 1];
    if (p.type === "step" && group?.[0]?.type === "step") group.push(p);
    else groups.push([p]);
  }
  const lastText = parts[parts.length - 1]?.type === "text";
  return (
    // Read out once it is whole, in an item of its own: until then only what it is doing is.
    <li className="chat-answer" aria-live={live ? "off" : undefined}>
      <Who said="Answer" />
      {groups.map((group, i) => {
        const [first] = group;
        if (first!.type === "text") return live ? <Growing key={i} text={first!.text} /> : <p key={i}>{first!.text}</p>;
        const steps = group as Step[];
        const count = steps.filter((s) => !saidNo(s)).length;
        const lines = steps.map((s, j) => <Did key={j} step={s} whole={whole && (async () => stepOf(await whole(), parts.filter((p) => p.type === "step").indexOf(s)))} />);
        // Several are one line once the answer went on.
        const over = !live || i < groups.length - 1;
        return <Trace key={i}>{over && count > 2 ? <TraceStep icon={AiMagicIcon} title={`Took ${count} steps`}><Trace>{lines}</Trace></TraceStep> : lines}</Trace>;
      })}
      {live && (doing || !lastText) && <div role="status">{doing ? <Trace><TraceStep icon={tool(doing)[0]} title={tool(doing)[1]} status="running" /></Trace> : <ShimmerText>Thinking</ShimmerText>}</div>}
      {model && <small>Answered by {model}, not the model you picked.{!/claude/.test(model) ? "" : " ChatGPT's models need the AI Gateway app."}</small>}
      {children}
      {!live && <Under parts={parts} onAgain={onAgain} />}
    </li>
  );
});

/** Words still being written, each line a block: a browser lays out only the last one as more come, however long the answer is, and what is selected in the others stays so. */
const Growing = ({ text }: { text: string }) => <p>{text.split(/(?<=\n)/).map((line, i) => <span key={i}>{line}</span>)}</p>;

/** The answer being written, drawn by itself at each word. */
function Writing({ now }: { now: Streamed }) {
  const { parts, doing } = useSyncExternalStore(now.subscribe, now.get);
  return <Answered parts={parts} doing={doing} live />;
}

/** Why there is no answer, or not the whole of one, and what to do about it. `onGoOn`: there is something to go on from, which trying again would do a second time. */
function Why({ stop, onRetry, onGoOn }: { stop: Stop; onRetry?: () => void; onGoOn?: () => void }) {
  const again = onRetry && { label: "Try again", run: onRetry };
  const ways = again && [...(onGoOn ? [{ label: "Go on", run: onGoOn }] : []), again];
  if (stop.code === "stopped") return <Notice title="Stopped" action={ways} />;
  if (stop.code === "cut") return <Notice title={stop.message} action={ways} />;
  const has = /refused|gateway/i.test(stop.message);
  if (stop.code === "not-configured")
    return (
      // There is a key, but the company refused it, or the person's AI Gateway has none: Alto's words say which.
      <Notice tone="warning" title={has ? "Chat can't use your AI key" : "Chat needs an AI key"} action={again}>
        <p>{has ? stop.message : "It answers with your own key, so you pay the AI company and nobody else. Add one in Settings, then try again."}</p>
        <p className="chat-ways">
          <button type="button" className="outline-btn" onClick={() => void alto.openSettings().catch(() => {})}>Open Settings</button>
          <button type="button" className="muted-btn" onClick={() => void alto.openExternal(KEYS_PAGE).catch(() => {})}>Get a key from Anthropic</button>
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
  return <Notice tone={stop.code === "closed" ? undefined : "problem"} title={stop.code === "closed" ? "No answer yet" : "Chat couldn't answer"} action={ways}>{stop.message}</Notice>;
}

/** Alto itself, whose own pages (Home, Explore) come as an app does (AssistantContext.app). */
const ALTO = "did:web:alto-os.com";

/** One answer: the page's name for it, and the file it may work in. */
type Asking = { id: string; file?: InFile };
/** One that began before its message was sent, and the conversation that goes to. */
type Early = { chat: string; turn: Asking };
/** The words in a box that go off once an AI key is there, and when that was asked for, for a page that starts again meanwhile: soon after, and unchanged. */
type Waits = { text: string; at: number };
const WAITS_MS = 15 * 60_000;
/** What the page that asked holds for as long as it is there. */
const waitsIn = (box: string) => `waits:${box}`;
const namesOf = (front: AssistantContext) => JSON.stringify({ app: front.app.name, ...(front.file && { file: front.file.name }) });
/** What is in front, for the model: other people's words, and said so. */
function inFront(front: AssistantContext | null): string | undefined {
  if (!front || front.draft) return undefined;
  if (front.app.did === ALTO) return `In Alto the person has Alto's own page ${JSON.stringify(front.app.name)} open beside you. You can't see what is on it; if they ask about it, have them say or paste what they mean.`;
  return `In Alto the person has this open beside you, by the names others gave it: ${namesOf(front)}. You can't read it or change it; if they ask about it, have them select or paste what they mean.`;
}

/** What is attached in each box of this page and not sent yet, by its conversation, as its words are kept. */
const attached = new Map<string, Attached[]>();
/** Whether a box here has a file that isn't sent. */
const holdsFiles = () => [...attached.values()].some((files) => files.length > 0);
/** The words of a box, and what is linked in them, in place of those it had. The box shows them once it starts again. */
function putIn(chat: string, text: string, links: Named[]) {
  // The links first: another window reads both as the words change.
  mine.keep(`links:${chat}`, links.length ? links : undefined);
  mine.keep(`text:${chat}`, text || undefined);
}
/** Puts words and files back in a box, before what is in it by now. The box shows them once it starts again. */
function putBack(chat: string, text: string, files: Attached[], links = files.flatMap(({ name, link, at }): Named[] => (link ? [{ name, link, at }] : []))) {
  const all = joined({ text, links }, { text: mine.kept<string>(`text:${chat}`) ?? "", links: mine.kept<Named[]>(`links:${chat}`) ?? [] });
  putIn(chat, all.text, all.links);
  const own = files.filter((f) => !f.link);
  if (own.length) attached.set(chat, [...own, ...(attached.get(chat) ?? [])]);
}

/** What was written in the box of `chat` goes to that of `to`: a new one's, where the conversation was deleted somewhere else. False when there was nothing. */
function boxGoes(chat: string, to = "new"): boolean {
  const [text, files, links] = [mine.kept<string>(`text:${chat}`) ?? "", attached.get(chat) ?? [], mine.kept<Named[]>(`links:${chat}`) ?? []];
  if (!text && !files.length) return false;
  putBack(to, text, files, links);
  putIn(chat, "", []);
  attached.delete(chat);
  return true;
}

/** Takes a message out of the box it was put back in: false where it was changed there. */
function takeOut(chat: string, { text, files }: Extract<Message, { from: "person" }>): boolean {
  // None where the page started again since: it keeps no files.
  const has = attached.get(chat);
  const left = has?.filter((h) => !files?.some((f) => f.name === h.name && f.data === h.data));
  // What only its own words linked goes with them.
  const rest = text ? without({ text: mine.kept<string>(`text:${chat}`) ?? "", links: mine.kept<Named[]>(`links:${chat}`) ?? [] }, text) : undefined;
  if (text ? !rest : has && left?.length === has.length) return false;
  if (rest) putIn(chat, rest.text, rest.links);
  if (left) attached.set(chat, left);
  return true;
}

/** Whether a box was there since the page opened. */
let boxShown = false;

/** Focuses the box, with the caret after its words. */
function atEnd(box: TagBox) {
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  return box;
}

/** What this browser has to pick from: Claude's models, and ChatGPT's while an app holds the AI gateway role (models.ts). */
const ownModels = (gateway: boolean | undefined): Provider[] => [{ id: "claude", name: "Claude", icon: ClaudeLogo, models: CLAUDE_MODELS.map((m) => ({ ...m, about: m.description })) }, ...(gateway ? [{ id: "openai", name: "ChatGPT, with AI Gateway", icon: OpenaiLogo, models: GPT_MODELS.map((m) => ({ ...m, about: "With AI Gateway" })) }] : [])];

function Composer({ known, chat, empty, onWriting, running, waiting, model, gateway, onModel, needsKey, onBefore, onSend, onStop, onProblem, mayRestart, answering, quote, onQuoted, about, chats, read, places, onPlace, onElsewhere, host, onStarted, onTold, favorites, onFavor, offers }: Stars & {
  /** The computer a new conversation is to run on, in place of this browser: the same box starts an agent there, with the words in it alone. */
  host?: Host;
  onStarted: (thread: string) => void;
  onTold: (problem: string) => void;
  /** Experimental (agents.ts), for a person with computers of their own: where a conversation can run, this browser first, and what picks another. The model's menu then lists them too. */
  places?: Place[];
  onPlace: (host: string | undefined) => void;
  /** The conversation has begun: what starts a new one somewhere else, with what is in this box. */
  onElsewhere?: (to: NewPlace) => void;
  /** Another one: what is kept of the box may be another. */
  known: number;
  chat: string;
  empty: boolean;
  /** Whether there are words in it now. */
  onWriting?: (writing: boolean) => void;
  running?: Run;
  /** The conversation isn't read yet, or its first message isn't kept yet: if that comes back to the box, nothing was sent after it. */
  waiting: boolean;
  model: string;
  /** Whether an app holds the AI gateway role. */
  gateway?: boolean;
  onModel: (id: string) => void;
  /** No AI key is there (key.ts): `onBefore` comes before the message is taken out of the box, with its words where they are all of it. */
  needsKey?: boolean;
  onBefore: (alone?: string) => Promise<Early | undefined>;
  /** False where it couldn't be sent, and is back in its box: which may not be this one, as a first message opens its conversation. */
  onSend: (text: string, files: Attached[], quoted: Attached[], early: Early | undefined) => Promise<boolean>;
  onStop: () => void;
  onProblem: (e: unknown) => void;
  /** The kit's dictate's, before the page starts again for the microphone: a file in a box is unsent, and an answer being written is `answering`. */
  mayRestart: MayRestart;
  answering: () => boolean;
  /** What is selected in the app in front; it goes along with a message, unless the person takes it off. */
  quote: EmbeddedSelection | null;
  /** It went along or was taken off, or is back as the message couldn't be kept. */
  onQuoted: (gone: boolean) => void;
  /** The draft a new conversation would be about. */
  about?: string;
  /** The person's conversations, to link to, and what was said in one. */
  chats: Head[];
  read: (chat: string) => Promise<Message[]>;
}) {
  // Words not sent yet come back with the conversation, after a restart of the page too.
  const [text, setText] = useState(() => mine.kept<string>(`text:${chat}`) ?? "");
  /** `edit`: what changed in them, where that isn't the field's to say: the tags move with it. */
  const type = (next: string, edit?: Edit) => {
    if (edit) name(moved(now.current.named, edit));
    now.current.text = next;
    setText(next);
    mine.keep(`text:${chat}`, next || undefined);
  };
  // The same box in another tab, or what was in it before it was known whose it is.
  useEffect(() => {
    const changed = () => {
      const text = mine.kept<string>(`text:${chat}`) ?? "";
      now.current = { text, named: placed(text, mine.kept<Named[]>(`links:${chat}`) ?? []) };
      setText(text);
      setNamed(now.current.named);
    };
    changed();
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, [chat, known]);
  useEffect(() => onWriting?.(!!text), [!text]);
  const [files, setFiles] = useState<Attached[]>(() => attached.get(chat) ?? []);
  const change = (next: Attached[]) => (attached.set(chat, next), setFiles(next));
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<TagBox>(null);

  // Ready to type, where the page has the focus: a frame may not take it. Alto gives it a moment after the page is drawn.
  // Not where a press brings it, which goes where they pressed. And not as Chat opens on a phone, which would bring up its
  // keyboard: Alto doesn't tell an app whether somebody was writing in the page before this one.
  useEffect(() => {
    const opens = !boxShown;
    boxShown = true;
    if (opens && matchMedia("(pointer: coarse)").matches) return;
    if (document.hasFocus()) return void atEnd(box.current!);
    const end = () => (window.removeEventListener("focus", came), window.removeEventListener("pointerdown", end, true));
    const came = () => (end(), document.activeElement === document.body && atEnd(box.current!));
    window.addEventListener("focus", came);
    window.addEventListener("pointerdown", end, true);
    return () => void end();
  }, []);

  const add = async (list: Iterable<File>) => {
    const refused: string[] = [];
    for (const file of list) {
      try {
        const one = await attach(file);
        change([...(attached.get(chat) ?? []), one]);
      } catch (e) {
        refused.push(errorText(e));
      }
    }
    // In one, as the next one said takes the place of the last.
    if (refused.length) onProblem(new Error(refused.join(" ")));
  };
  // The "@" menu, over the box: what is picked is a tag in the words, and goes with the message while it is there.
  const form = useRef<HTMLFormElement>(null);
  const sign = useAt(box, text, type);
  const { query } = sign;
  const links = useLinks(query?.trim().toLowerCase(), (ask) => alto.files.links({ ask }), chats.filter((c) => c.id !== chat && c.title));
  const [row, setRow] = useState(0);
  const at = Math.min(row, links.rows.length - 1);
  useEffect(() => setRow(0), [query, links.tab]);
  const offered = links.any || links.waiting;
  /** All that was linked in this box, one of a name, also what has no tag in it any more: an undo brings that back. Only what has one is kept. */
  const [named, setNamed] = useState<Named[]>(() => placed(text, mine.kept<Named[]>(`links:${chat}`) ?? []));
  const name = (next: Named[]) => {
    now.current.named = next;
    setNamed(next);
    const there = next.filter((n) => n.at?.length);
    mine.keep(`links:${chat}`, there.length ? there : undefined);
  };
  /** Both as they are, also for one that changes them later (dictation). */
  const now = useRef({ text, named });
  /** What the person did in the field: the tags are where it has them. */
  const written = (field: TagBox, typed: string | null) => {
    const next = field.placed(now.current.named);
    if (next.some((n, i) => String(n.at) !== String(now.current.named[i]!.at))) name(next);
    sign.typed(field, offered, typed);
  };
  const link = ({ label, link }: LinkRow) => {
    if (!link) return links.ask();
    const own = nameFor(label, link, sign.rest, named);
    // The link before the words, as putIn.
    sign.put(`${own} `, (edit) => name(withTag(named, { name: own, link }, edit)));
  };
  const { listening, onDictate, drop: hush } = useDictation({ into: () => box.current!, write: (next) => type(next, editOf(now.current.text, next)), at: () => ({ host: host?.id, pick: hostPick }), mayRestart, answering, onProblem: (problem) => onProblem(new Error(problem)) });
  /** The conversations that are linked are being read, or Alto asks for the AI key. The box keeps its words until that is done, and can't be changed. */
  const [reading, setReading] = useState(false);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (reading || !refocus.current) return;
    refocus.current = false;
    atEnd(box.current!);
  }, [reading]);
  // An agent on a computer: what can start there, and what is picked of it.
  const { all, refused: refusedWhy, silent } = useAgents(host);
  const [hostPick, setHostPick] = useState(() => keptOver("pick"));
  const providers = host && all ? providersOf(all, host) : undefined;
  const on = host ? settle(providers ?? [], hostPick?.place === host.id ? hostPick : { place: host.id }) : undefined;
  const agent = on?.provider && !on.provider.problem ? on.provider : undefined;
  const [starting, setStarting] = useState(false);
  const ready = host ? !!text.trim() && !!agent && !starting : !!(text.trim() || files.length) && !sending && !waiting && !running;
  /** Starts the agent with the words in the box, and nothing else of Chat's: Alto asks the person first, in its own window. */
  function start() {
    setStarting(true);
    agents.start(host!.id, { harness: agent!.id, model: on!.model?.id, effort: on!.effort?.id || undefined, message: { id: crypto.randomUUID(), text: text.trim() } }).then(
      ({ thread }) => (type(""), name([]), onStarted(thread)),
      (e: unknown) => {
        setStarting(false);
        const why = failed(e, host!);
        if (why) onTold(why);
      },
    );
  }
  /** `before`: as while no key is there, though one is now. */
  async function submit(before = !!needsKey) {
    if (!ready) return;
    hush();
    if (host) return start();
    setSending(true);
    let early: Early | undefined;
    if (before) {
      refocus.current = true;
      setReading(true);
      early = await onBefore(files.length || quote ? undefined : text);
      setReading(false);
      if (!early || !form.current) return setSending(false);
    }
    const quoted: Attached[] = quote ? [{ name: quote.label, type: "text", data: `Selected in ${quote.app.name}${quote.lines ? `, lines ${quote.lines.join(" to ")}` : ""}: ${quote.text ?? quote.label}` }] : [];
    const used = tagged(box.current!, named);
    let linked: Attached[] = [];
    if (used.length) {
      refocus.current = form.current!.contains(document.activeElement);
      setReading(true);
      try {
        linked = await Promise.all(used.map((n) => linkedAs(n, read)));
      } catch (e) {
        onProblem(e);
        return setSending(false);
      } finally {
        setReading(false);
      }
      // The person went to another conversation, and may have changed this box since: it is there, not sent.
      if (!form.current) return;
    }
    type("");
    // One that was still being added when this was sent stays.
    change((attached.get(chat) ?? []).filter((f) => !files.includes(f)));
    name([]);
    onQuoted(true);
    if (!(await onSend(text.trim(), [...files, ...linked], quoted, early))) onQuoted(false);
    setSending(false);
  }
  // Where no window opens for the key (Alto on an iPhone's Home Screen), Alto went to its page in this one's place and is back.
  useEffect(() => {
    if (needsKey !== false || !ready || host) return;
    if (!mine.kept<Waits>(`waits:${chat}`)) return;
    let current = true;
    void navigator.locks.request(lockOf(waitsIn(chat)), { ifAvailable: true }, (free) => {
      const waits = free && current ? mine.kept<Waits>(`waits:${chat}`) : undefined;
      if (!waits) return;
      mine.keep(`waits:${chat}`, undefined, "now");
      if (waits.text === text && Date.now() - waits.at < WAITS_MS) void submit(true);
    });
    return () => void (current = false);
  }, [needsKey, ready, host]);
  const onKey = (e: KeyboardEvent) => {
    if (!host && query !== undefined && links.any && menuKey(e, { rows: links.rows, at, onAt: setRow, onPick: link, onTab: links.next, onClose: sign.close })) return e.preventDefault();
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) (e.preventDefault(), void submit());
  };
  const asked = chatModel(model);
  const hint = host ? (agent ? `Say what ${agent.name} should do` : "Say what to do") : about ? `Ask about ${about}, or for a change` : empty ? "Ask anything" : "Write a message";
  const shown = [...files.map((f, i) => ({ id: String(i), name: f.name, image: f.type === "image" ? ownPicture(f.data) : undefined })), ...(quote && !host ? [{ id: "quote", name: `${quote.label} in ${quote.app.name}` }] : [])];
  return (
    <>
      <Float show={!host && query !== undefined && links.any}>
        {() => {
          const { left, top, width } = form.current!.getBoundingClientRect();
          return <LinkMenu links={links} at={at} onAt={setRow} onPick={link} style={{ left, width, bottom: innerHeight - top + 6, maxHeight: Math.min(400, top - 14) }} />;
        }}
      </Float>
      <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => (void add([...e.target.files!]), (e.target.value = ""))} />
      <ComposerBox
        ref={form}
        className="chat-composer"
        inert={reading || starting}
        docked={!empty}
        text={text}
        hints={host ? [hint] : [hint, "Type @ to link a file, app or chat"]}
        field={<TagField box={box} label="Message" value={text} tags={host ? NO_TAGS : named.map(tagOf)} onChange={written} onSelect={sign.selected} onKeyDown={onKey} />}
        files={shown}
        held={!ready}
        listening={listening}
        onSend={() => void submit()}
        onStop={running && !running.over ? onStop : undefined}
        // An agent on a computer takes the words alone: nothing else is offered for it, and what is selected in front isn't shown as going along.
        onFiles={host ? undefined : (list) => void add(list)}
        onRemoveFile={(id) => (id === "quote" ? onQuoted(true) : change(files.filter((_, i) => String(i) !== id)))}
        onDictate={onDictate}
        add={
          !host && <Menu label="Add" side="top" width={260} trigger={<IconButton icon={Add01Icon} label="Files and links" data-plus />}>
            <Item icon={Attachment01Icon} onSelect={() => picker.current!.click()}>Attach files</Item>
            <Item icon={AtIcon} shortcut="@" onSelect={() => sign.toggle(offered)}>Link a file, app or chat</Item>
          </Menu>
        }
        tray={
          <>
            <Picker
              // For a person without a host of their own it has this browser alone: its models, and the starred ones over them.
              places={places ?? ONLY_HERE}
              providers={host ? providers : ownModels(gateway)}
              problem={host ? refusedWhy : undefined}
              value={host ? (hostPick?.place === host.id ? hostPick : { place: host.id }) : { place: BROWSER.id, provider: asked.gateway ? "openai" : "claude", model }}
              mode={host ? AGENT_MODES["acts on its own"] : undefined}
              onElsewhere={places && onElsewhere && (({ place, pick }) => onElsewhere({ host: place === BROWSER.id ? undefined : place, pick }))}
              onOpen={askRefusedAgain}
              favorites={favorites}
              onFavor={onFavor}
              offers={offers}
              iconOf={starIcon}
              // The same menu stays open as a place is picked: its models come beside it. A starred one of another place comes whole.
              onChange={(to) => (to.place === host?.id ? setHostPick(to) : to.place !== BROWSER.id ? (setHostPick(to), onPlace(to.place)) : (host && onPlace(undefined), (to.model || !host) && onModel(to.model ?? (to.provider === "openai" ? GPT_MODELS : CLAUDE_MODELS)[0]!.id)))}
            />
          </>
        }
      />
      {host && files.length > 0 && <Notice title={`${files.length === 1 ? "The attached file stays" : `The ${files.length} attached files stay`} in this browser`}>An agent on a host gets your words alone for now. Pick This browser to send {files.length === 1 ? "it" : "them"}.</Notice>}
      {host && silent && <Silent host={host} />}
      {host && refusedWhy !== undefined && <Notice tone="warning" title={`Chat can't start an agent on ${host.name}`}>{refusedWhy}</Notice>}
      {host && (starting ? <span role="status"><ShimmerText>Alto asks you before it starts</ShimmerText></span> : all && !agent && refusedWhy === undefined && <Notice tone="warning" title={`No agent can start on ${host.name} now`}>Sign in to one on that host, then start here.</Notice>)}
    </>
  );
}

const NO_TAGS: ReturnType<typeof tagOf>[] = [];
const ONLY_HERE = [BROWSER];

/** The person's conversations, their home file; signed out there is none. */
async function start(had?: string): Promise<Started> {
  let id = had;
  let found = had !== undefined;
  try {
    // Without a file, signed out say, Alto says over the page what it takes, with Sign in.
    if (!id) {
      const file = await alto.liveFile();
      found = true;
      id = file?.actor ?? (await alto.files.open({ kind: "Chat" }))?.ids[0];
    }
    if (!id) return { problem: "Open Chat from Alto's Home." };
    if (!had) mineIs(ownKept({ left: () => (leaves(), following.left()), known: (...had) => (look(), following.known(...had)) }));
    const opens = alto.liveWorkers.open(id);
    const chat = named() ?? justMade();
    const first = chat ? { chat, got: readChat(new LiveWorker(id), chat) } : undefined;
    // One that fails is read again once the list is here, which says why.
    first?.got.catch(() => {});
    return { worker: await opens, first };
  } catch (e) {
    // Try again opens the same file: asking Alto for it again could show a picker, or make a second file.
    // Only a lookup that failed has neither yet, and starts over.
    return { problem: e instanceof CloudError && e.code === "signed-out" ? "Sign in to chat: your conversations are kept in your account." : errorText(e), retry: (id || !found) && isRetryable(e) ? () => start(id) : undefined };
  }
}

type Started = Opened & { first?: First };

const root = createRoot(document.getElementById("root")!);
const show = ({ worker, first, problem, retry }: Started) =>
  root.render(
    worker ? (
      <Live worker={worker} first={first} />
    ) : (
      <div className="alone" role="alert">
        <p>{problem}</p>
        {retry && <button type="button" className="outline-btn" onClick={tryAgain(retry, show)}>Try again</button>}
      </div>
    ),
  );

void start().then(show);
