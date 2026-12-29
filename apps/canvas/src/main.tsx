// Canvas's page: a board without edges (board.tsx), live for everyone on its file. With a host (signed in) the board
// is the file's: its state and commands are the file's Statewire host's (backend/src/host.ts), over cloudTransport,
// and an agent's item shows the moment it is added. Signed out, or on a file still on this device, it is a board in
// this browser, which is only a cache (Safari wipes it at every quit). Signed in, it moves into the person's own file:
// by itself while that is empty and nobody else is seen to have it, else once they say yes (alto-ui/move-in).
// Sharing takes an account (alto.share). A board shared before it did is a link's board (link.ts): in the cloud with no
// owner, live for everyone who has the link. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the board is the
// ground, and the bar, the tools and the settings float over it.
import "./styles.css";
import { CanvasIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveText } from "@alto-os/sdk";
import { openBoard, type BoardFile, type LiveBoardFile } from "../../shared/board-file";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useLiveBoard } from "../../shared/use-live-board";
import { onPageAway } from "alto-ui/on-page-away";
import { useAppName } from "alto-ui/app-name";
import { PARTS, type Sent } from "alto-ui/begun";
import type { Thing } from "alto-ui/since";
import { shownInside, useProfiles } from "alto-ui/here";
import { templateOnCard } from "alto-ui/templates";
import { Icon, Skeleton, SkeletonReveal, Waiting, type Connection } from "alto-ui/kit";
import { sameItems, useKept, useUnkeptNote } from "alto-ui/shared-kept";
import { markOf } from "alto-ui/as-seen";
import { MOVING, movingOut, useMoveIn, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Statewire } from "statewire";
import { addItems, changeItems, DEFAULTS, itemOf, removeItems, settingsOf, type AgentNames, type Item, type LineItem, type Patch, type Presence, type Settings, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { Board, type Send } from "./board";
import { EMPTY, LINK_CHARS, LINK_IMAGE_CHARS, merge, parse, stampNow, textOf, type Linked } from "./link";
import { endsOf } from "../shared/geometry";
import { batches, newId } from "./ops";
import { LinkDialog } from "./share";
import { templateItems } from "./templates";
import { isWelcome, welcome, WELCOME_FILE } from "./welcome";

// Shown inside another page (Alto's Home shows a file as a widget; another app shows one with alto.embedFile): the
// board alone, with none of its bars or tools (styles.css :root[data-shown]). Nothing there changes it, and whoever looks
// at that page isn't one more person on the board (useHere). Alto says so with its hello, before it says which file this is.
alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

/** A board in this browser has no connection to lose. */
const HERE: Connection = { reconnect: () => {}, degraded: false };

/**
 * What a command makes of a board, as its host would (board.ts): this page's changes the file hasn't answered yet, laid
 * over the board as the file has it, so nothing done here waits; and every change to a board kept in this browser.
 * Not what a move sends (`sent`, alto-ui/move-in MOVING): that is on the board once the file says so. `again`: the board
 * may have the change already, as one kept in this browser does (alto-ui/shared-kept).
 */
function fold(draft: State, command: Statewire.Command<Commands>, sent?: { localMeta: unknown }, again = false) {
  if (sent?.localMeta === MOVING) return;
  if (command.method === "add") addItems(draft, command.params[0].flatMap((raw) => (typeof itemOf(raw) === "string" ? [] : [itemOf(raw) as Item])));
  else if (command.method === "change") changeItems(draft, command.params[0], command.params[1], again);
  else if (command.method === "remove") removeItems(draft, command.params[0], command.params[1]);
  else if (command.method === "settings") {
    const next = settingsOf(command.params[0]);
    if (typeof next !== "string") Object.assign(draft.settings, next);
  }
}

/** Before the board is here: its shape, at rest. Words would only say what a person sees already. */
function Opening() {
  return (
    <>
      <div className="cv-opening">
        <SkeletonReveal
          loading
          skeleton={
            <div className="cv-opening-items">
              <Skeleton width={200} height={200} radius={12} />
              <Skeleton width={160} height={120} radius={16} />
              <Skeleton width={240} height={14} />
            </div>
          }
        >
          {null}
        </SkeletonReveal>
      </div>
      <Name />
      <div className="cv-tools" aria-hidden>
        <Skeleton width={320} height={32} radius={999} />
      </div>
    </>
  );
}

/** The bar with what this is alone, while there is no board to act on. */
function Name() {
  const name = useAppName();
  return (
    <header className="bar">
      <div className="bar-side">
        <h1 className="pill is-words">
          <Icon name={CanvasIcon} />
          <span>{name}</span>
        </h1>
      </div>
    </header>
  );
}

/** Longer than Alto keeps a page it started out of sight and nobody opened (workers/dashboard/src/lib/opening.ts DROP_MS, then AppView's LINGER_MS). */
const OPENED_MS = 3_500;

/**
 * Whether this page's person is on the board, for the others to see. The rule, by where the page is:
 *   - its own tab or window: at once, since Alto gives it the keyboard;
 *   - Alto's side window: once they point at it, press or type, or else once it has been there for OPENED_MS;
 *   - started out of sight, as someone points at the file on Home: never, since it is gone by then;
 *   - a widget on Home, or inside another page: never (shownInside).
 * A page can't ask Alto which of the first three it is.
 */
function useHere(): boolean {
  const [here, setHere] = useState(() => document.hasFocus());
  useEffect(() => {
    if (here) return;
    const come = () => setHere(true);
    const signs = ["focus", "pointermove", "pointerdown", "keydown"];
    for (const sign of signs) addEventListener(sign, come, { once: true });
    const timer = setTimeout(come, Math.max(0, OPENED_MS - performance.now()));
    return () => {
      clearTimeout(timer);
      signs.forEach((sign) => removeEventListener(sign, come));
    };
  }, [here]);
  return here && !shownInside();
}

/** How a draft's page sends (alto-ui/begun useQueue): a command's change in a board, a command in parts, and changes done over by later ones left out. */
const inChunks = <T,>(all: readonly T[]) => Array.from({ length: Math.ceil(all.length / PARTS) }, (_, i) => all.slice(i * PARTS, (i + 1) * PARTS));
const SETTINGS = "settings";
const QUEUE = {
  apply: (draft: State, sent: Sent) => fold(draft, sent as unknown as Statewire.Command<Commands>, undefined, true),
  parts: ({ method, params: [first, ...rest] }: Sent): Sent[] => (Array.isArray(first) && first.length > PARTS ? inChunks(first).map((some) => ({ method, params: [some, ...rest] })) : [{ method, params: [first, ...rest] }]),
  fewer: (sent: Sent[]): Sent[] => {
    // Not words: what they were changed from goes with each.
    const plain = ({ method, params }: Sent) => method === "change" && params[1] === undefined && (params[0] as Patch[]).every((patch) => patch.text === undefined);
    const end = sent.findIndex((one) => !plain(one));
    const run = end < 0 ? sent : sent.slice(0, end);
    const by = new Map<string, Patch>();
    for (const { params } of run) for (const patch of params[0] as Patch[]) by.set(patch.id, { ...by.get(patch.id), ...patch });
    const made = inChunks([...by.values()]).map((some) => ({ method: "change", params: [some] }));
    return made.length < run.length ? [...made, ...sent.slice(run.length)] : sent;
  },
  // The board's settings are one thing more. A thing's place in the pile is the file's to say.
  things: ({ items, settings }: State): Thing[] => [...(items as unknown as Thing[]), { id: SETTINGS, ...settings }],
  state: (things: Thing[]): State => ({ items: things.filter(({ id }) => id !== SETTINGS) as unknown as Item[], settings: { ...DEFAULTS, ...things.find(({ id }) => id === SETTINGS), id: undefined } as unknown as State["settings"] }),
  touches: ({ method, params: [first] }: Sent): string[] => (method === "settings" ? [SETTINGS] : method === "image" ? [] : (first as (string | { id: string })[]).map((one) => (typeof one === "string" ? one : one.id))),
  words: "text",
  beside: (thing: Thing): Thing => ({ ...thing, id: newId(), x: (thing.x as number) + 24, y: (thing.y as number) + 24 }),
  undone: ({ method, params: [first, words] }: Sent, answer: unknown) => {
    const { ids = [], kept = [] } = (answer ?? {}) as { ids?: string[]; kept?: string[] };
    return method === "remove" ? kept.length > 0 : method === "change" && !!words && (first as Patch[]).some(({ id, text }) => text !== undefined && !ids.includes(id));
  },
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>): Sent[] => {
    const words = (ids: string[]) => Object.fromEntries(ids.flatMap((id) => (typeof now.get(id)?.text === "string" ? [[id, now.get(id)!.text]] : [])));
    const patches = change.map((thing) => Object.fromEntries(Object.entries(thing).map(([key, value]) => [key, value ?? null])) as Patch);
    const settings = patches.find(({ id }) => id === SETTINGS);
    const rest = patches.filter(({ id }) => id !== SETTINGS);
    return [
      ...(add.length ? [{ method: "add", params: [add] }] : []),
      ...(rest.length ? [{ method: "change", params: [rest, words(rest.flatMap(({ id, text }) => (text === undefined ? [] : [id])))] }] : []),
      ...(settings ? [{ method: "settings", params: [Object.fromEntries(Object.entries(settings).filter(([key]) => key !== "id"))] }] : []),
      ...(remove.length ? [{ method: "remove", params: [remove, words(remove)] }] : []),
    ];
  },
  past: ({ method, params }: Sent, before: Sent[]) => {
    if (method !== "remove") return undefined;
    const gone = new Set(params[0] as string[]);
    // What waited to be put up or changed and is gone now isn't, or it would be back.
    return before.flatMap((sent) => {
      if (sent.method !== "add" && sent.method !== "change") return [sent];
      const left = (sent.params[0] as { id: string }[]).filter(({ id }) => !gone.has(id));
      return left.length ? [{ ...sent, params: [left, ...sent.params.slice(1)] }] : [];
    });
  },
};

