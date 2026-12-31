// A board kept in this browser's storage (signed out or on a device file), and the MoveIn adapter that moves a kept
// board into the person's cloud file once they sign in.
import { alto } from "@alto-os/sdk";
import { markOf } from "alto-ui/as-seen";
import { movingOut, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { sameItems, useKept, useUnkeptNote } from "alto-ui/shared-kept";
import { useCallback, useRef, useState } from "react";
import type { Statewire } from "statewire";
import { DEFAULTS, itemOf, settingsOf, type Item, type Settings, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { Board, HERE, type Send } from "./board";
import { LINK_IMAGE_CHARS } from "./link";
import { batches, remapCopiedItems } from "./ops";
import { fold } from "./queue";

/** A browser-kept board's pictures sit beside it under its storage key, each under its name. */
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
export const kept = (key: string) => boardIn(localStorage.getItem(key) ?? "");

/** What is `mine` of the settings where the board still has a new one's: what someone chose there stays. */
export const unset = (mine: Settings, there: Settings) =>
  Object.fromEntries(Object.entries(mine).filter(([name, value]) => value !== there[name as keyof Settings] && there[name as keyof Settings] === DEFAULTS[name as keyof Settings])) as Partial<Settings>;

/** Sends one of a move's commands (useMoveSend). */
type MoveSend = <K extends keyof Commands>(method: K, ...params: Parameters<Commands[K]>) => Promise<unknown>;

/**
 * How the board this browser kept under `key` moves into the file `to` (alto-ui/move-in): each item under its own id and
 * where it was, its picture before it, and the settings the file has none of its own for.
 */
export function moveOf(key: string, to: string, board: () => State, send: MoveSend): MoveIn {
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
      const byId = new Map(items(all).map((i) => [i.id, i]));
      const [copy] = remapCopiedItems([what as Item], byId, {
        idOf: (itemId) => (itemId === of ? id : copied(itemId)),
        groupOf: (group) => markOf(["group", group]),
        dx: 24,
        dy: 24,
      });
      return [{ of, part: { id, what: copy! } }];
    },
    async addOwn(settings) {
      const patch = unset(settings as Settings, board().settings);
      if (Object.keys(patch).length) await send("settings", patch);
    },
    drop: () => dropKept(key),
  };
}

/** Takes the board kept under `key` out of this browser, with its pictures. */
export function dropKept(key: string) {
  for (const name of Object.keys(localStorage)) if (name === key || name.startsWith(`${key}/image/`)) localStorage.removeItem(name);
}

export const MOVE_WORDS: MoveWords = {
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

/**
 * A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that
 * has it open shares it (alto-ui/shared-kept).
 */
export function LocalBoard({ storage, first }: { storage: string; first?: () => State }) {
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
      draw: async (items) => command("add", items),
      add: async (items) => {
        // One an undo brings back, whose data was swept: kept again before its item is.
        const shown = items.flatMap((item) => (item.kind === "image" ? [item.image] : []));
        for (const id of shown) if (localStorage.getItem(pictureKey(storage, id)) === null && memory.current.has(id)) put(id, memory.current.get(id)!, shown);
        command("add", items);
      },
      change: async (changes, was) => command("change", changes, was),
      remove: async (ids, saw) => command("remove", ids, saw),
      settings: async (patch) => command("settings", patch),
      // One this browser has no room for isn't put on the board (addPictures).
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
