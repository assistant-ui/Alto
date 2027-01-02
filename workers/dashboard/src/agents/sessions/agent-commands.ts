// What this person sends an agent on a computer that takes it signed alone (its hello's `signs`): words, and the files
// they open or close for it. Each is signed here with the shell's own key and numbered for its session, naming the one
// before by its hash, so nobody on the way can make, change, repeat or reorder one: the computer checks them
// (harness-sdk packages/harness-launcher/harness-launcher/src/commands.ts), and Alto only carries them.
//
// The number, the hash and the signed command are kept on this device in one step, under a lock all tabs share, before
// anything is sent. A reload or another tab sends the same signed command again; no number is ever signed twice. What the
// computer answered comes back through Alto, which could say so of a command it kept: the page words it that way.
import { DRAFT, forgetDrafts } from "./agent-drafts";
import { cleanText } from "../../../../../packages/protocol/src/shown-name";
import { sign } from "@statewire/signature";
import { randomId } from "../../../../cloud/b64";
import type { CommandAnswer } from "../../../../cloud/agents/sessions/agentbase";
import { MESSAGE_MAX } from "../../../../cloud/agents/sessions/protocol";
import { limited, type Asked } from "../../platform/cloud/answer-limit";
import { readRefusal } from "../../platform/cloud/refusal";
import { loadAccount } from "../../account/session";
import { connection } from "../../platform/storage/db.ts";
import { deviceCode, deviceKey } from "../../account/identity/device-key";
import { nameFor } from "../../platform/storage/storage-move";
import { toBase64Url } from "../../../../../packages/app-bundle/src/swbn/keys";
import { cloudWord } from "../../runtime/live-workers/hosts";

export interface CommandFile {
  id: string;
  alias: string;
  name: string;
  role: string;
}
/** The conversation it is for, as the computer names it: only of an agent whose host says `ofConversations`, which refuses it once the agent is in another. */
type Of = { conversation?: string };
export type Own = ({ event: "message"; text: string; saw?: string; /** What wrote it calls it, which the message keeps: the person's own only to a computer whose hello says `ids`, an app's to any whose agent says `ofApps` (host-calls.ts, command()). */ id?: string; /** The app that wrote it, as the agent is told: only to an agent whose host says `ofApps` of it. */ app?: string } & Of) | ({ event: "interrupt" } & Of) | { event: "open"; file: CommandFile } | { event: "close"; file: string } | { event: "go on"; missing: number[] } | { event: "begin again"; value: string };

/** A command of this browser's: as it was signed, and what became of it. */
export interface Sent {
  command: string;
  n: number;
  at: number;
  own: Own;
  data: unknown;
  signature: unknown;
  /** The file whose app sent it (agent-conversation.ts), not the person: the cloud takes it only as long as that file may. */
  from?: { app: string; lw: string };
  answer?: CommandAnswer;
  /** Why Alto doesn't have it yet. */
  error?: string;
  /** Refused, and the computer was told to go on without its number. */
  passed?: true;
  /** Sent anew. */
  hidden?: true;
}
/** `last`: the hash of the last one signed; "" before any. */
type Chain = { n: number; last: string; sent: Sent[] };
const KEPT = 50;
/**
 * One call about a session's commands, and what it answered. The lock is held meanwhile, and what Alto didn't take goes
 * again by itself: one that was only slow is the same command twice, which counts once.
 */
const ask = (asked: Asked, session: string, init: RequestInit, from?: Sent["from"]): Promise<{ res: Response; body: unknown }> =>
  limited(asked, () => new Error("No answer."), async (signal, heard) => {
    const res = await fetch(`/api/cloud/agents/${session}/commands${from ? `?${new URLSearchParams(from)}` : ""}`, { ...init, signal });
    heard();
    return { res, body: (await res.json().catch(() => null)) as unknown };
  });
const sending = (command: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command) });

const db = connection(() => {
  const req = indexedDB.open(nameFor("alto-agent-commands"), 1);
  req.onupgradeneeded = () => req.result.createObjectStore("chains");
  return req;
});
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = await db.transaction("chains", mode);
  return new Promise((resolve, reject) => {
    const req = fn(tx.objectStore("chains"));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("This browser can't keep what you send. Allow Alto to store data here, or use another browser."));
  });
}
/**
 * A session's record is this person's, and this browser's key's: another who signs in here has their own, and a new key
 * (signing out drops the old one, account/sign-in/sign-out.ts) begins at 1, as the computer counts it.
 */
