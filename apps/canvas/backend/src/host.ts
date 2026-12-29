// Canvas's Statewire host: the board's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (canvasHost). The items, the settings and the pictures'
// data live in the file's SQLite (Store); the state is what the page shows, read from there when the host is built and
// kept in step by each command. What an item and a setting may be is board.ts's.
//
//   State   { items: [...], settings: {...} }   items lowest first (board.ts)
//   Tools   below: each says itself what it does and takes
//   Events  added   a new item, from the page or an agent
//
// A picture's data is not in the state: the page sends it once (the image command) and reads it back by its name
// (Canvas.image, index.ts), so a board with many pictures still opens at once. The page makes a new item's id, so
// adding it again (a retry after a lost answer, an undo done twice) adds nothing. Its events live in the file's SQLite
// too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or upgrades. A command
// names its caller (`by`), so the MCP session that made an item doesn't hear it back. Hooks come from "react", which
// this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim, so a hook inside
// the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { markOf, mayGo, notDone } from "alto-ui/as-seen";

import { endsOf, middle, turn, type Pt } from "../../shared/geometry";
import { addItems, changeItems, COLORS, DEFAULTS, FAR, fieldsOf, FILLS, itemOf, KINDS, MAX_BOARD_POINTS, MAX_IMAGE_CHARS, MAX_IMAGES, MAX_ITEMS, MAX_PRESENT, pointsOf, removeItems, settingsOf, SHAPES, type Color, type Item, type LiveBox, type AgentNames, type Patch, type Peer, type Presence, type Settings, type State } from "../../shared/board";

export type { State };
export type Commands = {
  add(items: Item[]): { ids: string[] };
  /** `below`: the items with the first words of whoever wrote them, and somebody else's above them by now (alto-ui/shared-draft). */
  change(changes: Patch[], was?: Record<string, string>): { ids: string[]; below?: string[] };
  remove(ids: string[], saw?: Record<string, string>): { ids: string[]; kept?: string[] };
  settings(patch: Partial<Settings>): Settings;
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

/**
 * Where an agent's cursor is once it changed `ids`: on the corner of the last of them, as if dragged open by hand, so its
 * name covers no words. A line alone has it at its middle, since its ends are at what it joins. Undefined when none is there.
 */
function tipOf(ids: readonly string[], items: readonly Item[]): Pt | undefined {
  const of = items.filter((i) => ids.includes(i.id));
  const item = of.filter((i) => i.kind !== "line").at(-1) ?? of.at(-1);
  if (!item) return undefined;
  const ends = item.kind === "line" ? endsOf(item, new Map(items.map((i) => [i.id, i]))) : undefined;
  const at = ends ? { x: (ends.a.x + ends.b.x) / 2, y: (ends.a.y + ends.b.y) / 2 } : turn({ x: item.x + item.w, y: item.y + item.h }, middle(item), item.rot);
  return { x: Math.round(at.x), y: Math.round(at.y) };
}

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

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The board in its SQLite: an item a row, the settings as one, and each picture's data. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, z REAL NOT NULL, item TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS board (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  }

  /** Lowest first. A row that isn't an item this code knows is left out, and stays in the file. */
  items(): Item[] {
    return this.#sql(`SELECT item FROM items ORDER BY z, rowid`).flatMap((r) => {
      const item = itemOf(JSON.parse(String(r.item)));
      return typeof item === "string" ? [] : [item];
    });
  }

  put(item: Item): void {
    this.#sql(`INSERT OR REPLACE INTO items (id, z, item) VALUES (?, ?, ?)`, item.id, item.z, JSON.stringify(item));
  }

  remove(id: string): void {
    this.#sql(`DELETE FROM items WHERE id = ?`, id);
  }

  settings(): Settings {
    const [row] = this.#sql(`SELECT value FROM board WHERE key = 'settings'`);
    const kept = row ? settingsOf(JSON.parse(String(row.value))) : {};
    return { ...DEFAULTS, ...(typeof kept === "string" ? {} : kept) };
  }

  setSettings(settings: Settings): void {
    this.#sql(`INSERT OR REPLACE INTO board (key, value) VALUES ('settings', ?)`, JSON.stringify(settings));
  }

  image(id: string): string | undefined {
    const [row] = this.#sql(`SELECT data FROM images WHERE id = ?`, id);
    return row ? String(row.data) : undefined;
  }

  putImage(id: string, data: string): void {
    this.#sql(`INSERT OR IGNORE INTO images (id, data) VALUES (?, ?)`, id, data);
  }

  imageIds(): string[] {
    return this.#sql(`SELECT id FROM images`).map((r) => String(r.id));
  }

  removeImage(id: string): void {
    this.#sql(`DELETE FROM images WHERE id = ?`, id);
  }
}

