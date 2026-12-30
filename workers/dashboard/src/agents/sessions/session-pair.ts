import { useCallback, useEffect, useState } from "react";
import { closeInSession, endSession, getSession, listSessions, openInSession, purgeSession, setPair, startSession, tellClosed, tellOpened, type AgentSessionView, type SessionFile } from "./session-client";
import { PAIR_MARK, closesWith, type ToolAccess } from "../../../../cloud/agents/sessions/protocol";
import { loadAccount } from "../../account/session";
import { CLOUD, SIGN_IN_ENDED, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { sessionHosts } from "../../runtime/live-workers/saved-hosts";
import { cloudWord } from "../../runtime/live-workers/hosts";
import { ShellError } from "../../platform/telemetry/shell-error";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

/**
 * Two sessions that go together, one on each of two of the person's servers, so an agent can have files of both: the
 * page shows them as one list. Neither server reaches the other or has a key to it: this shell, signed in to both,
 * opens, closes and ends on each. They are a pair only while both say so, which only the person's own shell can make
 * them. A server is told of the other session its server's name and its id, and, when that is the cloud's, the person's Alto
 * account id (`as`). Nothing of what is in it: not its name, and of a file there that one here was opened with only a
 * mark (markOf).
 */
export interface Placed {
  where: string | undefined;
  session: AgentSessionView;
  /** In the cloud, reached through its pair: the Alto account it is of. The shell may be signed in to another by now. */
  as?: string;
}
export const placeOf = (where: string | undefined) => where ?? CLOUD;
const whereOf = (place: string) => (place === CLOUD ? undefined : place);
/** Where something is, in a sentence. `place`: a server as `where` names it, or as an id does (CLOUD). */
export const inPlace = (place: string | undefined) => (place === undefined || place === CLOUD ? "in Alto's cloud" : `on ${place}`);
/** Why a call to a server failed, in a sentence: its own words, or that it gave none. */
export const whyNot = (e: Error & { code?: string }) => (e.code ? e.message : "it didn't answer. Try again.");
/** The same of a server that keeps something open: asking again right now is no use there. Never that server's own words, which could say anything in Alto's name. */
export const noAnswer = (e: Error & { code?: string }) => {
  if (e instanceof PairError) return e.message;
  if (e.code === SIGN_IN_ENDED) return "you're signed out of it.";
  // What Alto calls a server that is down, or that it hasn't reached since the page was opened (readRefusal, hostSessionCall).
  return !e.code || e.code === "try-again" || e.code === "not-connected" ? "it didn't answer." : "it refused.";
};
/** What the cloud's session of a pair is called: the other one's name is private to its server. */
const NEUTRAL_NAME = "With a session on another server";

/** The pair is of another Alto account than the one signed in now: nothing of it is read or changed. */
export const OTHER_ACCOUNT = "other-user";
class PairError extends ShellError {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const cloudAccount = async (): Promise<string> => {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new PairError("signed-out", `Sign in to ${cloudWord()} first.`);
  return account.user.id;
};

/** What stands for a file open in session `id` on the other server: only this shell, which reads both, can match it. */
async function markOf(id: string, lw: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}\n${lw}`)));
  return `pair:${btoa(String.fromCharCode(...hash)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}
/** `session` with each mark of a file open in `other` read as that file's id. */
async function unmarked(session: AgentSessionView, other: AgentSessionView): Promise<AgentSessionView> {
  if (!session.files.some((f) => f.with && PAIR_MARK.test(f.with))) return session;
  const marks = new Map(await Promise.all(other.files.map(async (f) => [await markOf(other.id, f.lw), f.lw] as const)));
  return { ...session, files: session.files.map((f) => (f.with && marks.has(f.with) ? { ...f, with: marks.get(f.with) } : f)) };
}

const goTogether = (a: Placed, b: Placed) =>
  a.session.pair?.id === b.session.id && a.session.pair.host === placeOf(b.where) && b.session.pair?.id === a.session.id && b.session.pair.host === placeOf(a.where) && b.session.ended === undefined;

/**
 * The session that goes with this one, as it is now; null: none (or it ended, or doesn't say the same). Throws when its
 * server doesn't answer, or the pair is another account's (OTHER_ACCOUNT): neither means there is none.
 */
async function otherOf(of: Placed): Promise<Placed | null> {
  const { pair } = of.session;
  if (!pair) return null;
  const where = whereOf(pair.host);
  const as = where === undefined ? pair.as : undefined;
  if (as !== undefined && (await cloudAccount()) !== as) throw new PairError(OTHER_ACCOUNT, "it belongs to another Alto account. Sign in to that one to see it.");
  const session = await getSession(where, pair.id, as).catch((e: { code?: string }) => {
    if (e.code === "no-session" || e.code === "not-found") return null;
    throw e;
  });
  const other: Placed | null = session && { where, session, ...(as !== undefined && { as }) };
  return other && goTogether(of, other) ? seenFrom(other, of.session) : null;
}
/** `p` with what its files were opened with in the session that goes with it, as that one lists them now. */
const seenFrom = async (p: Placed, from: AgentSessionView): Promise<Placed> => ({ ...p, session: await unmarked(p.session, from) });

/** The person's servers that run sessions, but the one this session is on. */
export const otherPlaces = async (where: string | undefined): Promise<(string | undefined)[]> => [undefined, ...(await sessionHosts())].filter((w) => w !== where);

/** Ends a session made for a pair that came to nothing; the cloud's leaves nothing in Trash. */
const undo = async (p: Placed) => {
  await endSession(p.where, p.session.id, p.as).catch(() => {});
  if (p.where === undefined) await purgeSession(p.session.id).catch(() => {});
};

/**
 * The session on `where` that goes with `of`, made one now when there is none (`made`: a new one). `joins`: the live one
 * in the cloud the person was shown, which becomes it if it is still in no pair, so nothing is open twice.
 */
async function pairOn(of: Placed, where: string | undefined, joins?: string): Promise<Placed & { made?: true }> {
  const now = await otherOf(of);
  if (now && placeOf(now.where) === placeOf(where)) return now;
  if (now) throw new PairError("paired", `This session goes with one ${inPlace(now.where)} already.`);
  const as = where === undefined ? await cloudAccount() : undefined;
  // Asked first, before anything is made: a server from before pairs refuses it.
  await setPair(of.where, of.session.id, null).catch((e: Error & { code?: string }) => {
    throw e.code === "bad-request" ? new PairError("old-server", `${of.where ?? "Alto's cloud"} has to be updated before its sessions can go with one on another server.`) : e;
  });
  const shown = where === undefined && joins ? await getSession(undefined, joins, as).catch(() => undefined) : undefined;
  const joined = shown && shown.ended === undefined && !shown.pair ? shown : undefined;
  const to: Placed & { made?: true } = { where, session: joined ?? (await startSession(where, NEUTRAL_NAME, as)), ...(as !== undefined && { as }), ...(joined ? {} : { made: true as const }) };
  try {
    await setPair(where, to.session.id, { host: placeOf(of.where), id: of.session.id, ...(of.where === undefined && { as: await cloudAccount() }) }, as);
    await setPair(of.where, of.session.id, { host: placeOf(where), id: to.session.id, ...(as !== undefined && { as }) });
    return to;
  } catch (e) {
    // Half made is no pair.
    await (to.made ? undo(to) : setPair(where, to.session.id, null, as).catch(() => {}));
    throw e;
  }
}
/** The person's one live session in the cloud, in no pair, with one of `files` open. */
export async function openedInCloud(files: string[]): Promise<{ id: string; name: string } | undefined> {
  if (!files.length) return undefined;
  const { sessions } = await listSessions();
  const has = sessions.filter((s) => s.ended === undefined && !s.pair && s.files.some((f) => files.includes(f.lw)));
  return has.length === 1 ? { id: has[0]!.id, name: has[0]!.name } : undefined;
}

export interface ToOpen {
  access?: ToolAccess;
  app: string;
  lw: string;
  name: string;
  role: "editor" | "viewer";
}
/** Opens `files` beside `lw`, each on its own server; what one refuses is said, and the others open. `joins`: as for pairOn. */
export async function openBeside(of: Placed, lw: string, files: ToOpen[], joins?: string): Promise<{ opened: string[]; failed: string[] }> {
  const opened: string[] = [];
  const failed: string[] = [];
  const places = new Map<string, ToOpen[]>();
  for (const f of files) {
    const at = parseLiveWorkerId(f.lw)!.host;
    places.set(at, [...(places.get(at) ?? []), f]);
  }
  for (const [place, its] of places) {
    const here = place === placeOf(of.where);
    let to: Placed & { made?: true };
    try {
      to = here ? of : await pairOn(of, whereOf(place), joins);
    } catch (e) {
      failed.push(...its.map((f) => `${f.name} isn't open: ${whyNot(e as Error)}`));
      continue;
    }
    const beside = here ? lw : await markOf(of.session.id, lw);
    let any = false;
    const across: Record<string, string> = {};
    /** It didn't answer for one: the others aren't tried, each would wait as long. */
    let silent = false;
    const at = place === CLOUD ? "Alto's cloud" : place;
    for (const f of its) {
      if (silent) {
        failed.push(`${f.name} isn't open: ${at} didn't answer.`);
        continue;
      }
      if (!to.session.files.some((x) => x.lw === f.lw)) {
        if (f.access !== undefined && !to.session.toolAccess) {
          failed.push(`${f.name} isn't open. Update ${at} to choose its tools.`);
          continue;
        }
        const no = await openInSession(to.where, to.session.id, { ...f, with: beside }, to.as).then(
          () => undefined,
          (e: Error & { code?: string }) => ((silent = e.code === "try-again") ? `${f.name} may not be open: ${at} didn't answer.` : `${f.name} isn't open: ${whyNot(e)}`),
        );
        if (no !== undefined) {
          failed.push(no);
          continue;
        }
      }
      any = true;
      opened.push(f.lw);
      across[f.lw] = f.name;
    }
    if (any && !here && to.where === undefined) tellOpened(to.session.id, across);
    if (to.made && !any) {
      await setPair(of.where, of.session.id, null).catch(() => {});
      await undo(to);
    }
  }
  return { opened, failed };
}

/** The session that goes with `of`, before a change that has to reach both. An error: it can't be read. */
const otherNow = (of: Placed): Promise<Placed | null | (Error & { code?: string })> =>
  of.session.pair && of.session.ended === undefined ? otherOf(of).catch((e: Error) => e) : Promise.resolve(null);

/**
 * Closes a file of session `id` and every one that closes with it (closesWith), on either server: neither reaches the
 * other's. The one way to close a file: closeInSession alone closes on its own server and says nothing of the other.
 * `file`: as the caller last saw it. It goes by its id (`lw`, a connection's `connection`): its alias may be another's by now.
 * It closes at once, whatever the other server does; what goes with it there closes as soon as that one says what it has.
 * `left`: what is, or may be, still open on the other server, for the person: a caller shows it on the page that lists
 * those files, or tells them where that is (tellLeft). Whatever else closed the first file (a CLI, an agent, a session
 * that ended), that page lists what it left there as such (openedWith).
 * `no`: why the file itself may still be open, for the caller to throw once the person has `left` (an app that detaches hears
 * `no` alone).
 * The agent's computer is told of all that closed (tellClosed), whoever closes: a person, or an app that detaches its agent.
 */
export async function closeFile(where: string | undefined, id: string, file: Pick<SessionFile, "lw" | "kind" | "connection" | "name">, as?: string): Promise<{ session: AgentSessionView; left: string[]; no?: Error & { code?: string } }> {
  const read = await getSession(where, id, as);
  const f = read.files.find((x) => (file.kind ? x.kind && x.connection === file.connection : !x.kind && x.lw === file.lw));
  // Closed already, by whatever else, or by a press whose answer was lost: what goes with it may still be open there.
  const root = f ?? ({ ...file, alias: "" } as SessionFile);
  const here: Placed = { where, session: f ? read : { ...read, files: [...read.files, root] }, ...(as !== undefined && { as }) };
  /** Closes `o`: why not (`no`), when it is or may be still open; the session as it is then, when that is this one. */
  const shut = async (p: Placed, o: SessionFile): Promise<{ session?: AgentSessionView; no?: Error & { code?: string } }> => {
    let session: AgentSessionView | undefined;
    try {
      if (o !== root || f) session = await closeInSession(p.where, p.session.id, o.alias, p.as);
    } catch (e) {
      if ((e as { code?: string }).code !== "not-open") return { no: e as Error };
    }
    // Each server closes what was opened with a file there: with the first one, that is told here; any other goes by itself.
    if (!p.where) tellClosed(p.session.id, [o, ...(o === root && session ? read.files.filter((x) => x !== o && !session.files.some((y) => fileId(y) === fileId(x))) : [])].map(fileId));
    return p === here && session ? { session } : {};
  };
  const [first, other] = await Promise.all([shut(here, root), otherNow(here)]);
  const left: string[] = [];
  let session = first.session;
  if (other instanceof Error) {
    const names = closesWith(root, read.files).filter((x) => !x.kind).map((x) => x.name);
    if (names.length) left.push(`Files opened with ${names.join(" or ")} may still be open ${inPlace(read.pair?.host)}: ${noAnswer(other)}`);
  } else if (other) {
    // What was opened with one across is this shell's to close.
    const mine = (await seenFrom(here, other.session)).session.files;
    const more = closesWith(mine.find((x) => fileId(x) === fileId(root))!, [...mine, ...other.session.files]).slice(1).filter((o) => other.session.files.includes(o) || !session || session.files.some((x) => fileId(x) === fileId(o)));
    for (const [i, r] of (await Promise.all(more.map((o) => shut(other.session.files.includes(o) ? other : here, o)))).entries()) {
      const o = more[i]!;
      if (r.no) left.push(`${o.name} may still be open ${inPlace(other.session.files.includes(o) ? other.where : where)}: ${noAnswer(r.no)}`);
    }
    if (more.some((o) => mine.includes(o))) session = await getSession(where, id, as).catch(() => session);
  }
  if (first.no) return { session: session ?? read, left, no: first.no };
  // Closed: a read that failed since takes nothing back.
  return { session: session ?? { ...read, files: read.files.filter((x) => x !== f) }, left };
}
const fileId = (f: Pick<SessionFile, "lw" | "connection">) => f.connection ?? f.lw;
/** Tells the person what closeFile left, away from the page that lists it. */
export const tellLeft = (left: string[]) => void (left.length && window.alert(`${left.join(" ")} Once it can be reached, close them on the session's page, in Settings under Agents.`));

/**
 * Ends one session; ended already is ended, as after a press whose answer was lost. Only a session that says so is: one
 * that isn't there may be another account's, signed in here since the page was opened, and go on.
 */
async function endOne(p: Placed): Promise<void> {
  try {
    await endSession(p.where, p.session.id, p.as);
  } catch (e) {
    if ((e as { code?: string }).code !== "no-session") throw e;
    const now = await getSession(p.where, p.session.id, p.as).catch((e: Error & { code?: string }) => {
      if (e.code === "no-session" || e.code === "not-found") return undefined;
      throw e;
    });
    if (now?.ended === undefined) throw new PairError("no-session", "it isn't in the account signed in now, or it is gone.");
  }
}
/**
 * Ends a session at once, and the one that goes with it as soon as its server says it is there: neither waits for the
 * other. What became of the other the person is told when it may still be running, wherever they are by then.
 */
export async function endBoth(of: Placed): Promise<void> {
  if (of.session.pair) {
    const place = inPlace(of.session.pair.host);
    void otherNow(of)
      .then((there) => {
        if (there instanceof Error) throw there;
        return there && endOne(there);
      })
      .catch((e: Error & { code?: string }) => window.alert(`The part of ${quotedName(of.session.name, 80)} ${place} may still be running, with what is open there: ${noAnswer(e)} Once it can be reached, end it on its own page, in Settings under Agents.`));
  }
  await endOne(of).catch((e: Error & { code?: string }) => {
    throw new Error(`This session may still be running: ${noAnswer(e)}${e instanceof PairError ? "" : " End it again."}`);
  });
}

/**
 * What `f`, open in one of a pair, was opened with, in the words of its row; undefined: with nothing. `files`: all that
 * is open in both; `whole`: both were read. A first file closed by anything but this shell leaves the ones across open.
 */
export function openedWith(f: SessionFile, files: readonly SessionFile[], whole: boolean): string | undefined {
  if (!f.with) return undefined;
  const root = files.find((x) => x.lw === f.with);
  return root ? `opened with ${root.name}` : whole ? "left open: what it was opened with is closed" : "opened with another file";
}

/**
 * The session that goes with `of`, read with it: undefined while it is read, or when it couldn't be (`error`; then as last
 * read, if it was); null for none. `mine`: `of` with what its own files were opened with there. `whole`: each is matched
 * with the other, so a file whose first one isn't in either was left open.
 */
export function useOther(of: Placed | undefined): { other?: Placed | null; mine?: AgentSessionView; whole: boolean; error?: Error & { code?: string }; again: () => void } {
  const [got, setGot] = useState<{ of: string; other?: Placed | null; error?: Error }>();
  const [n, setN] = useState(0);
  const session = of?.session;
  const key = session?.pair && session.ended === undefined ? `${session.id} ${session.pair.host} ${session.pair.id}` : "";
  // `of` as a page first had it names the pair; a later read of the same pair changes nothing here.
  useEffect(() => {
    if (!key || !of) return;
    let dead = false;
    const load = () =>
      void otherOf(of).then(
        (other) => !dead && setGot({ of: key, other }),
        (error: Error & { code?: string }) => !dead && setGot((was) => ({ of: key, ...(was?.of === key && was.other && error.code !== OTHER_ACCOUNT ? { other: was.other } : {}), error })),
      );
    load();
    const t = setInterval(load, 10_000);
    return () => ((dead = true), clearInterval(t));
  }, [key, n]);
  const again = useCallback(() => setN((x) => x + 1), []);
  const now = got?.of === key ? got : undefined;
  const read = key ? now?.other : of ? null : undefined;
  // Each as the other lists it now: a file opened since either was read is matched too.
  const [seen, setSeen] = useState<{ key: string; mine: AgentSessionView; other: Placed }>();
  useEffect(() => {
    if (!session || !read) return;
    let dead = false;
    void Promise.all([unmarked(session, read.session), seenFrom(read, session)]).then(([mine, other]) => !dead && setSeen({ key, mine, other }));
    return () => void (dead = true);
  }, [key, session, read]);
  // Until a new read is matched, the last one that was: else each would show a moment without its marks read.
  const matched = key && read && seen?.key === key ? seen : undefined;
  return { other: matched?.other ?? read, mine: matched?.mine ?? session, whole: read === null || !!matched, ...(key && now?.error ? { error: now.error } : {}), again };
}