const placeOf = async (session: string) => {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new Error(`Sign in to ${cloudWord()} first.`);
  return `${account.user.id} ${session} ${(await deviceCode()).kid}`;
};
const read = async (at: string): Promise<Chain> => (await run("readonly", (s) => s.get(at) as IDBRequest<Chain | undefined>)) ?? { n: 0, last: "", sent: [] };
const write = (at: string, chain: Chain) => run("readwrite", (s) => s.put({ ...chain, sent: chain.sent.slice(-KEPT) }, at));
/** One at a time for a session, over all tabs of this browser; `at` is where its record is. */
const locked = async <T>(session: string, fn: (at: string) => Promise<T>): Promise<T> => {
  const at = await placeOf(session);
  return navigator.locks.request(`alto-agent-commands ${at}`, () => fn(at));
};

const sha256 = async (text: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
const hashOf = (signature: unknown) => sha256((signature as { sig: string }).sig);

/** The start this browser signed is number 0 of its commands. */
export const noteStart = (session: string, signature: unknown): Promise<void> => locked(session, async (at) => void (await write(at, { n: 0, last: await hashOf(signature), sent: [] })));

/** Signs a command and keeps it, in the lock. */
const make = async (at: string, session: string, host: string, { event, ...own }: Own, chain: Chain, n: number, prev: string, from?: Sent["from"]): Promise<Sent> => {
  const data = { n, prev, ...own };
  const signature = await sign(await deviceKey(), { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: `session.${event}`, to: { session }, data });
  const sent: Sent = { command: `${n}-${randomId(12)}`, n, at: Date.now(), own: { event, ...own } as Own, data, signature, ...(from && { from }) };
  await write(at, { n, last: await hashOf(signature), sent: [...chain.sent, sent] });
  return sent;
};

/** Where a person's unsent words to a session's agent, or to a new one on a host, are kept (use-kept.ts); none before it is known who they are. */
export const draftKey = (user: string | undefined, session: string) => user && `${DRAFT}${user} ${session}`;

/**
 * Signed out, or somebody else signed in: they read nothing that was written to an agent here, sent or not. `but`: the
 * people whose words stay. The numbers stay, since no number is ever signed twice: one that was still under way is
 * passed over with the next command. `waits`: their sign-in ended and nobody signed out (account/sign-in/ended.ts): what
 * didn't go out yet stays as it is, for them alone: words not sent, and commands without an answer. `before`: somebody signed
 * out then: only commands from before go, whoever's, and the words not sent went as they pressed (agent-drafts.ts).
 */
export const forgetWords = async (but: readonly string[] = [], waits = false, before?: number): Promise<void> => {
  if (!waits && before === undefined) forgetDrafts(but);
  const isTheirs = (key: string) => but.some((user) => key.startsWith(`${user} `));
  const isNewer = ({ at }: Sent) => before !== undefined && at > before && at <= Date.now();
  const keys = await run("readonly", (s) => s.getAllKeys());
  for (const at of (keys as string[]).filter((key) => !isTheirs(key)))
    await navigator.locks.request(`alto-agent-commands ${at}`, async () => {
      const chain = await read(at);
      const under = chain.sent.filter((s) => isNewer(s) || !isOver(s) || isGap(s));
      const answer = { state: "refused" as const, why: { code: ALTO_REFUSED, text: "" } };
      const emptied = ({ command, n, at, own }: Sent): Sent => ({ command, n, at, own: { event: "go on", missing: own.event === "go on" ? own.missing : [] }, data: null, signature: null, answer, hidden: true });
      await write(at, { ...chain, sent: waits ? under : under.map((s) => (isNewer(s) ? s : emptied(s))) });
    });
};

/** Lets the computer know this browser's key, so that its code can be added there. It asks for nothing. */
export const sayHello = async (session: string, host: string): Promise<void> => {
  const key = await deviceKey();
  const signature = await sign(key, { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: "session.hello", to: { session }, data: {} });
  // one for each browser: a newer one takes its place
  await ask("closing", session, sending({ command: `hello-${signature.kid}`, event: "hello", data: {}, signature })).catch(() => {
    throw new Error("Alto couldn't tell that host of this browser. Open this page again to retry.");
  });
};

/** Alto won't take it, however often it is sent: it never reaches the computer. */
const ALTO_REFUSED = "alto-refused";
/** Hands it to Alto; the one it couldn't, with why. It goes again with the next look, unless Alto won't ever take it. */
const post = async (session: string, { error: _, ...sent }: Sent): Promise<Sent> => {
  const { command, own, data, signature, from } = sent;
  const { res, body } = (await ask("closing", session, sending({ command, event: own.event, data, signature }), from).catch(() => undefined)) ?? {};
  if (res?.ok) return sent;
  // An app's is for now, and the app is told why: one that is refused never goes later.
  const isForGood = res?.status === 400 || res?.status === 413 || (from !== undefined && !!res && res.status >= 400 && res.status < 500);
  const no = body as { error?: string; message?: string } | null | undefined;
  if (isForGood) return { ...sent, answer: { state: "refused", why: { code: (from && no?.error) || ALTO_REFUSED, text: no?.message ?? `Alto answered ${res!.status}` } } };
  return { ...sent, error: no?.message ?? (res ? `Alto answered ${res.status}.` : "Alto can't be reached.") };
};

const noted = async (at: string, now: readonly Sent[]) => {
  const chain = await read(at);
  await write(at, { ...chain, sent: chain.sent.map((s) => now.find((o) => o.command === s.command) ?? s) });
};

/** Refusals by which the computer took a command's number, or has its own way out (beginAgain). By any other the number is still missing there. */
const NUMBER_TAKEN = ["late", "unheard", "another-conversation", "idle", "no-interrupt", "number-used", "begin-again"];
/** The computer takes no more in one. */
const PASS_MAX = 50;
const isGap = ({ answer, passed }: Sent) => answer?.state === "refused" && !passed && !NUMBER_TAKEN.includes(answer.why.code);
/** Tells the computer to go on without the numbers it will never get, so that what comes after them doesn't wait. */
const passGaps = async (at: string, session: string, host: string) => {
  const chain = await read(at);
  const missing: number[] = [];
  const passed = new Set<Sent>();
  for (const s of chain.sent.filter(isGap)) {
    // one to go on that wasn't taken itself leaves its own numbers missing too
    const its = [...(s.own.event === "go on" ? s.own.missing : []), s.n];
    if (missing.length + its.length > PASS_MAX && missing.length) break;
    missing.push(...its.slice(-PASS_MAX));
    passed.add(s);
  }
  if (!missing.length) return;
  const passing = { ...chain, sent: chain.sent.map((s) => (passed.has(s) ? { ...s, passed: true as const } : s)) };
  await noted(at, [await post(session, await make(at, session, host, { event: "go on", missing: [...new Set(missing)] }, passing, chain.n + 1, chain.last))]);
};

/** Signs a command and sends it. It is kept first: one that couldn't be sent goes again with the next look. */
export const sendCommand = async (session: string, host: string, own: Own, app?: { from: Sent["from"]; beforeSign: () => Promise<void> }): Promise<Sent> => {
  // before it gets a number: the words stay with the person
  if (own.event === "message" && own.text.length > MESSAGE_MAX)
    throw new Error(`This message is too long: ${own.text.length.toLocaleString()} characters, and an agent takes ${MESSAGE_MAX.toLocaleString()} at most. Shorten it, or send it in parts.`);
  return locked(session, async (at) => {
    await passGaps(at, session, host);
    const chain = await read(at);
    // A file may have lost access while this browser waited for another tab.
    await app?.beforeSign();
    const sent = await make(at, session, host, own, chain, chain.n + 1, chain.last, app?.from);
    const now = await post(session, sent);
    if (now !== sent) await noted(at, [now]);
    return now;
  });
};

/** Sent anew as another: this one is over, and shown no more. It stays in the record, for its number. */
export const dropCommand = (session: string, command: string): Promise<void> =>
  locked(session, async (at) => {
    const chain = await read(at);
    await write(at, { ...chain, sent: chain.sent.map((s) => (s.command === command ? { ...s, hidden: true as const } : s)) });
  });

/** The computer lost its record of this browser: a new beginning, by its value. What wasn't received before is sent anew by the person. */
export const beginAgain = (session: string, host: string, value: string): Promise<void> =>
  locked(session, async (at) => {
    const chain = await read(at);
    const lost = chain.sent.map((s) => (isOver(s) ? { ...s, passed: true as const } : { ...s, answer: { state: "refused" as const, why: { code: "begin-again", text: "" } } }));
    await post(session, await make(at, session, host, { event: "begin again", value }, { ...chain, sent: lost }, 0, ""));
  });

/** Who didn't take a command, and why, as a page says it: Alto itself, or the computer, of which only Alto tells. The one place that words a lost record. */
export const refusalOf = ({ answer }: Sent): { by: "alto" | "computer"; why: string } | undefined =>
  answer?.state !== "refused" ? undefined : answer.why.code === ALTO_REFUSED ? { by: "alto", why: answer.why.text } : { by: "computer", why: answer.why.code === "begin-again" ? "it lost its record of what you sent" : answer.why.text };
/** The same of a file's name, in one sentence. */
export const nameRefused = (s: Sent & { own: { event: "open"; file: CommandFile } }, computer: string): string => {
  const no = refusalOf(s);
  return `${no?.by === "alto" ? "Alto" : `Alto says ${computer}`} didn't take the name of ${s.own.file.name}${no?.why ? `: ${no.why}` : ""}.`;
};

/** Answered, so nobody waits for it any more. Words that were "received" may still be refused after that (mayTurn). */
export const isOver = ({ answer }: Sent) => answer !== undefined && answer.state !== "waits";

/** The newest words that are only received: the computer refuses them after all when the agent didn't get them, such as after a /clear. */
const mayTurn = (sent: readonly Sent[]): Sent[] => sent.filter((s) => s.own.event === "message" && !s.from && !s.hidden).slice(-5).filter((s) => s.answer?.state === "received");
/** When that was last read, by session, and how often it is while nothing else waits. */
const turnsRead = new Map<string, number>();
const TURNS_MS = 15_000;

/** This browser's commands with what became of them; sends again what Alto doesn't have, and what waits. */
export const lookAtCommands = async (session: string, host: string): Promise<Sent[]> => (await commandsNow(session, host)).sent;

/** The same, and whether the session has ended: Alto then has none of them any more, and no answer comes. */
export const commandsNow = (session: string, host: string): Promise<{ sent: Sent[]; ended?: true }> =>
  locked(session, async (at) => {
    const chain = await read(at);
    const turning = mayTurn(chain.sent);
    if (chain.sent.every(isOver) && (!turning.length || Date.now() - (turnsRead.get(session) ?? 0) < TURNS_MS)) return { sent: chain.sent };
    turnsRead.set(session, Date.now());
    const { res, body } = (await ask("read", session, { cache: "no-store" }).catch(() => undefined)) ?? {};
    if (res?.status === 404 && readRefusal(404, body, "").code === "no-session") return { sent: chain.sent, ended: true };
    if (!res?.ok || !body) return { sent: chain.sent };
    const { commands } = body as { commands: { command: string; answer?: CommandAnswer }[] };
    const known = new Map(commands.map((c) => [c.command, c.answer]));
    const sent = chain.sent.map((s) => ((isOver(s) && !(turning.includes(s) && known.get(s.command)?.state === "refused")) || !known.get(s.command) ? s : { ...s, answer: known.get(s.command)! }));
    await write(at, { ...chain, sent });
    const now: Sent[] = [];
    for (const s of sent) now.push(!isOver(s) && (!known.has(s.command) || s.answer) ? await post(session, s) : s);
    await noted(at, now);
    // one after a gap was sent before the gap was known
    const gap = now.findIndex(isGap);
    if (gap !== -1 && now.slice(gap).some((s) => !isOver(s))) await passGaps(at, session, host);
    return { sent: now };
  });

/** What became of commands just sent, once the computer answered each; undefined: it didn't within `ms`. */
export const outcomeOf = async (session: string, host: string, sent: readonly Sent[], ms = 15_000): Promise<Sent[] | undefined> => {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise((done) => setTimeout(done, 1_000))) {
    const now = (await lookAtCommands(session, host)).filter((s) => sent.some((o) => o.command === s.command));
    if (now.every(isOver)) return now;
  }
  return undefined;
};

