import { alto, CloudError, LiveWorker } from "@alto-os/sdk";
import { useEffect, useRef, useState } from "react";
import { markOf } from "./as-seen";
import { carriedOut, errorText, refusedAs } from "../text/error-text";
import { shownInside } from "../files/here";
import type { Toast } from "../kit/toasts";

// What a person made in this browser (signed out, or on a file still on this device), on its way into a file of theirs.
// It leaves this browser once the file has said yes to all of it. A move cut short goes on the next time the same file
// opens here, and only there: what went is remembered beside it, in this browser, until the move is done.
//
// Whether it goes by itself, or the person is asked. By itself only into a file that is still empty, where the app sees
// no other people, no link and no web access, and could look (audienceOf). In every other case the person is asked once,
// and until they say yes it stays here, with a note that leads back to the question. What anybody was asked about never
// goes by itself again, into no file and no account: another person may be signed in in this browser by then. A move cut short goes on without
// asking while nobody more can open the file than when it began. The gap, accepted: an app hears neither of the agents
// let into a file nor of an invite nobody answered yet. On a file in use the question covers them; on an empty one they
// go unseen, and its owner let them in.

/** One thing that moves: its id, the same in the file, and what is compared to tell that it was changed here since it went. */
export type Part = { id: string; what: unknown };

/** What a note says: that something stays here. */
type Stays = Pick<Toast, "text" | "detail" | "action">;
type Kept = { parts: Part[]; own?: unknown };

/** One thing this browser keeps, and how it gets into the file `to`. */
export interface MoveIn {
  /** Its localStorage key, or a name of its own where it is kept elsewhere: what is remembered of the move goes by it. */
  key: string;
  /** The file's LiveWorker. */
  to: string;
  /** What is kept now: its parts, and what is the whole's own (a board's settings). Undefined when nothing is. */
  read(): Kept | Promise<Kept | undefined> | undefined;
  /** Why it can't go into this file at all, with what the person can do: said instead of a question. */
  cant?(): Stays | undefined | Promise<Stays | undefined>;
  /** Whether nothing anyone made is in the file, but for what this page moved in. */
  empty(): boolean;
  /** What the file has now under a part's id, to compare with the part's own; undefined when it has none. The file's word, never this page's guess (MOVING). */
  there(id: string): unknown;
  /** The parts that go in one step, of those left. Never none. */
  next(left: Part[]): Part[];
  /** Whether a step goes in as one, all of it or none; else its parts go one by one, in order. */
  whole?: true;
  /** Adds parts, none of which the file has. `got`: said of each, where they go one by one. */
  add(parts: Part[], got: (id: string) => void): Promise<unknown>;
  /**
   * A part as a new one, with everything inside it, each with the id of the part it is a copy of (`of`). The file's stays
   * as it is there, and one that may have been changed here goes beside it, so nothing in it points at the file's own.
   * Its new ids are made of what they stand for (markOf), so the same version makes the same copy: a move cut short
   * again makes no second one. `copied`: the new id of another part that is copied too. `all`: every part here.
   */
  copy?(part: Part, id: string, copied: (id: string) => string | undefined, all: Part[]): { of: string; part: Part }[];
  /** Sends what is the whole's own. */
  addOwn?(own: unknown): Promise<unknown>;
  /**
   * Takes it all out of this browser. Where another tab may have written since `read` answered (its answer takes time),
   * only what that answered goes: false when there is something else now, which is read and moved in turn.
   */
  drop(): unknown;
}

/**
 * Marks a move's commands (Statewire's localMeta). A page draws its own commands ahead of the file's answer; never these,
 * so what a page's state has of a move is what the file has said yes to (MoveIn.there).
 */
export const MOVING = "move-in";

