// A board shared by a link: in the cloud with no owner, live over LiveText for everyone who has the link.
import type { LiveText } from "@alto-os/sdk";
import type { Connection } from "alto-ui/kit";
import { onPageAway } from "alto-ui/on-page-away";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Statewire } from "statewire";
import type { State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { Board, HERE, type Send } from "./board";
import { EMPTY, LINK_CHARS, LINK_IMAGE_CHARS, merge, parse, stampNow, textOf, type Linked } from "./link";
import { fold } from "./queue";
import { LinkDialog } from "./share";

/** Too much for a link: what it holds, and the way on. */
const TOO_BIG = "A board shared by a link holds about 500 KB. Take some pictures or drawing off it.";

/**
 * A board shared by a link: its text is in the cloud with no owner, and everyone who has the link, signed in
 * or not, is on it now. Every change here is written to it a moment later, whole; what others write is merged with
 * what is here, item by item, its stamps held to when the cloud stored it, and written back when this page had more.
 */
export function LinkBoard({ live, opening }: { live: LiveText; opening: ReactNode }) {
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
    // The text as it is now, which may be newer than the first, with when the cloud stored it.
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
      // When each item this touched was changed, and what it removed, for the merge.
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
      draw: async (items) => command("add", items),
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
  if (!state) return opening;
  return (
    <>
      <Board state={state} send={send} canEdit connection={connection} pictures={pictures} keepPicture={send.image} pictureMax={LINK_IMAGE_CHARS} here={here} onShare={async () => setSharing(true)} />
      <LinkDialog open={sharing} onOpenChange={setSharing} url={live.url} />
    </>
  );
}
