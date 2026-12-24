// Canvas's page: a board without edges (board.tsx), live for everyone on its file. With a host (signed in) the board
// is the file's: its state and commands are the file's Statewire host's (backend/src/host.ts), over cloudTransport,
// and an agent's item shows the moment it is added. Signed out, or on a file still on this device, it is a board in
// this browser, which is only a cache (Safari wipes it at every quit): it moves into the file the first time the
// person's own opens here. Shared from there, it is a link's board (link.ts): in the cloud with no owner, live for
// everyone who has the link, with no account. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the board is the
// ground, and the bar, the tools and the settings float over it.
import "./styles.css";
import { CanvasIcon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveText, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useAppName } from "alto-ui/app-name";
import { Icon, Skeleton, SkeletonReveal, Waiting, type Connection } from "alto-ui/kit";
import { sameItems, useKept } from "alto-ui/shared-kept";
import { useCanWrite } from "alto-ui/live";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { addItems, changeItems, DEFAULTS, itemOf, removeItems, settingsOf, type AgentNames, type Item, type Presence, type State } from "../backend/src/board";
import type { Commands } from "../backend/src/host";
import { Board, type Send } from "./board";
import { EMPTY, LINK_CHARS, LINK_IMAGE_CHARS, merge, parse, stampNow, textOf, type Linked } from "./link";
import { batches, newId } from "./ops";
import { ShareByLink } from "./share";
import { welcome, WELCOME_FILE } from "./welcome";

// Shown inside another page (Alto's Home shows a file as a widget; another app shows one with alto.embedFile): the
// board alone, with none of its bars or tools (styles.css :root[data-shown]). Nothing there changes it, and whoever looks
// at that page isn't one more person on the board (useHere). Alto says so with its hello, before it says which file this is.
let shownInside = false;
alto.onSelection(() => {
  shownInside = true;
  document.documentElement.setAttribute("data-shown", "");
});

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
/** A board in this browser has no connection to lose. */
const HERE: Connection = { reconnect: () => {}, degraded: false };

/**
 * What a command makes of a board, as its host would (board.ts): this page's changes the file hasn't answered yet, laid
 * over the board as the file has it, so nothing done here waits; and every change to a board kept in this browser.
 */
function fold(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "add") addItems(draft, command.params[0].flatMap((raw) => (typeof itemOf(raw) === "string" ? [] : [itemOf(raw) as Item])));
  else if (command.method === "change") changeItems(draft, command.params[0]);
  else if (command.method === "remove") removeItems(draft, command.params[0]);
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
  return here && !shownInside;
}

