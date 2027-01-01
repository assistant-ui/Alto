// alto.experimental.assistant (packages/sdk/src/experimental-assistant.ts) as the shell answers it: the app of a tab says what the person's
// assistant may use in the file it shows, and the assistant's page in the panel uses it. Both speak over the window
// (runtime/sandbox/sandbox.ts alto:experimental-assistant), each only with the shell, which knows by the frame who it is:
// no message says whose offer it is, or for which file.
//
// A tool runs in the page of the app that offers it, as the person who has it open there. No host is called and no key
// is made for it, so an assistant does no more in a file than its person may. Whether it may work there at all is
// the person's answer (file-access.ts), looked at before every call.
//
// What an app offers and what its tools answer is that app's words, or those of whoever wrote in the file: the shell
// passes them on and acts on none of it.
import type { AssistantTool, CallEnd, FromAssistant, FromOffering, ToAssistant, ToOffering } from "../../../../../packages/sdk/src/experimental-assistant";
import type { InstalledApp } from "../../apps/records/model";
import type { LiveFile } from "../../files/livefile/records";
import { loadRoles, onRolesChanged } from "../../account/roles-account";
import { pushLog } from "../../runtime/sandbox/logs";
import { takeForTurn, type Press, type TurnPress } from "../../runtime/permissions/first-open";
import { sha256Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { plainName } from "../../../../../packages/protocol/src/shown-name";
import { cut } from "../../../../../packages/protocol/src/cut";
import { plainly } from "../../lib/plainly";
import { OWN_ASSISTANT, isAltoApp } from "../../../../../packages/app-bundle/src/app-roles";
import { loadAccount, personNow } from "../../account/session";
import { assistantRole, type Front } from "./assistant";
import { CANT_CHECK, mayLose, mayMake, mayWorkIn, noteCopy, noteDeleted, type ShownLoss } from "./file-access";

const TOOLS_MAX = 16;
/** How deep a schema goes. */
const DEPTH_MAX = 12;
/** An offer is read once in this time at most, the last one then. */
const OFFER_MS = 1_000;
const STARTERS_MAX = 4;
const STARTER_MAX = 80;
/** All of an offer, as JSON, in characters. */
const OFFER_MAX = 64_000;
const INPUT_MAX = 256_000;
const OUTPUT_MAX = 240_000;
/** Room for a refusal with what is there now. */
const ERROR_MAX = 12_000;
/** The most the person is shown of what a call would take away, in characters. */
const LOSS_MAX = 20_000;
/** How long a tool may take, once it runs. */
const CALL_MS = 60_000;
/** How long after the person's press the assistant may work (their last one for the message: `answered` in frameUses), and how many calls it may make. */
const TURN_MS = 10 * 60_000;
const TURN_CALLS = 50;
/** How long after a press a turn may still begin by it. */
const PRESS_MS = 10_000;

/** A call that came to nothing, as the assistant hears it. */
export class OfferError extends Error {
  constructor(
    readonly code: "denied" | "gone" | "failed" | "bad-request",
    message: string,
  ) {
    super(message);
  }
}
const GONE = () => new OfferError("gone", "The person has something else in front now, so nothing more can be done there. What was under way may have happened: it isn't known.");

/** What a call's signal aborts with as the person stops it: the app is told (CallEnd). Anything else is that nobody waits for it here any more. */
const STOPPED = "stopped" satisfies CallEnd;

/** What the app of a tab offers now. */
export interface AppOffer {
  /** The shell's own name for it: one for as long as this page of the app runs on this file. */
  id: string;
  /** Which file it is, for the assistant (fileKey). */
  key: string;
  app: InstalledApp;
  file?: LiveFile;
  tools: AssistantTool[];
  starters: string[];
  /** Whether something is selected there, and whether the person took back what the assistant did: only that it is so. */
  selected?: true;
  undone?: true;
  /** `turn`: the answer it is for. `may`: asked where the app says that this call would take away what people wrote; it answers why not. */
  call(tool: string, input: unknown, turn: string, signal: AbortSignal, may: (loss: ShownLoss) => Promise<string | undefined>): Promise<unknown>;
}

const deep = (v: unknown, left: number): boolean => typeof v === "object" && v !== null && (left === 0 || Object.values(v).some((x) => deep(x, left - 1)));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What an app offers, with nothing in it but what the assistant is told; throws, in words for the app's log. */
function readOffer(v: unknown): Pick<AppOffer, "tools" | "starters" | "selected" | "undone"> {
  if (!isObject(v) || !Array.isArray(v.tools) || !Array.isArray(v.starters)) throw new Error("offer takes { tools, starters }.");
  if (v.tools.length > TOOLS_MAX) throw new Error(`An app offers at most ${TOOLS_MAX} tools.`);
  const tools = v.tools.map((t: unknown) => {
    if (!isObject(t) || typeof t.name !== "string" || !/^[a-z0-9_]{1,59}$/.test(t.name) || typeof t.description !== "string" || !isObject(t.inputSchema)) throw new Error("A tool has a name (1 to 59 small letters, digits or _), a description and an inputSchema.");
    if (deep(t.inputSchema, DEPTH_MAX)) throw new Error("A tool's inputSchema is nested too deep.");
    // Each thing a tool says of itself, so that one the shell doesn't read here can't be added unseen.
    return {
      name: t.name,
      description: plainly(t.description),
      inputSchema: t.inputSchema,
      outside: t.outside === true ? (true as const) : undefined,
      writes: t.writes === "nothing" || t.writes === "words" ? (t.writes as "nothing" | "words") : undefined,
    } satisfies Record<keyof AssistantTool, unknown>;
  });
  if (new Set(tools.map((t) => t.name)).size < tools.length) throw new Error("Two tools have the same name.");
  if (v.starters.length > STARTERS_MAX || v.starters.some((s) => typeof s !== "string" || !s.trim() || s.length > STARTER_MAX)) throw new Error(`starters are at most ${STARTERS_MAX} lines of up to ${STARTER_MAX} characters.`);
  const offer = { tools, starters: v.starters.map((s: string) => plainName(s, STARTER_MAX)), ...(v.selected === true && { selected: true as const }), ...(v.undone === true && { undone: true as const }) };
  if (JSON.stringify(offer).length > OFFER_MAX) throw new Error(`An offer is at most ${OFFER_MAX.toLocaleString("en-US")} characters.`);
  return offer;
}

/** What an app says a call would take away, as the person is shown it: with what the eye can't see, cut where it is too much for one question. */
function readLoss(v: unknown): ShownLoss {
  const { title, lines } = isObject(v) ? v : {};
  let room = LOSS_MAX;
  const said = (words: unknown) => {
    if (typeof words !== "string" || !words || room <= 0) return undefined;
    const all = plainly(words);
    const shown = cut(all, room);
    room -= all.length;
    return room < 0 ? `${shown}…` : all;
  };
  const all = Array.isArray(lines) ? lines.filter(isObject) : [];
  const shown = all.flatMap((line) => (room > 0 ? [{ was: said(line.was), now: said(line.now) }] : []));
  return { title: plainName(typeof title === "string" ? title : "", 200) || "Take away what is written there", lines: shown, ...(room < 0 && { more: true }) };
}

/**
 * What the assistant tells `file` by, or the app where it shows none: the same on each device and day, another for each person, and
 * nothing that names or opens the file. "" with nobody signed in, who has no assistant, and for a file that began in its page and isn't
 * made yet, as it is told by its address from then on.
 */
async function fileKey(app: InstalledApp, file: LiveFile | undefined): Promise<string> {
  const account = await loadAccount();
  if (account.status !== "signed-in" || (file?.unmade && !file.actor)) return "";
  const which = file ? (file.actor ?? `device:${file.id}`) : app.bundleId;
  return (await sha256Hex(new TextEncoder().encode(`alto:assistant-file\n${account.user.id}\n${which}`))).slice(0, 32);
}

/** The offers of the page in one tab's frame, until `over`. `tell` hears what it offers now, null for nothing; `open`: the person pressed there for the panel, or (`toggle`) to have it open or closed. */
export function frameOffers({ app, file, started, post, tell, open, over }: { app(): Promise<InstalledApp>; file?: LiveFile; started(): Promise<void>; post(m: { type: string } & ToOffering): void; tell(offer: AppOffer | null): void; open(toggle: boolean): void; over: AbortSignal }) {
  let id = crypto.randomUUID();
  /** Asked for until it is known. */
  let key: string | undefined;
  /** Counts the page's words, as each waits for the app's record. */
  let turn = 0;
  const running = new Map<string, { done(output: unknown): void; fail(e: Error): void; losing(loss: unknown): void }>();
  let last: Promise<unknown> = Promise.resolve();
  let readAt = -Infinity;

  const one = (...[tool, input, turn, signal, may]: Parameters<AppOffer["call"]>) =>
    new Promise<unknown>((resolve, reject) => {
      if (signal.aborted) return reject(GONE());
      const call = crypto.randomUUID();
      const end = (then: () => void) => {
        if (!running.delete(call)) return;
        clearTimeout(late);
        signal.removeEventListener("abort", stop);
        then();
      };
      const giveUp = (e: Error, why: CallEnd = "gone") => end(() => (post({ type: "alto:experimental-assistant", stop: call, why }), reject(e)));
      const stop = () => giveUp(GONE(), signal.reason === STOPPED ? STOPPED : "gone");
      const wait = () => setTimeout(() => giveUp(new OfferError("failed", "The app took too long to answer. What it was asked to do may still have happened.")), CALL_MS);
      let late = wait();
      let asked = false;
      /** The person takes their time over it, and the app then has all of its own. Once for each call. */
      const losing = async (loss: unknown) => {
        if (asked) return;
        asked = true;
        clearTimeout(late);
        const no = await may(readLoss(loss)).catch(() => CANT_CHECK);
        if (!running.has(call)) return;
        if (no) return giveUp(new OfferError("denied", no));
        late = wait();
        post({ type: "alto:experimental-assistant", allowed: call });
      };
      running.set(call, { done: (output) => end(() => resolve(output)), fail: (e) => end(() => reject(e)), losing: (loss) => void losing(loss) });
      signal.addEventListener("abort", stop);
      post({ type: "alto:experimental-assistant", call, tool, input, turn });
    });
  /** What this page said is over, with what runs in it. */
  const newPage = () => {
    turn++;
    id = crypto.randomUUID();
    ready = undefined;
    tell(null);
    for (const { fail } of [...running.values()]) fail(GONE());
  };
  /** What the page was last told: whether the person's assistant works with what it offers. */
  let ready: boolean | undefined;
  let following = false;
  /** Tells one of Alto's own apps, which then needs no assistant of its own: this one opens here, may work in this person's files, and in this one (file-access.ts mayWorkIn). */
  const tellReady = async () => {
    const [by, roles] = await Promise.all([app(), loadRoles()]);
    if (over.aborted || !isAltoApp(by.bundleId)) return;
    const now = !!file && !file.live && roles?.files === true && assistantRole.now()?.did === OWN_ASSISTANT;
    // While the account can't be read, what it said last stands. With nobody signed in, it is no.
    if (now === ready || (!roles && ready !== undefined && personNow() !== null)) return;
    post({ type: "alto:experimental-assistant", ready: (ready = now) });
  };
  /** From when it listens or offers something, as that changes too: in Settings, or on another device. */
  const follow = () => {
    if (following) return void tellReady();
    following = true;
    const offs = [onRolesChanged(() => void tellReady()), assistantRole.subscribe(() => void tellReady())];
    over.addEventListener("abort", () => offs.forEach((off) => off()));
    void tellReady();
  };
  return {
    async hear(m: Partial<Record<"offer" | "answer" | "output" | "error" | "losing" | "loss" | "open" | "listen", unknown>> | FromOffering) {
      if ("open" in m) return open(m.open === "toggle");
      if ("listen" in m) return follow();
      if ("answer" in m) {
        const call = typeof m.answer === "string" ? running.get(m.answer) : undefined;
        if (!call) return;
        if (typeof m.error === "string") return call.fail(new OfferError("failed", m.error.slice(0, ERROR_MAX) || "It didn't work."));
        if ((JSON.stringify(m.output ?? null)).length > OUTPUT_MAX) return call.fail(new OfferError("failed", `That is over ${OUTPUT_MAX.toLocaleString("en-US")} characters. Ask for less.`));
        return call.done(m.output ?? null);
      }
      if ("losing" in m) return typeof m.losing === "string" ? running.get(m.losing)?.losing(m.loss) : undefined;
      if (!("offer" in m)) return;
      const mine = ++turn;
      if (m.offer === null) return tell(null);
      await started();
      await new Promise((done) => setTimeout(done, Math.max(0, readAt + OFFER_MS - performance.now())));
      if (mine !== turn) return;
      readAt = performance.now();
      const by = await app();
      key ||= await fileKey(by, file);
      if (mine !== turn) return;
      try {
        const offer = readOffer(m.offer);
        // One at a time: a tool may change what the next one reads.
        const call: AppOffer["call"] = (...what) => {
          const next = last.then(() => one(...what));
          last = next.catch(() => {});
          return next;
        };
        tell({ id, key, app: by, ...(file && { file }), ...offer, call });
        follow();
      } catch (e) {
        tell(null);
        pushLog(by.id, { level: "warn", text: `alto.experimental.assistant.offer wasn't taken: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() });
      }
    },
    newPage,
  };
}

/** The assistant's turn in one file, from the person's press on. `chat`: the assistant's name for the conversation. */
export interface Turn {
  offer: string;
  chat: string;
  /** The assistant says the conversation has worked in files before. */
  worked?: true;
  until: number;
  calls: number;
  said: Said;
}
/** What the person was asked for one message of theirs (file-access.ts), and what they said. */
export interface Said {
  /** Whether it may work there, what a tool may send out, and whether it may make an app: each was asked, and is once for each message. */
  works?: true;
  sends?: true;
  makes?: true;
  /** And the person said no: nothing more until their next message. */
  no?: true;
  /** They allow all that this message takes away, in the file they were asked about: its offer's id. */
  loses?: string;
}
/** How many messages' answers are remembered: more than a page writes at once. */
const SAID_MAX = 50;

/**
 * The assistant's page in the panel: what `front` has it offered, and its calls. Everything ends as another tab comes in
 * front, and as the panel closes: no call begins then, and of one that runs the app is told that nobody waits for it. Only Alto's own Chat is offered anything: whatever it reads in a file goes to it, and
 * another's is somebody else's. And only what Alto's own apps offer: what an app says of its tools is read by the model
 * before the person said anything, so another maker's waits until that comes after their yes. Without `front`, in a tab of
 * its own, it only asks about what a conversation goes on to.
 */
export function frameUses(front: Front | undefined, app: InstalledApp, post: (m: { type: string } & ToAssistant) => void) {
  const calls = new Map<string, { of: string; stop: AbortController }>();
  /** What a conversation goes on to, by the page's name for the request, as calls are: the person's Stop reaches either. */
  const others = new Map<string, AbortController>();
  /** By the page's name for the answer it writes. Without one each request stands alone. */
  const said = new Map<string, Said>();
  const saidFor = (message: unknown): Said => {
    if (typeof message !== "string" || !message) return {};
    const key = message.slice(0, 100);
    let now = said.get(key);
    if (!now) {
      said.set(key, (now = {}));
      if (said.size > SAID_MAX) said.delete(said.keys().next().value!);
    }
    return now;
  };
  /** The one that goes, by the page's name for it: a new one ends it. Pending until it is known whether the person pressed. */
  let turn: { id: string; now: Promise<Turn | undefined> } | undefined;
  /** The turn whose message waits, by its id, while Alto asks the person for the AI key and what may be spent. */
  let waiting: string | undefined;
  let watching = false;
  let on = false;
  let sent: string | undefined;
  const say = (m: ToAssistant) => post({ type: "alto:experimental-assistant", ...m });
  const now = () => {
    const offer = on ? front?.get().offer : undefined;
    return offer && isAltoApp(offer.app.bundleId) ? offer : null;
  };
  const look = () => {
    const offer = now();
    for (const { of, stop } of calls.values()) if (of !== offer?.id) stop.abort();
    if (!watching) return;
    // The names are of the same tab as the tools, in one message (assistant.ts useGlance).
    const names = front?.get().context;
    const told = offer && { id: offer.id, key: offer.key, app: names?.app.name ?? plainName(offer.app.name, 200), ...(names?.file && { file: names.file.name }), tools: offer.tools, starters: offer.starters, selected: offer.selected, undone: offer.undone };
    const text = JSON.stringify(told);
    if (text === sent) return;
    sent = text;
    say({ front: told });
  };
  /** Off for whom it isn't switched on (workers/cloud/shell-entry.ts rolesRoute): their assistant is offered nothing. */
  const readSwitch = async () => {
    on = app.bundleId === OWN_ASSISTANT && (await loadRoles())?.files === true;
    look();
  };
  const offs = [front?.subscribe(look), onRolesChanged(() => void readSwitch())];
  // A turn begins by one press of the person's in this frame, each press one turn. Where the browser doesn't tell such a press
  // (Safari, Firefox), by one that may well have been here (first-open.ts TurnPress), and only for Alto's own assistant.
  const begin = async (of: string, chat: string, worked: boolean, message: unknown, pressed: Promise<Press | undefined>, loose: Promise<TurnPress | undefined> | undefined): Promise<Turn | undefined> => {
    if (app.bundleId !== OWN_ASSISTANT) return undefined;
    if (!takeForTurn([await pressed, await loose], PRESS_MS)) return undefined;
    return { offer: of, chat, ...(worked && { worked }), until: performance.now() + TURN_MS, calls: 0, said: saidFor(message) };
  };
  const call = async (id: string, by: unknown, tool: unknown, input: unknown) => {
    const stop = new AbortController();
    const offer = now();
    if (offer) calls.set(id, { of: offer.id, stop });
    try {
      const mine = turn?.id === by ? await turn!.now : undefined;
      if (!mine || turn?.id !== by || performance.now() > mine.until) throw new OfferError("gone", "The assistant works in a file only for a few minutes after the person's message. They can send another.");
      const here = () => !stop.signal.aborted && now()?.id === mine.offer;
      if (!offer || !here()) throw GONE();
      const what = offer.tools.find((t) => t.name === tool);
      if (!what) throw new OfferError("bad-request", "There is no such tool here.");
      if ((JSON.stringify(input) ?? "").length > INPUT_MAX) throw new OfferError("bad-request", "That is too much for one call. Do it in parts.");
      if (++mine.calls > TURN_CALLS) throw new OfferError("denied", "That was as many calls as one message gets. The person can send another to go on.");
      const no = await mayWorkIn(offer, mine, what, input, stop.signal);
      // The person may have taken a while: whatever is in front by now is another matter.
      if (!here()) throw GONE();
      if (no) throw new OfferError("denied", no);
      const output = await offer.call(what.name, input, String(by), stop.signal, (loss) => mayLose(offer, mine, loss, stop.signal));
      if (!here()) throw GONE();
      say({ done: id, output });
    } catch (e) {
      say({ done: id, error: e instanceof OfferError ? { code: e.code, message: e.message } : { code: "failed", message: "It didn't work." } });
    } finally {
      calls.delete(id);
    }
  };
  /**
   * What a conversation goes on to: `does` answers why not. The person's account says what each conversation has read, its own steps don't:
   * words come from linked ones and copies too. So it is asked every time, also of somebody whose assistant works in no file, or not any more.
   */
  const other = async (id: string, does: (signal: AbortSignal) => Promise<string | undefined>) => {
    const stop = new AbortController();
    others.set(id, stop);
    const no = app.bundleId === OWN_ASSISTANT ? await does(stop.signal).catch(() => CANT_CHECK) : CANT_CHECK;
    others.delete(id);
    say(no ? { done: id, error: { code: "denied", message: no } } : { done: id });
  };
  return {
    hear(m: Partial<Record<"making" | "copied" | "deleted" | "from" | "to" | "watch" | "begin" | "of" | "chat" | "worked" | "toWorked" | "message" | "ask" | "turn" | "tool" | "input" | "drop", unknown>> | FromAssistant, press: Promise<Press | undefined>, /** For a `begin`, read as it arrived. */ loose?: Promise<TurnPress | undefined>) {
      if ("watch" in m) {
        watching = true;
        sent = undefined;
        // At once, before the switch is read: the page waits for this to know that Alto answers it at all.
        look();
        void readSwitch();
      } else if ("drop" in m) (calls.get(String(m.drop))?.stop ?? others.get(String(m.drop)))?.abort(STOPPED);
      else if ("begin" in m && typeof m.begin === "string") {
        const id = m.begin;
        const now = begin(String(m.of), String(m.chat).slice(0, 100), m.worked === true, m.message, press, loose);
        turn = { id, now };
        void now.then((t) => say({ begun: id, ok: !!t }));
      }
      else if ("making" in m && typeof m.making === "string") void other(m.making, (signal) => mayMake(String(m.chat), m.worked === true, saidFor(m.message), signal));
      else if ("copied" in m && typeof m.copied === "string") void other(m.copied, () => noteCopy(String(m.from), String(m.to), m.worked === true, m.toWorked === true));
      else if ("deleted" in m && typeof m.deleted === "string") {
        if (app.bundleId === OWN_ASSISTANT) void noteDeleted(m.deleted).catch(() => {});
      } else if ("ask" in m && typeof m.ask === "string" && !calls.has(m.ask)) void call(m.ask, m.turn, m.tool, m.input);
    },
    /** Alto asks for the AI key before the message of the turn that just began goes off. */
    waits() {
      waiting = turn?.id;
    },
    /**
     * What Alto asked for it is answered; `last`: nothing more is. Where the person `pressed` for it to go on, the turn's time counts
     * from there, as getting a key can take longer than all of it. Its file stays the one of the press that began it, and one
     * that has called a tool, or that another took the place of, gets nothing.
     */
    async answered(pressed: boolean, last: boolean) {
      const id = waiting;
      if (last || !pressed) waiting = undefined;
      if (!pressed || !id || turn?.id !== id) return;
      const at = performance.now();
      const mine = await turn.now;
      if (mine && turn?.id === id && !mine.calls) mine.until = at + TURN_MS;
    },
    end() {
      turn = undefined;
      for (const off of offs) off?.();
      for (const { stop } of calls.values()) stop.abort();
      for (const stop of others.values()) stop.abort();
    },
  };
}
