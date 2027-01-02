// Canvas's Statewire host: the board's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (canvasHost). The items, the settings and the pictures'
// data live in the file's SQLite (Store); the state is what the page shows, read from there when the host is built and
// kept in step by each command. What an item and a setting may be is the shared board's.
//
//   State   { items: [...], settings: {...} }   items lowest first
//   Tools   canvasMcpTools: each says itself what it does and takes
//   Events  added   a new item, from the page or an agent
//
// A picture's data is not in the state: the page sends it once (the image command) and reads it back by its name
// (Canvas.image), so a board with many pictures still opens at once. The page makes a new item's id, so
// adding it again (a retry after a lost answer, an undo done twice) adds nothing. Its events live in the file's SQLite
// too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or upgrades. A command
// names its caller (`by`), so the MCP session that made an item doesn't hear it back. Hooks come from "react", which
// this package's build and `pnpm app:stub` read as tap's react-shim, so a hook inside
// the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { useMcpEvent, useMcpServer } from "statewire/mcp";

import type { Pt } from "../../shared/geometry";
import { addItems, changeItems, changeSettings, type Observations, type Seen, FAR, itemOf, MAX_BOARD_POINTS, MAX_IMAGE_CHARS, MAX_IMAGES, MAX_ITEMS, MAX_PRESENT, pointsOf, removeItems, settingsOf, shownIn, type Color, type Item, type LiveBox, type AgentNames, type Patch, type Peer, type Presence, type Settings, type State } from "../../shared/board";
import { brief, canvasMcpTools, ITEM, MCP_INSTRUCTIONS, tipOf } from "./mcp";
import type { Store } from "./store";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type Commands = {
  add(items: Item[]): { ids: string[] };
  /** `below`: the items with the first words of whoever wrote them, and somebody else's above them by now (alto-ui/shared-draft). */
  change(changes: Patch[], was?: Record<string, string>, seen?: Observations, detaching?: boolean): { ids: string[]; below?: string[]; kept?: string[] };
  remove(ids: string[], saw?: Record<string, string>, marks?: Record<string, string>): { ids: string[]; kept?: string[] };
  settings(patch: Partial<Settings>, seen?: Seen): Settings & { kept?: string[] };
  /** Keeps a picture's data, a data: URL, under the name the page gave it. */
  image(id: string, data: string): { id: string };
};

const PEER_COLORS: readonly Color[] = ["blue", "purple", "teal", "orange", "pink", "green"];
/** The color the fewest on the board have. */
const leastUsed = (peers: readonly Peer[]): Color => PEER_COLORS.map((color) => ({ color, n: peers.filter((p) => p.color === color).length })).reduce((a, b) => (b.n < a.n ? b : a)).color;
/** How often the others hear of cursors, selections and drags, all at once: about 30 times a second. */
const PRESENCE_MS = 33;

/** How long an agent stays on the board after its last change there: longer than most take to think of the next. */
const AGENT_MS = 8_000;
/** The agents that worked on the board since this LiveWorker started, each with the person it acts as and what it calls itself. */
export type Agents = Map<string, { user: string; says?: AgentNames[string]; peer: Peer; gone?: ReturnType<typeof setTimeout> }>;

/** `v` to a hundredth, or undefined when it is no number within `max` of 0. */
const near = (v: unknown, max = FAR): number | undefined => (typeof v === "number" && Math.abs(v) <= max ? Math.round(v * 100) / 100 : undefined);