/** The file's board, live for everyone on it. `moveIn`: where this browser kept boards (kept), to move into it. */
function LiveBoard({ worker, moveIn }: { worker: LiveWorker; moveIn: string[] }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic: fold });
  const canEdit = useCanWrite(worker);
  const [tab] = useState(() => newId());
  const [profileNames, setProfileNames] = useState<Record<string, string>>({});
  const peerUsers = (state?.peers ?? [])
    .map((p) => p.user)
    .filter((u) => u && !(u in profileNames))
    .join(" ");
  useEffect(() => {
    if (!peerUsers) return;
    let live = true;
    void worker
      .profiles()
      .then((profiles) => {
        if (!live) return;
        const found: Record<string, string> = {};
        for (const u of peerUsers.split(" ")) {
          found[u] = profiles.find((p) => p.id === u)?.name ?? "";
        }
        setProfileNames((was) => ({ ...was, ...found }));
      })
      .catch(() => {
        if (!live) return;
        const empty: Record<string, string> = {};
        for (const u of peerUsers.split(" ")) empty[u] = "";
        setProfileNames((was) => ({ ...was, ...empty }));
      });
    return () => {
      live = false;
    };
  }, [worker, peerUsers]);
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
  const known = useRef(new Map<string, Promise<string | null>>());
  const pictures = useCallback(
    (id: string) => {
      if (!known.current.has(id)) known.current.set(id, worker.call<string | null>("image", id));
      return known.current.get(id)!;
    },
    [worker],
  );
  const send = useRef(commands);
  send.current = commands;
  const keepPicture = useCallback((id: string, data: string) => {
    known.current.set(id, Promise.resolve(data));
    return send.current.image(id, data);
  }, []);
  const onPresence = useCallback((now: Omit<Presence, "tab">) => {
    try {
      setContext("default", { tab, ...now });
    } catch (e) {
      alto.reportError("presence-refused", e);
    }
  }, [setContext, tab]);
  const here = useHere();
  // A file that never shows this page's person back shows them to no one: Alto hears.
  const unseen = here && connection.status === "connected" && !state?.peers?.some((p) => p.tab === tab);
  useEffect(() => {
    if (!unseen) return;
    const timer = setTimeout(() => alto.reportError("presence-unseen"), 10_000);
    return () => clearTimeout(timer);
  }, [unseen]);
  const moving = useRef(false);
  useEffect(() => {
    if (!state || moving.current || !moveIn.length) return;
    moving.current = true;
    // A file's own board always moves into it; the one made signed out, with no file, only into a board with nothing on it.
    void moveKept(moveIn.filter((key) => key !== LOCAL_KEY || !state.items.length), commands).catch((e: unknown) => console.error("[canvas] this browser's board didn't all move into the file; it stays here, and moves on the next open:", e));
  }, [state, commands, moveIn]);
  // The others, by the names their accounts have; one whose account shows none is a guest. An agent, by its own.
  const others = useMemo(
    () => (state?.peers ?? []).filter((p) => p.tab !== tab).map((p) => (p.agent ? { ...p, name: agentNames[p.id]?.name ?? p.name, unverified: agentNames[p.id]?.unverified } : { ...p, name: profileNames[p.user] || p.name })),
    [state?.peers, profileNames, agentNames, tab],
  );
  if (!state) return connection.degraded ? <><Waiting connection={connection} worker={worker} what="board" /><Name /></> : <Opening />;
  return (
    <Board
      state={state}
      send={commands}
      canEdit={canEdit}
      connection={connection}
      pictures={pictures}
      keepPicture={keepPicture}
      peers={others}
      onPresence={here ? onPresence : undefined}
      onShare={() => alto.share(worker.id)}
    />
  );
}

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

/**
 * Moves the boards this browser kept into the file: their pictures, then their items, each under its own id and where
 * it was, so one the file has already (a move cut short, run again) adds nothing. A board leaves this browser once all
 * of it is in the file.
 */
async function moveKept(keys: string[], send: Send) {
  for (const key of keys) {
    const items = kept(key)?.items ?? [];
    for (const item of items) {
      const data = item.kind === "image" ? localStorage.getItem(pictureKey(key, item.image)) : null;
      if (data) await send.image((item as { image: string }).image, data);
    }
    // One whose picture this browser lost would be refused, and the rest with it.
    const whole = items.filter((item) => item.kind !== "image" || localStorage.getItem(pictureKey(key, item.image)));
    for (const batch of batches(whole)) await send.add(batch);
    for (const name of Object.keys(localStorage)) if (name === key || name.startsWith(`${key}/image/`)) localStorage.removeItem(name);
  }
}

/** Too much for a link: what it holds, and the two ways on. */
const TOO_BIG = "A board shared by a link holds about 500 KB. Take some pictures or drawing off it, or sign in to share it from your account.";

/**
 * A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that
 * has it open shares it (alto-ui/shared-kept). Its Share makes
 * it a link anyone can open with no account (ShareByLink): the board goes to the cloud as that link's text, this page
 * goes on as one of the link's (`onLinked`, LinkBoard), and what this browser kept of it goes, since the link has it.
 */