/** The last a person sent of each file they opened, where the computer didn't take it. */
export const refusedOpens = (sent: readonly Sent[]): (Sent & { own: { event: "open"; file: CommandFile } })[] => {
  const last = new Map<string, Sent>();
  for (const s of sent) if (s.own.event === "open" || s.own.event === "close") last.set(s.own.event === "open" ? s.own.file.id : s.own.file, s);
  return [...last.values()].filter((s): s is Sent & { own: { event: "open"; file: CommandFile } } => s.own.event === "open" && s.answer?.state === "refused" && !s.hidden);
};

/** A file's name as the computer takes it: one line, nothing invisible, 80 characters. */
export const shownNameOf = (name: string) => {
  // the computer takes nothing the eye can't see but the joiner inside an emoji (harness-launcher's isFile)
  const seen = (cleanText(name, 80) ?? "").replace(/((?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d(?=\p{Extended_Pictographic}))|\p{C}/gu, "$1");
  return seen.trim() || "A file";
};

/** What stands for the last thing the agent said in these lines of its log, as the computer works it out (harness-launcher's heard.ts). */
export const lastSaidIn = async (lines: readonly string[]): Promise<string | undefined> => {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"assistant"')) continue;
    try {
      const { type, uuid, message, payload, isSidechain } = JSON.parse(lines[i]!) as { type?: string; uuid?: string; message?: { content?: unknown }; payload?: { type?: string; id?: string; role?: string; content?: unknown }; isSidechain?: boolean };
      const claude = type === "assistant" && isSidechain !== true;
      const codex = type === "response_item" && payload?.type === "message" && payload.role === "assistant";
      const [id, content, kind] = claude ? [uuid, message?.content, "text"] : codex ? [payload.id, payload.content, "output_text"] : [];
      const texts = (Array.isArray(content) ? (content as { type?: string; text?: string }[]) : []).flatMap((b) => (b?.type === kind && b.text ? [b.text] : []));
      if (id && texts.length) return await sha256(`${id}\n${texts.length - 1}\n${texts.at(-1)}`);
    } catch {
      // Not a line of the agent's.
    }
  }
  return undefined;
};