/**
 * The file's board, live for everyone on it. `moveIn`: where this browser kept boards (kept), to move into it (moveOf).
 * `file`: its id here, for a draft made without an account, or one that was and has changes left (leftOf). `begun`: the file isn't made before the first change to it, and starts as `first`, which goes into it before that change. `left`: what a page before this one did that
 * the file doesn't have.
 */
function LiveBoard(board: LiveBoardFile) {
  const { worker, file, moveIn, begun, left = [] } = board;
  const [first] = useState<State | undefined>(() => {
    if (!begun) return;
    return file === WELCOME_FILE && !left.length ? welcome(true) : { items: [], settings: DEFAULTS };
  });
  /** The data of the pictures this page has: for the page after it too, where the file is lost (whole). */
  const images = useRef<Record<string, string>>(Object.fromEntries(left.flatMap(({ method, params }) => (method === "image" ? [params as [string, string]] : []))));
  const { state, getState, send: sent, connection, note, onCloseNote, canEdit, sendMove, line, setContext } = useLiveBoard<State, Commands>(board, {
    transport: cloudTransport<State, Commands>,
    initialState: first,
    optimistic: fold,
    queue: QUEUE,
    whole: (current) => wholeOf(current, images.current),
  });
  const [tab] = useState(() => newId());
  const profiles = useProfiles(worker, (state?.peers ?? []).map((p) => p.user));
  // What the agents call themselves, where this person may see it (Canvas.agentNames); the others are an agent, unnamed.
  const [agentNames, setAgentNames] = useState<AgentNames>({});
  const agents = (state?.peers ?? []).flatMap((p) => (p.agent ? [p.id] : [])).join(" ");
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (agents.split(" ").every((id) => !id || asked.current.has(id))) return;
    for (const id of agents.split(" ")) asked.current.add(id);
    void worker.call<AgentNames>("agentNames").then(setAgentNames, () => {});
  }, [worker, agents]);
  // A picture's data comes from the file once; one put up here is known already.
  const known = useRef(new Map<string, Promise<string | null>>(Object.entries(images.current).map(([id, data]) => [id, Promise.resolve(data)])));
  const pictures = useCallback(
    (id: string) => {
      if (!known.current.has(id)) {
        const asked = worker.call<string | null>("image", id);
        known.current.set(id, asked);
        void asked.then((data) => data && (images.current = { ...images.current, [id]: data }), () => {});
      }
      return known.current.get(id)!;
    },
    [worker],
  );
  /** What the board started with is on its way into the file. */
  const sown = useRef(!first);
  const send = useRef<Send>(sent);
  send.current = first ? sowing(sent, first, sown) : sent;
  const keepPicture = useCallback((id: string, data: string) => {
    known.current.set(id, Promise.resolve(data));
    images.current = { ...images.current, [id]: data };
    return send.current.image(id, data);
  }, []);
  const changed = useCallback(() => sown.current || left.length > 0, []);
  const onPresence = useCallback((now: Omit<Presence, "tab">) => {
    try {
      setContext("default", { tab, ...now });
    } catch (e) {
      alto.reportError("presence-refused", e);
    }
  }, [setContext, tab]);
  const here = useHere();
  // A file that never shows this page's person back shows them to no one: Alto hears.
  const unseen = here && line.status === "connected" && !state?.peers?.some((p) => p.tab === tab);
  useEffect(() => {
    if (!unseen) return;
    const timer = setTimeout(() => alto.reportError("presence-unseen"), 10_000);
    return () => clearTimeout(timer);
  }, [unseen]);
  const moved = useMoveIn(!!state, () => moveIn.map((key) => moveOf(key, worker.id, getState as () => State, sendMove)), MOVE_WORDS);
  // The others, by the names their accounts have; one whose account shows none is a guest. An agent, by its own.
  const others = useMemo(
    () => (state?.peers ?? []).filter((p) => p.tab !== tab).map((p) => (p.agent ? { ...p, name: agentNames[p.id]?.name ?? p.name, unverified: agentNames[p.id]?.unverified } : { ...p, name: profiles[p.user]?.name || p.name })),
    [state?.peers, profiles, agentNames, tab],
  );
  if (!state) return connection.degraded ? <><Waiting connection={connection} worker={worker} what="board" /><Name /></> : <Opening />;
  /** Nobody else is on a board that isn't made. */
  const there = !begun || line.status === "connected";
  return (
    <>
      <Board
        state={state}
        send={send.current}
        canEdit={canEdit}
        connection={connection}
        pictures={pictures}
        keepPicture={keepPicture}
        begun={begun && changed}
        peers={others}
        onPresence={here && there ? onPresence : undefined}
        onShare={() => (begun?.made() === false ? alto.share() : alto.share(worker.id))}
        note={moved.toast ?? note}
        onCloseNote={(id) => (onCloseNote(id), moved.close(id))}
      />
      <MoveQuestion question={moved.question} />
    </>
  );
}