/** What a page's context says of the person on it, checked; `writes`: they may move items, so their drag shows. */
function presenceOf(said: Readonly<Record<string, unknown>>, writes: boolean): Presence {
  const cursor = said.cursor as { x?: unknown; y?: unknown } | undefined;
  const x = near(cursor?.x);
  const y = near(cursor?.y);
  const live: Record<string, LiveBox> = {};
  if (writes) {
    for (const [id, raw] of Object.entries((said.live ?? {}) as object).slice(0, MAX_PRESENT)) {
      const box = raw as Record<string, unknown> | null;
      const end = (v: unknown) => (v === null || (typeof v === "string" && ID.test(v)) ? v : undefined);
      const at = { x: near(box?.x), y: near(box?.y), w: near(box?.w), h: near(box?.h), rot: near(box?.rot, 360), size: near(box?.size, 400), from: end(box?.from), to: end(box?.to) };
      if (ID.test(id) && at.x !== undefined && at.y !== undefined) live[id] = Object.fromEntries(Object.entries(at).filter(([, v]) => v !== undefined)) as LiveBox;
    }
  }
  const drawing = writes && said.drawing ? itemOf(said.drawing) : "";
  return {
    tab: typeof said.tab === "string" && ID.test(said.tab) ? said.tab : "",
    ...(x !== undefined && y !== undefined ? { cursor: { x, y } } : {}),
    selection: Array.isArray(said.selection) ? said.selection.slice(0, MAX_PRESENT).filter((id): id is string => typeof id === "string" && ID.test(id)) : [],
    ...(Object.keys(live).length ? { live } : {}),
    ...(typeof drawing !== "string" && drawing.kind !== "pen" ? { drawing } : {}),
  };
}

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const PICTURE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

/** The file as the host reads and writes it. Canvas gives it. */
interface CanvasFile {
  board: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  agents: Agents;
  atomic: Atomic;
}

/** The pictures shown whose data isn't here: none is no field. */
const missingFrom = ({ items }: Pick<State, "items">, board: Store): Pick<State, "missing"> => {
  const kept = new Set(board.imageIds());
  const missing = [...shownIn(items)].filter((name) => !kept.has(name));
  return missing.length ? { missing } : {};
};

