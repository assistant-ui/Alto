// Canvas's page: a board without edges, live for everyone on its file. With a host (signed in) the board
// is the file's: its state and commands are the file's Statewire host's, over cloudTransport,
// and an agent's item shows the moment it is added. Signed out, or on a file still on this device, it is a board in
// this browser, which is only a cache (Safari wipes it at every quit). Signed in, it moves into the person's own file:
// by itself while that is empty and nobody else is seen to have it, else once they say yes (alto-ui/move-in).
// Sharing takes an account (alto.share). A board shared before it did is a link's board: in the cloud with no
// owner, live for everyone who has the link. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the board is the
// ground, and the bar, the tools and the settings float over it.
import "./styles.css";
import { CanvasIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveText } from "@alto-os/sdk";
import { dropDeleted, openBoard, type BoardFile, type LiveBoardFile } from "../../shared/board-file";
import { tryAgain } from "../../shared/open-file";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useLiveBoard } from "../../shared/use-live-board";
import { useAppName } from "alto-ui/app-name";
import { refusedAs } from "alto-ui/error-text";
import { Queued, type Sent } from "alto-ui/begun";
import { shownInside, useProfiles } from "alto-ui/here";
import { templateOnCard } from "alto-ui/templates";
import { Bar, Icon, Skeleton, SkeletonReveal, Waiting } from "alto-ui/kit";
import { useMoveIn } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULTS, type AgentNames, type Item, type Patch, type Presence, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import type { Statewire } from "statewire";
import { Board, HERE, type Send } from "./board";
import { LinkBoard } from "./link-board";
import { dropKept, kept, LocalBoard, MOVE_WORDS, moveOf, unset } from "./local-board";
import { batches, newId } from "./ops";
import { fold, QUEUE } from "./queue";
import { templateItems } from "./templates";
import { isWelcome, welcome, WELCOME_FILE } from "./welcome";

dropDeleted("canvas", dropKept);

// Shown inside another page (Alto's Home shows a file as a widget; another app shows one with alto.embedFile): the
// board alone, with none of its bars or tools (:root[data-shown]). Nothing there changes it, and whoever looks
// at that page isn't one more person on the board (useHere). Alto says so with its hello, before it says which file this is.
alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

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
    <Bar
      left={
        <h1 className="pill is-words">
          <Icon name={CanvasIcon} />
          <span>{name}</span>
        </h1>
      }
    />
  );
}

/** Longer than Alto keeps a page it started out of sight and nobody opened (DROP_MS, then AppView's LINGER_MS). */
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

/**
 * The file's board, live for everyone on it. One that begins here (`begun`) starts as `first`, which goes
 * into the file before the first change to it.
 */