/** The commands that make a board: its pictures, its items and its settings. An item that is there already is left as it is. */
function wholeOf({ items, settings }: State, images: Record<string, string>): Sent[] {
  const own = unset(settings, DEFAULTS);
  return [
    ...items.flatMap((item) => (item.kind === "image" && images[item.image] ? [{ method: "image", params: [item.image, images[item.image]] }] : [])),
    ...(items.length ? batches(items).map((batch) => ({ method: "add", params: [batch] })) : []),
    ...(Object.keys(own).length ? [{ method: "settings", params: [own] }] : []),
  ];
}
/** `commands`, the first of which puts what the board started with into its file before it. */
const sowing = (commands: Send, first: State, sown: { current: boolean }): Send => {
  const after = <A extends unknown[]>(send: (...args: A) => Promise<unknown>) => (...args: A) => {
    if (!sown.current) {
      sown.current = true;
      // One the file refuses is said by the change that comes after it.
      for (const { method, params } of wholeOf(first, {})) void (commands as unknown as Record<string, (...params: unknown[]) => Promise<unknown>>)[method]!(...params).catch(() => {});
    }
    return send(...args);
  };
  return { add: after(commands.add), change: after(commands.change), remove: after(commands.remove), settings: after(commands.settings), image: after(commands.image) };
};