/** useStatewire's `invoke`, `outbox` and `connection`, the part used here: this package has no Statewire of its own. */
interface Wire {
  invoke(protocol: string, method: string, params: readonly unknown[], options: { localMeta: unknown }): Promise<unknown>;
  outbox: { entries: readonly { id: string; localMeta: unknown }[]; remove(id: string): void };
  connection: { status: string };
}

/** What Statewire says of a command nobody knows the end of, for one it still holds. */
const unanswered = () => Object.assign(new Error("The connection stopped."), { name: "StatewireSendError", failure: { fate: "lost" } });

/**
 * Sends a move's commands, marked (MOVING). Once the connection has stopped for good the move gives up, and tries again
 * when it's asked to: meanwhile another tab may do it. Statewire would hold its commands until the page is connected
 * again, when somebody may have changed or deleted what they bring: one that never left is taken back.
 */
export function useMoveSend({ invoke, outbox, connection }: Wire): (method: string, ...params: unknown[]) => Promise<unknown> {
  const waiting = useRef(new Set<(e: Error) => void>()).current;
  const stopped = connection.status === "stopped";
  useEffect(() => {
    if (!stopped) return;
    for (const entry of outbox.entries) {
      if (entry.localMeta !== MOVING) continue;
      try {
        outbox.remove(entry.id);
      } catch {
        // It left: whether it arrived, the file says once connected again.
      }
    }
    // After what was taken back has said so itself.
    const rest = setTimeout(() => {
      for (const give of waiting) give(unanswered());
      waiting.clear();
    });
    return () => clearTimeout(rest);
  });
  return (method, ...params) =>
    new Promise((resolve, reject) => {
      waiting.add(reject);
      void invoke("default", method, params, { localMeta: MOVING })
        .then(resolve, reject)
        .finally(() => waiting.delete(reject));
    });
}

/** A move under way: where to, a mark of each part as it went, those the file hasn't said yes to, a mark of the whole's own, and who could open the file when it was let go in. */
type Move = {
  to: string;
  sent: Record<string, string>;
  asked?: string[];
  /** A mark of `asked` when it is one step. Without it, it may be of several, as builds before December 27, 2026 kept it. */
  step?: string;
  own?: string;
  yes?: Audience;
};
/** How often in a row it is read again as something else is kept by the time it is to go (MoveIn.drop), each time after twice the pause. */
const DROPS = 5;
const recordKey = (key: string) => `moving:${key}`;
/**
 * Whether what this browser kept under `key` is on its way into a file, or gone there. For a page that still has it open:
 * each version of a part it writes after that part went becomes a copy beside it, so it writes only what is finished.
 */
export const movingOut = (key: string) => localStorage.getItem(key) === null || localStorage.getItem(recordKey(key)) !== null;
/** A mark of what was kept when the person closed the note that it stays here: they aren't told again of the same. */
const hushKey = (key: string) => `moving:${key}:told`;
/**
 * Who could open the file when the person was asked about it: they are asked once, and again only when more can, or for
 * another file. While it is kept, whatever the file, only a yes lets the work go.
 */
const askedKey = (key: string) => `moving:${key}:asked`;
/** Forgets the move of what this browser kept under `key`: it is over, or the person deleted what was kept. */
export function forgetMove(key: string) {
  for (const name of [recordKey(key), hushKey(key), askedKey(key)]) localStorage.removeItem(name);
}

function remembered<T extends { to: string }>(name: string): T | undefined {
  try {
    const it = JSON.parse(localStorage.getItem(name) ?? "") as T;
    if (typeof it.to === "string") return it;
  } catch {
    // None.
  }
  return undefined;
}

function keep(name: string, it: Move | Audience) {
  try {
    localStorage.setItem(name, JSON.stringify(it));
  } catch {
    // No room: a move cut short is then asked about again, and adds only what the file lacks.
  }
}