/** The file as the host reads and writes it. Canvas (index.ts) gives it. */
interface CanvasFile {
  board: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  agents: Agents;
}

/** An item as an agent is told of it: a stroke with the count of its points, which `get` gives. */
const brief = (item: Item) => (item.kind === "pen" ? { ...item, points: item.points.length / 2 } : item);
/** An item as an agent reads it: one with words has a rev, which it names to write over them or to take it off. */
const withRev = <T extends object>(item: T): T => ("text" in item && typeof item.text === "string" ? { ...item, rev: markOf(item.text) } : item);

const ITEM = {
  type: "object",
  description: "An item of the board, as board items are described in this server's instructions.",
  properties: { id: { type: "string" }, kind: { type: "string", enum: KINDS } },
  required: ["kind"],
} as const;

const HELP = `Every item has id, kind, x and y (its top left corner in board pixels, y growing down), w and h (its size), rot (degrees clockwise about its middle), z (its place in the pile, higher is nearer), and maybe group (items sharing one move together) and lock (true keeps it as it is). By kind:
- shape: shape (${SHAPES.join(", ")}), fill (${FILLS.join(", ")}), stroke (none, ${COLORS.join(", ")}), sw (line width), dash (solid, dash, dot), and words.
- note: a sticky note. fill, and words.
- text: words on the board itself, as wide as w.
- line: from (x, y) to (x + w, y + h). from and to: ids of the items its ends are joined to, which it then follows, so x, y, w and h needn't be sent. route (straight, elbow, curve), start and end (none, arrow, dot), color, sw, dash.
- pen: a stroke. points ([x0, y0, x1, y1, ...], each 0 to 1 across its box), color, sw, hl (true for a highlighter).
- image: a picture a person put there; its data is kept beside the board, and agents can't add a new one.
Words are text, size (pixels), font (sans, serif, mono), bold, italic, align (left, center, right) and color (auto, ${COLORS.join(", ")}).`;