/** Where this browser keeps a board: the one made signed out, or a file's while it is on this device. Its pictures are beside it, each under its name. */
const LOCAL_KEY = "canvas";
const localKey = (file?: string) => (file ? `${LOCAL_KEY}:${file}` : LOCAL_KEY);
const pictureKey = (board: string, id: string) => `${board}/image/${id}`;

/** The board in a kept text, with the items that are as they were in `was` the same ones; undefined when it holds none. */
function boardIn(text: string, was?: State): State | undefined {
  try {
    const state = JSON.parse(text) as State;
    if (Array.isArray(state.items)) return { items: sameItems(state.items.flatMap((raw) => (typeof itemOf(raw) === "string" ? [] : [itemOf(raw) as Item])), was?.items), settings: { ...DEFAULTS, ...(settingsOf(state.settings) as object) } };
  } catch {
    // Nothing kept there.
  }
  return undefined;
}
const kept = (key: string) => boardIn(localStorage.getItem(key) ?? "");

/** What is `mine` of the settings where the board still has a new one's: what someone chose there stays. */
const unset = (mine: Settings, there: Settings) =>
  Object.fromEntries(Object.entries(mine).filter(([name, value]) => value !== there[name as keyof Settings] && there[name as keyof Settings] === DEFAULTS[name as keyof Settings])) as Partial<Settings>;