/** Whether two values are the same, whatever the order of their fields. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  return [...new Set([...Object.keys(x!), ...Object.keys(y!)])].every((key) => same(x![key], y![key]));
};

/** The file a move began into: deleted, another account's, or there, as one that doesn't answer counts too. */
const whereIs = (id: string): Promise<"gone" | "theirs" | "there"> =>
  new LiveWorker(id).info().then(
    () => "there",
    (e: unknown) => (e instanceof CloudError && e.code === "no-actor" ? "gone" : e instanceof CloudError && e.code === "not-member" ? "theirs" : "there"),
  );

/** Who else can open the file `to`, as far as an app hears: its people, by id, whether a link opens it, and whether it is open to the web. */
interface Audience {
  to: string;
  /** What the file is called, when Alto says. */
  name?: string;
  /** Whose account it is in, when Alto tells this app: the person's name in it. */
  account?: string;
  people: string[];
  /** "unknown" with people on it: Alto then says only that it is shared, not how. */
  link: "yes" | "no" | "unknown";
  web: boolean;
  /** Something of it couldn't be read. */
  unsure: boolean;
}

/**
 * Asked anew each time. Its people and the web are the file's own word. A link is the shell's, from a list it keeps for
 * a few seconds, which says people or a link: with people there, a link may be too, and the question says so.
 */
async function audienceOf(to: string): Promise<Audience> {
  const [info, file, owner] = await Promise.all([
    new LiveWorker(to).info().catch(() => undefined),
    alto.files.list().then((files) => files.find((f) => f.actor === to), () => undefined),
    new LiveWorker(to).profiles().then((people) => people.find((p) => p.role === "owner")?.name, () => undefined),
  ]);
  const people = Object.keys(info?.grants ?? {});
  return { to, ...(file && { name: file.name }), ...(owner && { account: owner }), people, link: people.length ? "unknown" : file?.shared ? "yes" : "no", web: !!info?.openWeb, unsure: !info?.grants || !file };
}

const alone = (a: Audience) => !a.people.length && a.link === "no" && !a.web && !a.unsure;
/** Whether nobody more can open the file `now` than when it was let go in. */
const covers = (was: Audience | undefined, now: Audience) =>
  !!was && was.to === now.to && now.people.every((p) => was.people.includes(p)) && (now.link === "no" || now.link === was.link) && (was.web || !now.web) && (was.unsure || !now.unsure);

/** It went by itself: how many parts, and where to. */
type Went = { went: number; into: Audience };

/** The person is asked first: `left` parts are here, `who` can open the file, and whether it has something already. */
type Asks = { left: number; who: Audience; used: boolean };

/**
 * Moves what is kept into its file, and out of this browser once the file has it all. Answers why it stays here, when it
 * does, or that it went without anybody being asked (Went): "elsewhere", as part of it went into another file of the person's, where the rest goes; what it can't go in for
 * (MoveIn.cant); or that the person is asked first (Asks). `yes`: they were, and said yes to who could open it then. That is looked at before each step, as it
 * may change meanwhile. (Nothing for one that began into another account's file: it waits for that account.) `left` hears
 * how many parts the file hasn't said yes to. One window at a time: a second finds what the first left.
 */