const CanvasHost = resource((file: CanvasFile) => {
  const [state] = useStatewireState<State>(() => ({ items: file.board.items(), settings: file.board.settings(), peers: [] }));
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

  /** A command's list, or its refusal. */
  const listOf = <T,>(list: unknown, what: string): T[] => {
    if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new StatewireReject(`Send ${what} as a list of at most ${MAX_ITEMS}.`, { code: "no-list" });
    return list as T[];
  };
  const writing = (who: Parameters<typeof canWrite>[0], what: string) => {
    if (!canWrite(who)) throw new StatewireReject(`Only the board's owner and editors ${what}.`, { code: "forbidden" });
  };

  const commands = useStatewireCommands({
    add(items: Item[]) {
      writing(this, "add to it");
      const there = new Set(state.items.map((i) => i.id));
      const pictures = new Set(file.board.imageIds());
      let top = Math.floor(state.items.at(-1)?.z ?? 0);
      let points = state.items.reduce((n, i) => n + pointsOf(i), 0);
      const fresh: Item[] = [];
      for (const raw of listOf<Item>(items, "the items")) {
        const item = itemOf(raw);
        if (typeof item === "string") throw new StatewireReject(item, { code: "bad-item" });
        // One already there answers as added: a retry, or an undo done again, adds nothing.
        if (there.has(item.id)) continue;
        if (item.kind === "image" && !pictures.has(item.image)) throw new StatewireReject("That picture isn't on the board. An image item can only show a picture a person has already put there.", { code: "no-image" });
        item.z ??= ++top;
        points += pointsOf(item);
        fresh.push(item);
      }
      if (state.items.length + fresh.length > MAX_ITEMS) throw new StatewireReject(`A board keeps at most ${MAX_ITEMS} items. Remove some first.`, { code: "full" });
      if (fresh.length && points > MAX_BOARD_POINTS) throw new StatewireReject("This board has all the pen strokes it can keep. Erase some first.", { code: "full" });
      for (const item of addItems(state, fresh)) {
        file.board.put(item);
        file.events.emit("added", brief(item), this.caller);
      }
      return { ids: fresh.map((i) => i.id) };
    },
    change(changes: Patch[], was?: Record<string, string>) {
      writing(this, "change it");
      const made = changeItems(state, listOf<Patch>(changes, "the changes"), was);
      if (typeof made === "string") throw new StatewireReject(made, { code: "bad-item" });
      const { items, below } = made;
      for (const item of items) file.board.put(item);
      return { ids: items.map((i) => i.id), ...(below.length && { below }) };
    },
    remove(ids: string[], saw?: Record<string, string>) {
      writing(this, "remove from it");
      // One already gone answers as removed: a retry after a lost answer isn't an error.
      for (const id of removeItems(state, listOf<string>(ids, "the ids"), saw)) file.board.remove(id);
      const kept = ids.filter((id) => state.items.some((i) => i.id === id));
      return { ids, ...(kept.length && { kept }) };
    },
    settings(patch: Partial<Settings>) {
      const next = settingsOf(patch);
      if (typeof next === "string") throw new StatewireReject(next, { code: "bad-setting" });
      if (!Object.keys(next).length) return { ...state.settings };
      writing(this, "change its settings");
      Object.assign(state.settings, next);
      file.board.setSettings(state.settings);
      return { ...state.settings };
    },
    image(id: string, data: string) {
      writing(this, "put pictures on it");
      if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject("A picture's name is 1 to 40 letters, digits, dashes or underscores.", { code: "bad-id" });
      if (typeof data !== "string" || data.length > MAX_IMAGE_CHARS || !PICTURE.test(data)) throw new StatewireReject("A picture is a PNG, JPEG, WebP or GIF of about 600 KB at most.", { code: "bad-image" });
      const kept = file.board.imageIds();
      if (kept.includes(id)) return { id };
      if (kept.length >= MAX_IMAGES) {
        // Those no item shows any more make room first: they were kept so that an undo could bring their item back.
        const shown = new Set(state.items.flatMap((i) => (i.kind === "image" ? [i.image] : [])));
        const unused = kept.filter((k) => !shown.has(k));
        if (!unused.length) throw new StatewireReject(`A board keeps at most ${MAX_IMAGES} pictures. Remove some first.`, { code: "full" });
        for (const k of unused) file.board.removeImage(k);
      }
      file.board.putImage(id, data);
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
  });

  /**
   * An agent's change of items' words, or their removal: only over the words it read, each by its rev; one that isn't as it
   * read it stops the whole call. `text`: what it writes; words that are there already are its own call, sent again.
   */
  const asRead = (named: { id: string; rev?: unknown; text?: unknown }[]) => {
    const stale = named.flatMap(({ id, rev, text: to }) => {
      const item = state.items.find((i) => i.id === id);
      return item && "text" in item && item.text && !mayGo({ text: item.text, rev: markOf(item.text) }, rev, typeof to === "string" ? to : undefined) ? [{ id, rev, text: item.text }] : [];
    });
    if (stale.length) throw new StatewireReject(notDone(...stale.map(({ id, rev, text }) => ({ what: `Item ${id}`, named: rev, now: markOf(text), text }))), { code: "stale" });
  };
  const mcp = useMcpServer({
    name: "canvas",
    instructions: `A board without edges, holding shapes, sticky notes, text, lines and arrows between things, pen strokes and pictures. list reads it, get reads items in full, add puts items on it, change changes fields of items by id, remove takes items off, settings reads or changes the board's settings. wait_for_events waits for added, a new item from the page or another agent.\n\n${HELP}`,
    tools: {
      list: tool({
        description: "The board: its items, lowest in the pile first, and its settings. An item with words has a rev, which change and remove ask for. A pen stroke comes with the count of its points instead of the points; get answers them.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ items: state.items.map((i) => withRev(brief(i))), settings: state.settings }),
      }),
      get: tool({
        description: "Items in full, by their ids, pen strokes with their points.",
        parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
        annotations: { readOnlyHint: true },
        execute: ({ ids }) => ({ items: state.items.filter((i) => (ids as string[]).includes(i.id)).map(withRev) }),
      }),
      add: tool({
        description: "Puts items on the board. Each needs its kind; the rest is filled in when left out: an id, a place at the board's middle, a usual size and look, and the top of the pile. To join two items, add a line with from and to as their ids. Answers the ids, in order, and as revs, by id, the rev of each with words, which change and remove ask for.",
        parameters: { type: "object", properties: { items: { type: "array", items: ITEM } }, required: ["items"] },
        execute: async ({ items }, { caller }) => {
          const named = (Array.isArray(items) ? items : []).map((item) => ({ ...(item as object), id: (item as { id?: string } | null)?.id ?? crypto.randomUUID() }));
          const done = commands.as(caller).add(named as Item[]);
          // Of the words it sent alone: under an id that was there already, others may stand, which it hasn't read.
          const revs = Object.fromEntries((named as { id: string; text?: unknown }[]).flatMap(({ id, text }) => (typeof text === "string" && text && state.items.some((i) => i.id === id && "text" in i && i.text === text) ? [[id, markOf(text)]] : [])));
          await done;
          const ids = named.map((i) => i.id);
          worked(caller, ids);
          return { ids, revs };
        },
      }),
      change: tool({
        description: "Changes items: { changes: [{ id, x, y }, { id, rev, text }] }, each change an item's id and the fields to change, as list shows them. One with text needs rev, the one list, get, add or change answered for the item: where somebody has changed its words since, the whole call is refused, with what they say now. null takes group, lock, from or to away. A change for an item that is gone does nothing. Answers the ids changed, and the new revs of those rewritten, by id.",
        parameters: { type: "object", properties: { changes: { type: "array", items: { type: "object", description: "The item's id, and the fields to change: any that list shows of it.", properties: { id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, text: { type: "string", description: "Its new words. Send rev with them." }, rev: { type: "string", description: "The item's, as you read it." } }, required: ["id"] } } }, required: ["changes"] },
        annotations: { idempotentHint: true },
        execute: async ({ changes }, { caller }) => {
          const all = (Array.isArray(changes) ? changes : []) as (Patch & { rev?: unknown })[];
          // Unknown ones would be left out without a word, and the agent believe them done.
          for (const c of all) {
            const kind = c && state.items.find((i) => i.id === c.id)?.kind;
            const strange = kind && Object.keys(c).find((key) => key !== "rev" && key !== "kind" && !fieldsOf(kind).includes(key));
            if (strange) throw new StatewireReject(`A ${kind} has no ${strange}. Nothing was changed. Its fields are ${fieldsOf(kind).join(", ")}.`, { code: "invalid" });
          }
          const rewritten = all.filter((c) => c && "text" in c);
          asRead(rewritten);
          const done = commands.as(caller).change(Array.isArray(changes) ? all.map((c) => (c && typeof c === "object" ? (({ rev: _, ...patch }) => patch as Patch)(c) : c)) : (changes as Patch[]));
          // Before anything is waited for: another call may change them.
          const revs = Object.fromEntries(rewritten.flatMap(({ id, text }) => state.items.flatMap((i) => (i.id === id && "text" in i && typeof i.text === "string" && i.text === text ? [[id, markOf(i.text)]] : []))));
          const made = await done;
          worked(caller, made.ids);
          return { ...made, ...(rewritten.length && { revs }) };
        },
      }),
      remove: tool({
        description: "Takes items off the board, by their ids. They are gone for everyone on it. revs: for each item with words, by its id, the rev list, get, add or change answered for it. Where somebody has changed the words of one since, the whole call is refused, with what it says now.",
        parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, revs: { type: "object" } }, required: ["ids"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: async ({ ids, revs }, { caller }) => {
          asRead((Array.isArray(ids) ? ids : []).map((id) => ({ id: id as string, rev: (revs as Record<string, unknown> | undefined)?.[id as string] })));
          const at = Array.isArray(ids) ? tipOf(ids, state.items) : undefined;
          const removed = await commands.as(caller).remove(ids as string[]);
          worked(caller, [], at);
          return removed;
        },
      }),
      settings: tool({
        description: "The board's settings, after changing those sent: bg (plain, dots, grid, lines), grid (its step), snap, guides, and what new items start as (penColor, penSize, markerColor, markerSize, fill, stroke, strokeSize, noteFill, textSize, font, lineColor, lineRoute, lineEnd). With none sent it only reads them.",
        parameters: { type: "object", properties: {} },
        annotations: { idempotentHint: true },
        execute: (patch, { caller }) => commands.as(caller).settings(patch as Partial<Settings>),
      }),
    },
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