/** Sends one of a move's commands (useMoveSend). */
type MoveSend = <K extends keyof Commands>(method: K, ...params: Parameters<Commands[K]>) => Promise<unknown>;

/**
 * How the board this browser kept under `key` moves into the file `to` (alto-ui/move-in): each item under its own id and
 * where it was, its picture before it, and the settings the file has none of its own for.
 */
function moveOf(key: string, to: string, board: () => State, send: MoveSend): MoveIn {
  const items = (parts: { what: unknown }[]) => parts.map((p) => p.what as Item);
  return {
    key,
    to,
    read() {
      const state = kept(key);
      return state && { parts: state.items.map((item) => ({ id: item.id, what: item })), own: state.settings };
    },
    empty: () => !board().items.length,
    there: (id) => board().items.find((item) => item.id === id),
    next: (left) => left.slice(0, batches(items(left))[0]!.length),
    async add(parts) {
      const whole: Item[] = [];
      for (const item of items(parts)) {
        const data = item.kind === "image" ? localStorage.getItem(pictureKey(key, item.image)) : null;
        if (item.kind === "image" && data) await send("image", item.image, data);
        // One whose picture this browser lost would be refused, and the rest with it.
        if (item.kind !== "image" || data) whole.push(item);
      }
      if (whole.length) await send("add", whole);
    },
    whole: true,
    copy: ({ id: of, what }, id, copied, all) => {
      const item = { ...(what as Item), id };
      // In a group of its own, with what else of it is copied.
      if (item.group) item.group = markOf(["group", item.group]);
      if (item.kind === "line") {
        // Joined to the copies of what it was joined to; to anything else it lets go, where it was.
        const { a, b } = endsOf(what as LineItem, new Map(items(all).map((i) => [i.id, i])));
        Object.assign(item, { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y });
        for (const end of ["from", "to"] as const) {
          const to = item[end] && copied(item[end]);
          if (to) item[end] = to;
          else delete item[end];
        }
      }
      return [{ of, part: { id, what: { ...item, x: item.x + 24, y: item.y + 24 } } }];
    },
    async addOwn(settings) {
      const patch = unset(settings as Settings, board().settings);
      if (Object.keys(patch).length) await send("settings", patch);
    },
    drop: () => dropKept(key),
  };
}

/** Takes the board kept under `key` out of this browser, with its pictures. */
function dropKept(key: string) {
  for (const name of Object.keys(localStorage)) if (name === key || name.startsWith(`${key}/image/`)) localStorage.removeItem(name);
}

const MOVE_WORDS: MoveWords = {
  moving: "Moving your board from this device…",
  parts: (n) => `${n} ${n === 1 ? "item" : "items"}`,
  own: "The board's settings",
  file: "this board",
  elsewhere: { text: "Part of a board you made signed out may still be only on this device", detail: "To finish, open the board it was moving into in this browser." },
};