export function moveIn(m: MoveIn, left: (n: number) => void = () => {}, yes?: Audience): Promise<"elsewhere" | Stays | Asks | Went | undefined> {
  const move = async () => {
    let record = remembered<Move>(recordKey(m.key));
    const began = await m.read();
    // One of something else that was kept here before says nothing of this.
    if (record && !began?.parts.some((p) => Object.hasOwn(record!.sent, p.id))) record = undefined;
    if (record && record.to !== m.to) {
      const at = await whereIs(record.to);
      if (at !== "gone") return at === "there" ? "elsewhere" : undefined;
      record = undefined;
    }
    if (!began) return localStorage.removeItem(recordKey(m.key)) as undefined;
    record ??= { to: m.to, sent: {} };
    if (yes) record.yes = yes;
    let went = 0;
    let drops = 0;
    // A step whose answer never came: what the file has of it says how far it got, and what is missing before that was
    // deleted there since.
    const last = record.asked && record.step === markOf(record.asked) ? record.asked.map((id) => m.there(id) !== undefined).lastIndexOf(true) : -1;
    if (last >= 0) record.asked = m.whole ? [] : record.asked!.slice(last + 1);
    for (;;) {
      const who = await audienceOf(m.to);
      // Read again at each step: a page that still has it open may have changed it.
      const now = await m.read();
      const parts = now?.parts.filter((p) => record.asked?.includes(p.id) || record.sent[p.id] !== markOf(p.what)) ?? [];
      const own = now?.own === undefined ? undefined : markOf(now.own);
      const owes = own !== record.own && !!m.addOwn;
      if (!now || (!parts.length && !owes)) {
        if (now && (await m.drop()) === false) {
          // Whatever keeps it from going, it stays here then, and the person can try again.
          if (++drops > DROPS) throw new Error("It is still being changed in this browser.");
          await new Promise((r) => setTimeout(r, 125 * 2 ** drops));
          continue;
        }
        const asked = remembered<Audience>(askedKey(m.key));
        forgetMove(m.key);
        return now && went && !asked ? { went, into: who } : undefined;
      }
      const cant = parts.length ? await m.cant?.() : undefined;
      if (cant) return cant;
      // Once anybody was asked, only a yes lets it in, whatever the file and whoever can open it.
      if (!record.yes && alone(who) && m.empty() && !remembered<Audience>(askedKey(m.key))) record.yes = who;
      if (!covers(record.yes, who)) {
        if (record.yes) {
          delete record.yes;
          keep(recordKey(m.key), record);
        }
        return parts.length ? { left: parts.length, who, used: !m.empty() } : undefined;
      }
      left(parts.length);
      went ||= parts.length;
      if (owes) {
        await m.addOwn!(now.own);
        record.own = own;
        keep(recordKey(m.key), record);
        continue;
      }
      const unanswered = parts.filter((p) => record.asked?.includes(p.id));
      const step = unanswered.length ? unanswered : m.next(parts);
      const byId = new Map(now.parts.map((p) => [p.id, p]));
      // As it went, or as it is there: nothing was changed here. With no word of how it went, it may have been.
      const changed = (p: Part) => {
        const there = m.there(p.id);
        return there !== undefined && record.sent[p.id] !== markOf(p.what) && !same(there, p.what);
      };
      const copyId = (p: Part) => markOf([p.id, p.what]);
      const copied = (id: string) => {
        const p = byId.get(id);
        return p && (changed(p) || m.there(copyId(p)) !== undefined) ? copyId(p) : undefined;
      };
      const copies: Part[] = [];
      /** What went as part of a copy: it goes no second time by itself. */
      const inCopy = new Set<string>();
      for (const p of m.copy ? step : []) {
        if (inCopy.has(p.id) || !changed(p)) continue;
        for (const { of, part } of m.copy!(p, copyId(p), copied, now.parts)) {
          inCopy.add(of);
          if (m.there(part.id) === undefined) copies.push(part);
        }
      }
      // Nothing is written over what the file has: only what it lacks goes in.
      const missing = step.filter((p) => m.there(p.id) === undefined && !inCopy.has(p.id));
      const added = [...missing, ...copies];
      // Remembered before they go: should the answer never come, they are asked for again, and add nothing if they are there.
      record.asked = missing.map((p) => p.id);
      record.step = markOf(record.asked);
      for (const p of missing) record.sent[p.id] = markOf(p.what);
      keep(recordKey(m.key), record);
      let more = parts.length;
      const got = (id: string) => {
        record.asked = record.asked!.filter((asked) => asked !== id);
        record.step = markOf(record.asked);
        keep(recordKey(m.key), record);
        left(--more);
      };
      if (added.length)
        await m.add(added, got).catch((e: unknown) => {
          // Refused: some of it may be in, and the rest isn't deleted there but was never taken.
          if (!carriedOut(e)) {
            delete record.step;
            keep(recordKey(m.key), record);
          }
          throw e;
        });
      for (const p of [...step, ...[...inCopy].map((id) => byId.get(id)!)]) record.sent[p.id] = markOf(p.what);
      delete record.asked;
      delete record.step;
      keep(recordKey(m.key), record);
    }
  };
  return navigator.locks ? navigator.locks.request(recordKey(m.key), move) : move();
}