function LiveBoard(board: LiveBoardFile) {
  const { worker, file, moveIn, begun, guest, left = [] } = board;
  const [first] = useState<State | undefined>(() => {
    if (!begun) return;
    return file === WELCOME_FILE && !left.length ? welcome(true) : { items: [], settings: DEFAULTS };
  });
  /** The data of the pictures this page has: for the page after it too, where the file is lost (whole). */
  const images = useRef<Record<string, string>>(Object.fromEntries(left.flatMap(({ method, params }) => (method === "image" ? [params as [string, string]] : []))));
  const { state, getState, send: sent, connection, note, kept, onCloseNote, canEdit, sendMove, line, setContext } = useLiveBoard<State, Commands>(board, {
    transport: cloudTransport<State, Commands>,
    initialState: first,
    optimistic: fold,
    queue: QUEUE,
    whole: (current) => wholeOf(current, images.current),
    lost: wordsLost,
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
  const mended = useMemo(() => withPictures(sent, (id) => images.current[id]), [sent]);
  const send = useRef<Send>(mended);
  send.current = first ? sowing(mended, first, sown) : mended;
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
        guest={guest}
        peers={others}
        onPresence={here && there ? onPresence : undefined}
        onShare={() => (begun?.made() === false ? alto.share() : alto.share(worker.id))}
        note={moved.toast ?? note}
        kept={kept}
        onCloseNote={(id) => (onCloseNote(id), moved.close(id))}
      />
      <MoveQuestion question={moved.question} />
    </>
  );
}

/** The words that aren't on the board, by item, after a kept command (useKeepUnsent): all of one refused, else those of the items a change couldn't be made in, which its answer leaves out. */
const wordsLost = ({ method, params }: Statewire.CommandUpdate<Commands>, answer: unknown) =>
  Object.fromEntries((method === "change" || (method === "add" && !answer) ? (params[0] as Patch[]) : []).flatMap(({ id, text }) => (typeof text === "string" && !(answer as { ids: string[] } | undefined)?.ids.includes(id) ? [[id, text]] : [])));

/** The commands that make a board: its pictures, its items and its settings. An item that is there already is left as it is. */
function wholeOf({ items, settings }: State, images: Record<string, string>): Sent[] {
  const own = unset(settings, DEFAULTS);
  return [
    ...items.flatMap((item) => (item.kind === "image" && images[item.image] ? [{ method: "image", params: [item.image, images[item.image]] }] : [])),
    ...(items.length ? batches(items).map((batch) => ({ method: "add", params: [batch] })) : []),
    ...(Object.keys(own).length ? [{ method: "settings", params: [own] }] : []),
  ];
}
/**
 * `commands`, with an add the file refuses as it no longer has one of its pictures (it keeps MAX_IMAGES) made again: a
 * picture after the other, each with its data from this page (`dataOf`) where the file has let go of it, then the rest.
 * So whatever adds a picture, a paste, Undo or Redo, needs no way of its own for that.
 */
function withPictures(commands: Send, dataOf: (id: string) => string | undefined): Send {
  /** What each add still has to put on the board, by id: what is removed meanwhile (an Undo) isn't added again. */
  const adding = new Set<Set<string>>();
  /** A picture's add may be refused, so it is over only once the file has answered, also where it waits in a queue (alto-ui/begun). */
  const put = async (items: Item[]) => {
    const answer = await commands.add(items);
    if (answer instanceof Queued && items.some((item) => item.kind === "image")) await answer.answer;
  };
  const add = async (items: Item[], wanted: Set<string>): Promise<void> => {
    const left = items.filter((item) => wanted.has(item.id));
    if (!left.length) return;
    try {
      return await put(left);
    } catch (e) {
      if (refusedAs(e) !== "no-image") throw e;
    }
    const [one, ...more] = left;
    if (one?.kind === "image" && !more.length) {
      const data = dataOf(one.image);
      if (!data) throw new Error("This board no longer has that picture, so it can't come back. Add it again if you still have it.");
      await commands.image(one.image, data);
      return wanted.has(one.id) ? put(left) : undefined;
    }
    // One that can't come back keeps none of the others away, and is said at the end.
    const refused: unknown[] = [];
    for (const item of left) if (item.kind === "image") await add([item], wanted).catch((e: unknown) => refused.push(e));
    await add(left.filter((item) => item.kind !== "image"), wanted);
    if (refused.length) throw refused[0];
  };
  return {
    async add(items) {
      const wanted = new Set(items.map((item) => item.id));
      adding.add(wanted);
      try {
        return await add(items, wanted);
      } finally {
        adding.delete(wanted);
      }
    },
    remove(ids, saw) {
      for (const wanted of adding) for (const id of ids) wanted.delete(id);
      return commands.remove(ids, saw);
    },
    change: (changes, was) => commands.change(changes, was),
    settings: (patch) => commands.settings(patch),
    image: (id, data) => commands.image(id, data),
  };
}
/** `commands`, the first of which puts what the board started with into its file before it. */
const sowing = (commands: Send, first: State, sown: { current: boolean }): Send => {
  const after = <A extends unknown[], R>(send: (...args: A) => Promise<R>) => (...args: A) => {
    if (!sown.current) {
      sown.current = true;
      // One the file refuses is said by the change that comes after it.
      for (const { method, params } of wholeOf(first, {})) void (commands as unknown as Record<string, (...params: unknown[]) => Promise<unknown>>)[method]!(...params).catch(() => {});
    }
    return send(...args);
  };
  return { add: after(commands.add), change: after(commands.change), remove: after(commands.remove), settings: after(commands.settings), image: after(commands.image) };
};

const nothing = async () => undefined;
const noPicture = async () => null;
/** A template as the board it makes, for a card of it on Alto's start page: only to look at, and no file's. */
function TemplateBoard({ items }: { items: Item[] }) {
  const [state] = useState<State>(() => ({ items, settings: DEFAULTS }));
  return <Board state={state} send={{ add: nothing, change: nothing, remove: nothing, settings: nothing, image: nothing }} canEdit={false} connection={HERE} pictures={noPicture} keepPicture={nothing} onShare={nothing} />;
}

type Other = { link: LiveText } | { template: Item[] };
type Shown = BoardFile<Other> | Other;

function Page() {
  const [shown, setShown] = useState<Shown>();
  useEffect(() => void start().then(setShown), []);
  if (!shown) return <Opening />;
  if ("worker" in shown) return <LiveBoard {...shown} />;
  if ("link" in shown) return <LinkBoard live={shown.link} opening={<Opening />} />;
  if ("template" in shown) return <TemplateBoard items={shown.template} />;
  if ("local" in shown) return <LocalBoard key={shown.local} storage={shown.local} first={shown.id === WELCOME_FILE ? welcome : undefined} />;
  return (
    <>
      <div className="alone" role="alert">
        <p>{shown.problem}</p>
        {shown.retry && <button type="button" className="outline-btn" onClick={tryAgain(shown.retry, setShown)}>Try again</button>}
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
  return (await openBoard<Other>("Canvas", {
    storageKey: "canvas",
    again: start,
    hasKept(key, id) {
      const had = kept(key);
      if (!had) return false;
      if (id !== WELCOME_FILE || !isWelcome(had)) return true;
      dropKept(key);
      return false;
    },
  })) ?? { problem: "Open a board from Alto's Home." };
}

createRoot(document.getElementById("root")!).render(<Page />);