/** Characters of this browser's storage that pictures leave free, for the board's own text: a note or a stroke still fits when no picture does. */
const TEXT_ROOM = 200_000;
/** Keeps a picture's data in this browser under `key`, unless that leaves less than TEXT_ROOM. Whether it did. */
function putPicture(key: string, data: string): boolean {
  const room = `${key}/room`;
  try {
    localStorage.setItem(key, data);
    localStorage.setItem(room, " ".repeat(TEXT_ROOM));
    return true;
  } catch {
    localStorage.removeItem(key);
    return false;
  } finally {
    localStorage.removeItem(room);
  }
}
const NO_PICTURE = "This browser has no room left for that picture, so it isn't on the board. Delete something to make room, or sign in to keep your board in your account.";

/** Too much for a link: what it holds, and the way on. */
const TOO_BIG = "A board shared by a link holds about 500 KB. Take some pictures or drawing off it.";

/**
 * A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that
 * has it open shares it (alto-ui/shared-kept).
 */
function LocalBoard({ storage, first }: { storage: string; first?: () => State }) {
  // Where this browser's storage is full, the board goes on in this page, which says so (useUnkeptNote).
  const [state, change, unkept] = useKept<State>(storage, boardIn, () => {
    if (!first) return { items: [], settings: DEFAULTS };
    // Nothing kept for it yet, and it starts as something (Welcome): kept at once, so it moves into the person's file
    // as it is when they sign in, though they never touched it.
    const drawn = first();
    try {
      localStorage.setItem(storage, JSON.stringify(drawn));
    } catch {
      // As above.
    }
    return drawn;
  });
  /** The data of pictures taken out of this browser to make room (sweep), for an undo. */
  const memory = useRef(new Map<string, string>());
  const { note, close, refused } = useUnkeptNote("board", unkept);
  const latest = useRef(state);
  latest.current = state;
  /** Takes the pictures no item shows out of this browser, but for `but`: those of what was deleted stay until their room is needed. Whether there were any. */
  const sweep = (items: readonly Item[], but: readonly string[] = []) => {
    const shown = new Set([...but, ...items.flatMap((item) => (item.kind === "image" ? [item.image] : []))]);
    const unused = Object.keys(localStorage).filter((name) => name.startsWith(pictureKey(storage, "")) && !shown.has(name.slice(pictureKey(storage, "").length)));
    for (const name of unused) {
      memory.current.set(name.slice(pictureKey(storage, "").length), localStorage.getItem(name)!);
      localStorage.removeItem(name);
    }
    return unused.length > 0;
  };
  const [send] = useState<Send>(() => {
    const put = (id: string, data: string, but: string[]) => {
      const key = pictureKey(storage, id);
      if (!putPicture(key, data) && !(sweep([...latest.current.items, ...(kept(storage)?.items ?? [])], but) && putPicture(key, data))) throw new Error(NO_PICTURE);
    };
    const run = (command: Statewire.Command<Commands>) => {
      let made = latest.current;
      let why = change((s) => {
        // A change is made in copies of the items it names, so the rest are the same ones and aren't drawn again.
        const named = new Set(command.method === "change" ? command.params[0].map((p) => p.id) : []);
        const next = { items: s.items.map((item) => (named.has(item.id) ? { ...item } : item)), settings: { ...s.settings } };
        fold(next, command, undefined, true);
        return (made = next);
      });
      // Gone: what was just put here for a picture goes too, back into this page.
      if (why === "gone") sweep(kept(storage)?.items ?? []);
      else if (why && sweep(made.items)) why = change((s) => s);
      if (why) refused();
    };
    const command = (method: string, ...params: unknown[]) => run({ method, params } as unknown as Statewire.Command<Commands>);
    return {
      add: async (items) => {
        // One an undo brings back, whose data was swept: kept again before its item is.
        const shown = items.flatMap((item) => (item.kind === "image" ? [item.image] : []));
        for (const id of shown) if (localStorage.getItem(pictureKey(storage, id)) === null && memory.current.has(id)) put(id, memory.current.get(id)!, shown);
        command("add", items);
      },
      change: async (changes, was) => command("change", changes, was),
      remove: async (ids, saw) => command("remove", ids, saw),
      settings: async (patch) => command("settings", patch),
      // One this browser has no room for isn't put on the board (board.tsx addPictures).
      image: async (id, data) => put(id, data, []),
    };
  });
  const picture = (id: string) => memory.current.get(id) ?? localStorage.getItem(pictureKey(storage, id));
  const pictures = useCallback(async (id: string) => picture(id), [storage]);
  return (
    // Its pictures are kept small, so that many fit in this browser. Shared from an account only: Alto's sheet says so, with Sign in.
    <Board state={state} send={send} canEdit connection={HERE} pictures={pictures} keepPicture={send.image} pictureMax={LINK_IMAGE_CHARS} movingOut={() => movingOut(storage)} onShare={() => alto.share()} note={note} onCloseNote={close} />
  );
}