/** What the page says of a move, in the app's words. */
export interface MoveWords {
  /** While it goes on. */
  moving: string;
  /** Its parts, counted: "3 stickies"; or what they are as one thing: "A document". */
  parts: string | ((n: number) => string);
  /** Where it goes in a file that has something already, when that isn't plain: "It goes below the text that is there." */
  where?: string;
  /** For what isn't on this device but in an older file: what is said of `n` parts that stay, or that may not all have gone, and where they are safe. */
  older?: { stay: (n: number) => string; may: (n: number) => string; safe: string };
  /** What is the whole's own: "The board's settings". */
  own?: string;
  /** The file, where Alto doesn't say its name: "this board". */
  file: string;
  /** Part of it went into another file, with what to do about it. */
  elsewhere: Stays;
}

/** The question before what is here goes into a file that is in use, or that others can open, for the page's own dialog. Closed without an answer is `keep`. */
export interface MoveQuestion {
  title: string;
  text: string;
  keep: { label: string; run: () => void };
  move: { label: string; run: () => void };
}

/** Who can open the file, in a sentence; undefined when nobody else is seen: its content is why the person is asked. */
function readers({ name, people, link, web, unsure }: Audience, file: string): string | undefined {
  const it = name ? `“${name}”` : file[0]!.toUpperCase() + file.slice(1);
  const how = [...(people.length ? [`is shared with ${people.length === 1 ? "1 person" : `${people.length} people`}`] : []), ...(link === "yes" ? ["can be opened by link"] : []), ...(web ? ["is open to the web"] : [])];
  if (how.length) return `${it} ${how.join(" and ")}.${link === "unknown" ? " A share link may open it too." : ""}`;
  return unsure ? "Who else can open it couldn't be checked." : undefined;
}

/** The file and the account it is in: "“Ideas” in Lee's account". */
const placeOf = ({ name, account }: Audience, file: string) => `${name ? `“${name}”` : file} in ${account ? `${account}'s account` : "the account signed in here"}`;

/** What a page shows of its moves (useMoveIn). */
export interface Moved {
  toast?: Toast;
  close: (id: number) => void;
  question?: MoveQuestion;
  /** From the start until they are done or stay, also while it is only looked at whether they may go. */
  moving: boolean;
  /** Looks again for something to move. */
  again: () => void;
}

/** How long the line stays that says where work went by itself. */
const WENT_MS = 8_000;

/** Below every id an app gives a toast of its own. */
let ids = -1;

/**
 * Moves what this browser kept into the file once `ready` (its state is here). Answers the one toast about it, for the
 * page's Toasts, with what closes it, and the question to ask, if there is one. While it goes on the toast says so, and
 * when something stays here, why, with the way on. When all went by itself, where it went, for a moment: somebody else
 * than who made it may be signed in.
 */