const CanvasHost = resource((file: CanvasFile) => {
  const [state, ctl] = useStatewireState<State>(() => {
    const items = file.board.items();
    return { items, settings: file.board.settings(), peers: [], ...missingFrom({ items }, file.board) };
  });
  const [here] = useState(() => ({ peers: new Map<StatewireHost.Attach, Peer>(), timer: undefined as ReturnType<typeof setTimeout> | undefined, told: 0 }));
  const added = useMcpEvent({ description: "A new item, added on the page or by an agent. A stroke comes with the count of its points.", payload: ITEM });
  const { emit } = added;
  useEffect(() => file.events.attach({ added: emit }), [file, emit]);

  /** Whose colors are taken: everyone's here, and those of the agents that may come back. */
  const everyone = () => [...here.peers.values(), ...[...file.agents.values()].map((a) => a.peer)];

  // Who is on the board now, from what each page says of itself (Presence). It is Statewire's context, not a command: a
  // command is recorded in the file's SQLite so that it never runs twice, and this comes many times a second, only the
  // newest counts, and none of it is kept. A page says it again whenever it attaches.
  const tell = () => {
    // At once, unless it was just told: a page says it as often itself, and waiting again for each would lose every other one.
    here.timer ??= setTimeout(() => {
      here.timer = undefined;
      here.told = Date.now();
      const shown = (state.peers ??= []);
      const now = new Map([...here.peers.values(), ...[...file.agents.values()].flatMap((a) => (a.gone ? [a.peer] : []))].map((p) => [p.id, p]));
      for (let i = shown.length - 1; i >= 0; i--) if (!now.has(shown[i]!.id)) shown.splice(i, 1);
      for (const peer of now.values()) {
        const seen = shown.find((p) => p.id === peer.id);
        if (!seen) shown.push(peer);
        else {
          if (seen.selection.join() !== peer.selection.join()) seen.selection = peer.selection;
          for (const part of ["cursor", "live", "drawing"] as const) {
            if (peer[part] === undefined) delete seen[part];
            else if (JSON.stringify(seen[part]) !== JSON.stringify(peer[part])) Object.assign(seen, { [part]: peer[part] });
          }
        }
      }
    }, Math.max(0, here.told + PRESENCE_MS - Date.now()));
  };
  const contextChanged = (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach, id?: string) => {
    const { auth, claims } = attach.caller;
    const was = here.peers.get(attach);
    here.peers.set(attach, { ...presenceOf(said, canWrite((claims as AltoClaims).roles)), id: was?.id ?? id ?? crypto.randomUUID(), user: auth!, name: "Guest", color: was?.color ?? leastUsed(everyone()) });
    tell();
  };
  const detached = (attach: StatewireHost.Attach) => {
    if (here.peers.delete(attach)) tell();
  };

  /**
   * An agent changed the board: it is there for the others to see, its cursor at `at` and `ids` picked, until AGENT_MS
   * after its last change. One agent is one program of one person's (in one session): a program's calls say no more.
   */
  const worked = ({ auth, claims }: StatewireHost.Caller, ids: string[], at?: Pt) => {
    const cursor = at ?? tipOf(ids, state.items);
    if (!cursor) return;
    const { client, session } = claims as AltoClaims;
    const key = JSON.stringify([auth, client?.name, client?.unverified, session?.id]);
    const was = file.agents.get(key);
    clearTimeout(was?.gone);
    const agent = {
      user: auth!,
      says: client,
      peer: { id: was?.peer.id ?? crypto.randomUUID(), user: "", name: "Agent", color: was?.peer.color ?? leastUsed(everyone()), agent: true as const, tab: "", selection: ids.slice(-MAX_PRESENT), cursor },
      gone: setTimeout(() => {
        agent.gone = undefined;
        tell();
      }, AGENT_MS) as ReturnType<typeof setTimeout> | undefined,
    };
    file.agents.set(key, agent);
    tell();
  };

  /** Which pictures the pages are asked for: each time what is shown or kept changes. */
  const ask = () => {
    const { missing } = missingFrom(state, file.board);
    if (missing?.join() === state.missing?.join()) return;
    if (missing) state.missing = missing;
    else delete state.missing;
  };

  /** A command's list, or its refusal. */
  const listOf = <T,>(list: unknown, what: string): T[] => {
    if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new StatewireReject(`Send ${what} as a list of at most ${MAX_ITEMS}.`, { code: "no-list" });
    return list as T[];
  };
  const writing = (who: Parameters<typeof canWrite>[0], what: string) => {
    if (!canWrite(who)) throw new StatewireReject(`Only the board's owner and editors ${what}.`, { code: "forbidden" });
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    add(items: Item[]) {
      writing(this, "add to it");
      const there = new Set(state.items.map((i) => i.id));
      let top = Math.floor(state.items.at(-1)?.z ?? 0);
      let points = state.items.reduce((n, i) => n + pointsOf(i), 0);
      const fresh: Item[] = [];
      for (const raw of listOf<Item>(items, "the items")) {
        const item = itemOf(raw);
        if (typeof item === "string") throw new StatewireReject(item, { code: "bad-item" });
        // One already there answers as added: a retry, or an undo done again, adds nothing.
        if (there.has(item.id)) continue;
        item.z ??= ++top;
        points += pointsOf(item);
        fresh.push(item);
      }
      if (state.items.length + fresh.length > MAX_ITEMS) throw new StatewireReject(`A board keeps at most ${MAX_ITEMS} items. Remove some first.`, { code: "full" });
      if (fresh.some((i) => i.kind === "image") && shownIn([...state.items, ...fresh]).size > MAX_IMAGES) throw new StatewireReject(`A board keeps at most ${MAX_IMAGES} pictures. Remove some first.`, { code: "full" });
      if (fresh.length && points > MAX_BOARD_POINTS) throw new StatewireReject("This board has all the pen strokes it can keep. Erase some first.", { code: "full" });
      for (const item of addItems(state, fresh)) {
        file.board.put(item);
        file.events.emit("added", brief(item), this.caller);
      }
      ask();
      return { ids: fresh.map((i) => i.id) };
    },
    change(changes: Patch[], was?: Record<string, string>, seen?: Observations, detaching?: boolean) {
      writing(this, "change it");
      const made = changeItems(state, listOf<Patch>(changes, "the changes"), was, false, seen, detaching);
      if (typeof made === "string") throw new StatewireReject(made, { code: "bad-item" });
      const { items, below, kept } = made;
      for (const item of items) file.board.put(item);
      ask();
      return { ids: items.map((i) => i.id), ...(below.length && { below }), ...(kept.length && { kept }) };
    },
    remove(ids: string[], saw?: Record<string, string>, marks?: Record<string, string>) {
      writing(this, "remove from it");
      // One already gone answers as removed: a retry after a lost answer isn't an error.
      for (const id of removeItems(state, listOf<string>(ids, "the ids"), saw, marks)) file.board.remove(id);
      ask();
      const kept = ids.filter((id) => state.items.some((i) => i.id === id));
      return { ids, ...(kept.length && { kept }) };
    },
    settings(patch: Partial<Settings>, seen?: Seen) {
      const next = settingsOf(patch);
      if (typeof next === "string") throw new StatewireReject(next, { code: "bad-setting" });
      if (!Object.keys(next).length) return { ...state.settings };
      writing(this, "change its settings");
      const kept = changeSettings(state.settings, next, seen);
      file.board.setSettings(state.settings);
      return { ...state.settings, ...(kept.length && { kept }) };
    },
    image(id: string, data: string) {
      writing(this, "put pictures on it");
      if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject("A picture's name is 1 to 40 letters, digits, dashes or underscores.", { code: "bad-id" });
      if (typeof data !== "string" || data.length > MAX_IMAGE_CHARS || !PICTURE.test(data)) throw new StatewireReject("A picture is a PNG, JPEG, WebP or GIF of about 600 KB at most.", { code: "bad-image" });
      const kept = file.board.imageIds();
      if (kept.includes(id)) return { id };
      if (kept.length >= MAX_IMAGES) {
        // The oldest that no item shows makes room, one just sent whose item isn't added yet too: they are kept so that an undo can bring their item back.
        const shown = shownIn(state.items);
        const unused = kept.filter((k) => !shown.has(k)).slice(0, kept.length - MAX_IMAGES + 1);
        if (!unused.length) throw new StatewireReject(`A board keeps at most ${MAX_IMAGES} pictures. Remove some first.`, { code: "full" });
        for (const k of unused) file.board.removeImage(k);
      }
      file.board.putImage(id, data);
      ask();
      return { id };
    },
    /**
     * Presence as a page of build 18 says it: a part at a time, null for what is gone. A page left open keeps its build
     * while the cloud moves its file to this one, so its people go on seeing each other and everyone else. It knows
     * itself by the id it sends: its peer has that id, unless another connection's has it already.
     */
    presence({ id, ...said }: { id: string; cursor?: unknown; selection?: unknown; live?: unknown }) {
      const free = typeof id === "string" && ID.test(id) && ![...here.peers.values()].some((p) => p.id === id);
      contextChanged("", { ...here.peers.get(this.attach), ...said }, this.attach, free ? id : undefined);
      return { ok: true as const };
    },
  }));

  const mcp = useMcpServer({
    name: "canvas",
    instructions: MCP_INSTRUCTIONS,
    tools: canvasMcpTools({ state, worked, commands, pictures: () => file.board.imageIds(), sent: (caller, does, list, what) => (writing((caller.claims as AltoClaims).roles, does), listOf(list, what)) }),
    events: { added },
    eventStore: file.events.store,
  });
  return { state, commands, mcp, contextChanged, detached };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const canvasHost = (file: CanvasFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => CanvasHost(file), env, sql);