/**
 * A board shared by a link (link.ts): its text is in the cloud with no owner, and everyone who has the link, signed in
 * or not, is on it now. Every change here is written to it a moment later, whole; what others write is merged with
 * what is here, item by item, its stamps held to when the cloud stored it, and written back when this page had more.
 */
function LinkBoard({ live }: { live: LiveText }) {
  const [board, setBoard] = useState<Linked>();
  /** The board as it is now, for what runs between two draws. */
  const now = useRef<Linked>(EMPTY);
  const [here, setHere] = useState(live.status.state === "live" ? live.status.peers : 1);
  const [connection, setConnection] = useState<Connection>(HERE);
  const [sharing, setSharing] = useState(false);
  const writing = useRef<ReturnType<typeof setTimeout>>(undefined);
  /**
   * When the cloud stored the text last here, and when that came (performance.now): the cloud's clock is at least that
   * plus the time since, so a stamp made by it is never read as earlier (stampNow).
   */
  const cloud = useRef<{ at: number; came: number }>(undefined);
  const heard = () => {
    if (live.at !== undefined) cloud.current = { at: live.at, came: performance.now() };
  };
  const put = (next: Linked) => {
    now.current = next;
    setBoard(next);
  };
  /** Writes the board to the link soon: a drag's worth of changes is one write. */
  const write = () => {
    clearTimeout(writing.current);
    writing.current = setTimeout(() => {
      writing.current = undefined;
      live.save(textOf(now.current));
    }, 120);
  };
  useEffect(() => {
    let dead = false;
    // The text as it is now, which may be newer than the first, with when the cloud stored it (link.ts).
    void live.loaded().then((text) => {
      if (dead) return;
      heard();
      put(merge(now.current, parse(live.data ?? text, live.at)));
    });
    const offChange = live.onChange((text) => {
      heard();
      const theirs = parse(text, live.at);
      const both = merge(now.current, theirs);
      put(both);
      // What is here and wasn't in what came goes back, so everyone ends on the same board.
      if (textOf(both) !== textOf(theirs)) write();
    });
    const offStatus = live.onStatus((s) => {
      if (s.state === "live") setHere(s.peers);
      setConnection(s.state === "offline" || s.state === "error" ? { reconnect: () => {}, degraded: true, status: "retrying", message: s.message } : HERE);
    });
    // A page that is going, or going out of sight, writes what it has at once.
    const leave = () => {
      if (!writing.current) return;
      clearTimeout(writing.current);
      writing.current = undefined;
      live.save(textOf(now.current));
    };
    const offAway = onPageAway(leave);
    return () => {
      dead = true;
      offChange();
      offStatus();
      offAway();
    };
  }, [live]);
  const [send] = useState<Send>(() => {
    const run = (command: Statewire.Command<Commands>) => {
      const was = now.current;
      const t = stampNow(was, cloud.current ? cloud.current.at + (performance.now() - cloud.current.came) : Date.now());
      const named = new Set(command.method === "change" ? command.params[0].map((p) => p.id) : []);
      const next: State = { items: was.items.map((item) => (named.has(item.id) ? { ...item } : item)), settings: { ...was.settings } };
      fold(next, command);
      // When each item this touched was changed, and what it removed, for the merge (link.ts).
      const there = new Set(was.items.map((item) => item.id));
      const at = { ...was.at };
      const gone = { ...was.gone };
      if (command.method === "add") for (const item of next.items) if (!there.has(item.id)) (at[item.id] = t), delete gone[item.id];
      if (command.method === "change") for (const id of named) if (there.has(id)) at[id] = t;
      if (command.method === "remove") for (const id of command.params[0]) if (there.has(id) && !next.items.some((i) => i.id === id)) (gone[id] = t), delete at[id];
      const made: Linked = { ...was, items: next.items, settings: next.settings, settingsAt: command.method === "settings" ? t : was.settingsAt, at, gone };
      if (command.method !== "remove" && textOf(made).length > LINK_CHARS) throw new Error(TOO_BIG);
      put(made);
      write();
    };
    const command = (method: string, ...params: unknown[]) => run({ method, params } as unknown as Statewire.Command<Commands>);
    return {
      add: async (items) => command("add", items),
      change: async (changes, was) => command("change", changes, was),
      remove: async (ids, saw) => command("remove", ids, saw),
      settings: async (patch) => command("settings", patch),
      // Kept here until its item is added: the text holds the pictures its items show.
      image: async (id, data) => put({ ...now.current, images: { ...now.current.images, [id]: data } }),
    };
  });
  const pictures = useCallback(async (id: string) => now.current.images[id] ?? null, []);
  const state = useMemo<State | undefined>(() => board && { items: board.items, settings: board.settings }, [board?.items, board?.settings]);
  if (!state) return <Opening />;
  return (
    <>
      <Board state={state} send={send} canEdit connection={connection} pictures={pictures} keepPicture={send.image} pictureMax={LINK_IMAGE_CHARS} here={here} onShare={async () => setSharing(true)} />
      <LinkDialog open={sharing} onOpenChange={setSharing} url={live.url} />
    </>
  );
}