export function useMoveIn(ready: boolean, moves: () => MoveIn[], words: MoveWords): Moved {
  const [toast, setToast] = useState<Toast>();
  const [question, setQuestion] = useState<MoveQuestion>();
  const [moving, setMoving] = useState(true);
  /** What closing the note that something stays here remembers. */
  const hush = useRef<() => void>(undefined);
  const latest = useRef(moves);
  latest.current = moves;
  /** `yes`: the person's, to who can open the file. `again`: they came back to the question. */
  const run = async ({ yes, again }: { yes?: Audience; again?: boolean } = {}) => {
    setMoving(true);
    const busy = ids--;
    let said = false;
    let after: Toast | undefined;
    let left = 0;
    let went = 0;
    let into: Audience | undefined;
    const asks: (Asks & { key: string })[] = [];
    hush.current = undefined;
    const count = (n: number) => (typeof words.parts === "string" ? words.parts : words.parts(n));
    for (const m of latest.current()) {
      let mine = 0;
      try {
        const how = await moveIn(
          m,
          (n) => {
            mine = n;
            if (!said) setToast({ id: busy, text: words.moving, busy: true });
            said = true;
          },
          yes,
        );
        if (typeof how === "object" && "who" in how) {
          asks.push({ key: m.key, ...how });
          continue;
        }
        if (typeof how === "object" && "went" in how) {
          went += how.went;
          into = how.into;
          continue;
        }
        const why = how === "elsewhere" ? words.elsewhere : how;
        const mark = why && markOf([await m.read(), why.detail]);
        if (!why || localStorage.getItem(hushKey(m.key)) === mark || after) continue;
        after = { id: ids--, ...why };
        hush.current = () => {
          try {
            localStorage.setItem(hushKey(m.key), mark!);
          } catch {
            // No room: it is said again next time.
          }
        };
      } catch (e) {
        left += mine;
        hush.current = undefined;
        alto.reportError("move-in-stopped", refusedAs(e) ?? carriedOut(e));
        const stay = words.older?.safe ?? "Keep this browser's data until everything has moved.";
        after = { id: ids--, problem: true, text: words.older?.may(left) ?? `${left || !words.own ? count(left) : words.own} may still be only on this device`, detail: carriedOut(e) ? stay : `${errorText(e)} ${stay}`, action: { label: "Try again", run: () => void run({ yes }) } };
      }
    }
    if (asks.length) {
      const n = asks.reduce((all, a) => all + a.left, 0);
      const { who } = asks.at(-1)!;
      const [are, them] = n === 1 || typeof words.parts === "string" ? ["is", "it"] : ["are", "them"];
      const known = readers(who, words.file);
      const move = `Move ${them} in`;
      const stay = words.older?.stay(n) ?? `${count(n)} made signed out ${are} only on this device`;
      // The way back to the question, for as long as they stay.
      const note = (): Toast => ({ id: ids--, text: stay, detail: known, action: { label: move, run: () => void run({ again: true }) } });
      if (again || asks.some((a) => !covers(remembered<Audience>(askedKey(a.key)), who))) {
        for (const a of asks) keep(askedKey(a.key), who);
        const stays = after;
        setQuestion({
          title: `Move ${them} into ${placeOf(who, words.file)}?`,
          text: [`${stay}.`, known, asks.some((a) => a.used) && words.where].filter(Boolean).join(" "),
          keep: { label: `Keep ${them} here`, run: () => (setQuestion(undefined), setToast(stays ?? note())) },
          move: { label: move, run: () => (setQuestion(undefined), void run({ yes: who })) },
        });
        setMoving(false);
        return setToast(undefined);
      }
      after ??= note();
    }
    if (!after && went && into && !words.older) {
      const line: Toast = { id: ids--, good: true, text: `${count(went)} moved into ${placeOf(into, words.file)}` };
      setTimeout(() => setToast((t) => (t?.id === line.id ? undefined : t)), WENT_MS);
      after = line;
    }
    setToast(after);
    setMoving(false);
  };
  const begun = useRef(false);
  useEffect(() => {
    // A page only shown inside another (a card in Library) moves nothing.
    if (!ready || begun.current || shownInside()) return;
    begun.current = true;
    void run();
  }, [ready]);
  const close = (id: number) => {
    if (toast?.id === id && !toast.busy) hush.current?.();
    setToast((t) => (t?.id === id ? undefined : t));
  };
  return { toast, close, question, moving, again: () => void run() };
}