function LocalBoard({ storage, first, onLinked }: { storage: string; first?: () => State; onLinked: (live: LiveText) => void }) {
  // Where this browser's storage is full, the board goes on in this page.
  const [state, change] = useKept<State>(storage, boardIn, () => {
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
  const memory = useRef(new Map<string, string>());
  const [sharing, setSharing] = useState(false);
  const [send] = useState<Send>(() => {
    const run = (command: Statewire.Command<Commands>) =>
      change((s) => {
        // A change is made in copies of the items it names, so the rest are the same ones and aren't drawn again.
        const named = new Set(command.method === "change" ? command.params[0].map((p) => p.id) : []);
        const next = { items: s.items.map((item) => (named.has(item.id) ? { ...item } : item)), settings: { ...s.settings } };
        fold(next, command);
        return next;
      });
    const command = (method: string, ...params: unknown[]) => run({ method, params } as unknown as Statewire.Command<Commands>);
    return {
      add: async (items) => command("add", items),
      change: async (changes) => command("change", changes),
      remove: async (ids) => command("remove", ids),
      settings: async (patch) => command("settings", patch),
      image: async (id, data) => {
        memory.current.set(id, data);
        try {
          localStorage.setItem(pictureKey(storage, id), data);
        } catch {
          // Too large for this browser's storage: the picture stays while this page does.
        }
      },
    };
  });
  const picture = (id: string) => memory.current.get(id) ?? localStorage.getItem(pictureKey(storage, id));
  const pictures = useCallback(async (id: string) => picture(id), [storage]);
  async function link() {
    const now = Date.now();
    const images = Object.fromEntries(state.items.flatMap((item) => (item.kind === "image" && picture(item.image) ? [[item.image, picture(item.image)!]] : [])));
    const text = textOf({ items: state.items, settings: state.settings, settingsAt: now, at: Object.fromEntries(state.items.map((item) => [item.id, now])), gone: {}, images });
    if (text.length > LINK_CHARS) throw new Error(TOO_BIG);
    await alto.shareFile(text);
    const live = await alto.liveText();
    if (!live) throw new Error("The link was made, but this page couldn't join it. Open the board again.");
    for (const name of Object.keys(localStorage)) if (name === storage || name.startsWith(`${storage}/image/`)) localStorage.removeItem(name);
    onLinked(live);
  }
  return (
    <>
      {/* Its pictures are kept as small as a link's, so the board can become one. */}
      <Board state={state} send={send} canEdit connection={HERE} pictures={pictures} keepPicture={send.image} pictureMax={LINK_IMAGE_CHARS} onShare={async () => setSharing(true)} />
      <ShareByLink open={sharing} onOpenChange={setSharing} onCreate={link} onPeople={() => (setSharing(false), void alto.share().catch(() => {}))} />
    </>
  );
}

/**
 * A board shared by a link (link.ts): its text is in the cloud with no owner, and everyone who has the link, signed in
 * or not, is on it now. Every change here is written to it a moment later, whole; what others write is merged with
 * what is here, item by item, its stamps held to when the cloud stored it, and written back when this page had more.
 * `sharing`: the link was just made here, and its dialog is open to copy it.
 */
function LinkBoard({ live, sharing: made = false }: { live: LiveText; sharing?: boolean }) {
  const [board, setBoard] = useState<Linked>();
  /** The board as it is now, for what runs between two draws. */
  const now = useRef<Linked>(EMPTY);
  const [here, setHere] = useState(live.status.state === "live" ? live.status.peers : 1);
  const [connection, setConnection] = useState<Connection>(HERE);
  const [sharing, setSharing] = useState(made);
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
    // A page that is going writes what it has at once.
    const leave = () => {
      if (!writing.current) return;
      clearTimeout(writing.current);
      live.save(textOf(now.current));
    };
    addEventListener("pagehide", leave);
    return () => {
      dead = true;
      offChange();
      offStatus();
      removeEventListener("pagehide", leave);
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
      if (command.method === "remove") for (const id of command.params[0]) if (there.has(id)) (gone[id] = t), delete at[id];
      const made: Linked = { ...was, items: next.items, settings: next.settings, settingsAt: command.method === "settings" ? t : was.settingsAt, at, gone };
      if (command.method !== "remove" && textOf(made).length > LINK_CHARS) throw new Error(TOO_BIG);
      put(made);
      write();
    };
    const command = (method: string, ...params: unknown[]) => run({ method, params } as unknown as Statewire.Command<Commands>);
    return {
      add: async (items) => command("add", items),
      change: async (changes) => command("change", changes),
      remove: async (ids) => command("remove", ids),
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
      <ShareByLink open={sharing} onOpenChange={setSharing} url={live.url} onCreate={async () => {}} onPeople={() => (setSharing(false), void alto.share().catch(() => {}))} />
    </>
  );
}

/** `link`: the board is shared by a link; `sharing`: one just made on this page. `welcome`: the board in this browser is Home's Welcome file, which starts as the Welcome board (welcome.ts). */
type Shown = { worker?: LiveWorker; local?: string; welcome?: boolean; link?: LiveText; sharing?: boolean; problem?: string; moveIn?: string[] };

function Page() {
  const [shown, setShown] = useState<Shown>();
  useEffect(() => void start().then(setShown), []);
  if (!shown) return <Opening />;
  if (shown.worker) return <LiveBoard worker={shown.worker} moveIn={shown.moveIn ?? []} />;
  if (shown.link) return <LinkBoard live={shown.link} sharing={shown.sharing} />;
  if (shown.local) return <LocalBoard key={shown.local} storage={shown.local} first={shown.welcome ? welcome : undefined} onLinked={(link) => setShown({ link, sharing: true })} />;
  return (
    <>
      <div className="alone" role="alert">
        <p>{shown.problem}</p>
      </div>
      <Name />
    </>
  );
}

/**
 * The file Alto opened the app on, or the person's home file; signed out with no file, or a file no host has taken yet,
 * a board kept in this browser, or the board of the link it is shared by. Alto moves a file on this device to the person's host as soon as one takes it (the manifest's
 * alto.movesIn), and what this browser kept for it moves into the file then.
 */
async function start(): Promise<Shown> {
  const signedOut = (e: unknown) => e instanceof CloudError && e.code === "signed-out";
  // A file shared by a link is that link's board, for whoever opens it, signed in or not: asked first, since such a
  // file has no host behind it and would else pass for one still on this device.
  const link = await alto.liveText().catch(() => undefined);
  if (link) return { link };
  let id: string | undefined;
  const moveIn: string[] = [];
  try {
    const file = await alto.liveFile();
    // A file on this device has no LiveWorker behind it yet: its board stays in this browser until it does. Signed in
    // too, while no host can take it.
    if (file && !file.actor) return { local: localKey(file.id), welcome: file.id === WELCOME_FILE };
    id = file?.actor ?? (await alto.files.open({ kind: "Canvas" }))?.ids[0];
    if (file) moveIn.push(localKey(file.id));
  } catch (e) {
    if (signedOut(e)) return { local: localKey() };
    return { problem: `Open Canvas from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a board from Alto's Home." };
  try {
    const worker = await alto.liveWorkers.open(id);
    // The board made signed out, with no file, goes into a file of the person's own, never one shared with them.
    if (worker.roles.includes("owner") && localStorage.getItem(LOCAL_KEY)) moveIn.push(LOCAL_KEY);
    return { worker, moveIn: [...new Set(moveIn)] };
  } catch (e) {
    // Signed out too: a board kept here in its place would pass for the file, empty. In a tab Alto says so over the page,
    // with Sign in.
    return { problem: errorText(e) };
  }
}

createRoot(document.getElementById("root")!).render(<Page />);