const nothing = async () => null;
/** A template as the board it makes, for a card of it on Alto's start page: only to look at, and no file's. */
function TemplateBoard({ items }: { items: Item[] }) {
  const [state] = useState<State>(() => ({ items, settings: DEFAULTS }));
  return <Board state={state} send={{ add: nothing, change: nothing, remove: nothing, settings: nothing, image: nothing }} canEdit={false} connection={HERE} pictures={nothing} keepPicture={nothing} onShare={nothing} />;
}

type Shown = BoardFile | { link: LiveText } | { template: Item[] };

function Page() {
  const [shown, setShown] = useState<Shown>();
  useEffect(() => void start().then(setShown), []);
  if (!shown) return <Opening />;
  if ("worker" in shown) return <LiveBoard {...shown} />;
  if ("link" in shown) return <LinkBoard live={shown.link} />;
  if ("template" in shown) return <TemplateBoard items={shown.template} />;
  if ("local" in shown) return <LocalBoard key={shown.local} storage={shown.local} first={shown.id === WELCOME_FILE ? welcome : undefined} />;
  return (
    <>
      <div className="alone" role="alert">
        <p>{shown.problem}</p>
      </div>
      <Name />
    </>
  );
}

async function start(): Promise<Shown> {
  // A shared link has no host and would otherwise look like a device file.
  const link = await alto.liveText().catch(() => undefined);
  if (link) return { link };
  const template = await templateOnCard(templateItems);
  if (template) return { template };
  return (await openBoard("Canvas", {
    localKey,
    hasKept(id) {
      const key = localKey(id);
      const had = kept(key);
      if (!had) return false;
      if (id !== WELCOME_FILE || !isWelcome(had)) return true;
      dropKept(key);
      return false;
    },
    moveIn(id) {
      return [...(id ? [localKey(id)] : []), LOCAL_KEY].filter((key) => localStorage.getItem(key));
    },
  })) ?? { problem: "Open a board from Alto's Home." };
}

createRoot(document.getElementById("root")!).render(<Page />);
