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
import type { AssistantTool, FromAssistant, FromOffering, ToAssistant, ToOffering } from "../../../../../packages/sdk/src/experimental-assistant";
import type { InstalledApp } from "../../apps/records/model";
import type { LiveFile } from "../../files/livefile/records";
import { loadRoles, onRolesChanged } from "../../account/roles-account";
import { pushLog } from "../../lib/logs";
import { TELLS_PRESS, type Press } from "../../lib/first-open";
import { plainName } from "../../lib/shown-name";
import { plainly } from "../../lib/plainly";
import { OWN_ASSISTANT, isAltoApp } from "../../../../../packages/app-bundle/src/app-roles";
import { isUnread, loadAccount } from "../../account/session";
import type { Front } from "./assistant";
import { CANT_CHECK, mayMake, mayWorkIn, noteCopy } from "./file-access";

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
const ERROR_MAX = 2_000;
/** How long a tool may take, once it runs. */
const CALL_MS = 60_000;
/** How long after the person's press the assistant may work, and how many calls it may make. */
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

/** What the app of a tab offers now. */
export interface AppOffer {
  /** The shell's own name for it: one for as long as this page of the app runs on this file. */
  id: string;
  app: InstalledApp;
  file?: LiveFile;
  tools: AssistantTool[];
  starters: string[];
  call(tool: string, input: unknown, signal: AbortSignal): Promise<unknown>;
}

const deep = (v: unknown, left: number): boolean => typeof v === "object" && v !== null && (left === 0 || Object.values(v).some((x) => deep(x, left - 1)));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What an app offers, with nothing in it but what the assistant is told; throws, in words for the app's log. */
function readOffer(v: unknown): Pick<AppOffer, "tools" | "starters"> {
  if (!isObject(v) || !Array.isArray(v.tools) || !Array.isArray(v.starters)) throw new Error("offer takes { tools, starters }.");
  if (v.tools.length > TOOLS_MAX) throw new Error(`An app offers at most ${TOOLS_MAX} tools.`);
  const tools = v.tools.map((t: unknown) => {
    if (!isObject(t) || typeof t.name !== "string" || !/^[a-z0-9_]{1,59}$/.test(t.name) || typeof t.description !== "string" || !isObject(t.inputSchema)) throw new Error("A tool has a name (1 to 59 small letters, digits or _), a description and an inputSchema.");
    if (deep(t.inputSchema, DEPTH_MAX)) throw new Error("A tool's inputSchema is nested too deep.");
    return { name: t.name, description: plainly(t.description), inputSchema: t.inputSchema, ...(t.outside === true && { outside: true as const }) };
  });
  if (new Set(tools.map((t) => t.name)).size < tools.length) throw new Error("Two tools have the same name.");
  if (v.starters.length > STARTERS_MAX || v.starters.some((s) => typeof s !== "string" || !s.trim() || s.length > STARTER_MAX)) throw new Error(`starters are at most ${STARTERS_MAX} lines of up to ${STARTER_MAX} characters.`);
  const offer = { tools, starters: v.starters.map((s: string) => plainName(s, STARTER_MAX)) };
  if (JSON.stringify(offer).length > OFFER_MAX) throw new Error(`An offer is at most ${OFFER_MAX.toLocaleString("en-US")} characters.`);
  return offer;
}

/** The offers of the page in one tab's frame. `tell` hears what it offers now, null for nothing; `open`: the person pressed there for the panel. */
export function frameOffers({ app, file, started, post, tell, open }: { app(): Promise<InstalledApp>; file?: LiveFile; started(): Promise<void>; post(m: { type: string } & ToOffering): void; tell(offer: AppOffer | null): void; open(): void }) {
  let id = crypto.randomUUID();
  /** Counts the page's words, as each waits for the app's record. */
  let turn = 0;
  const running = new Map<string, { done(output: unknown): void; fail(e: Error): void }>();
  let last: Promise<unknown> = Promise.resolve();
  let readAt = -Infinity;

  const one = (tool: string, input: unknown, signal: AbortSignal) =>
    new Promise<unknown>((resolve, reject) => {
      if (signal.aborted) return reject(GONE());
      const call = crypto.randomUUID();
      const end = (then: () => void) => {
        if (!running.delete(call)) return;
        clearTimeout(late);
        signal.removeEventListener("abort", stop);
        then();
      };
      const giveUp = (e: Error) => end(() => (post({ type: "alto:experimental-assistant", stop: call }), reject(e)));
      const stop = () => giveUp(GONE());
      const late = setTimeout(() => giveUp(new OfferError("failed", "The app took too long to answer. What it was asked to do may still have happened.")), CALL_MS);
      running.set(call, { done: (output) => end(() => resolve(output)), fail: (e) => end(() => reject(e)) });
      signal.addEventListener("abort", stop);
      post({ type: "alto:experimental-assistant", call, tool, input });
    });
  /** What this page said is over, with what runs in it. */
  const newPage = () => {
    turn++;
    id = crypto.randomUUID();
    tell(null);
    for (const { fail } of [...running.values()]) fail(GONE());
  };
  return {
    async hear(m: Partial<Record<"offer" | "answer" | "output" | "error" | "open", unknown>> | FromOffering) {
      if ("open" in m) return open();
      if ("answer" in m) {
        const call = typeof m.answer === "string" ? running.get(m.answer) : undefined;
        if (!call) return;
        if (typeof m.error === "string") return call.fail(new OfferError("failed", m.error.slice(0, ERROR_MAX) || "It didn't work."));
        if ((JSON.stringify(m.output ?? null)).length > OUTPUT_MAX) return call.fail(new OfferError("failed", `That is over ${OUTPUT_MAX.toLocaleString("en-US")} characters. Ask for less.`));
        return call.done(m.output ?? null);
      }
      if (!("offer" in m)) return;
      const mine = ++turn;
      if (m.offer === null) return tell(null);
      await started();
      await new Promise((done) => setTimeout(done, Math.max(0, readAt + OFFER_MS - performance.now())));
      if (mine !== turn) return;
      readAt = performance.now();
      const by = await app();
      if (mine !== turn) return;
      try {
        const offer = readOffer(m.offer);
        // One at a time: a tool may change what the next one reads.
        const call = (tool: string, input: unknown, signal: AbortSignal) => {
          const next = last.then(() => one(tool, input, signal));
          last = next.catch(() => {});
          return next;
        };
        tell({ id, app: by, ...(file && { file }), ...offer, call });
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
  /** A question was asked in it: one for each press. */
  asked?: true;
  /** And the person said no: nothing more until their next message. */
  no?: true;
}
const begun = new WeakSet<Press>();

/**
 * The assistant's page in the panel: what `front` has it offered, and its calls. Everything ends as another tab comes in
 * front, and as the panel closes. Only Alto's own Chat is offered anything: whatever it reads in a file goes to it, and
 * another's is somebody else's. And only what Alto's own apps offer: what an app says of its tools is read by the model
 * before the person said anything, so another maker's waits until that comes after their yes. Without `front`, in a tab of
 * its own, it only asks about what a conversation goes on to.
 */
export function frameUses(front: Front | undefined, app: InstalledApp, post: (m: { type: string } & ToAssistant) => void) {
  const calls = new Map<string, { of: string; stop: AbortController }>();
  const others = new Set<AbortController>();
  /** The one that goes, by the page's name for it: a new one ends it. Pending until it is known whether the person pressed. */
  let turn: { id: string; now: Promise<Turn | undefined> } | undefined;
  let watching = false;
  let on = false;
  let sent: string | undefined;
  const say = (m: ToAssistant) => post({ type: "alto:experimental-assistant", ...m });
  // And only where the browser says of a message whether the person just pressed in its frame (Safari and Firefox don't):
  // a turn begins by such a press alone, and with the panel beside a tab nothing else tells whose a press was.
  const now = () => {
    const offer = on && TELLS_PRESS ? front?.get().offer : undefined;
    return offer && isAltoApp(offer.app.bundleId) ? offer : null;
  };
  const look = () => {
    const offer = now();
    for (const { of, stop } of calls.values()) if (of !== offer?.id) stop.abort();
    if (!watching) return;
    // The names are of the same tab as the tools, in one message (assistant.ts useGlance).
    const names = front?.get().context;
    const told = offer && { id: offer.id, app: names?.app.name ?? plainName(offer.app.name, 200), ...(names?.file && { file: names.file.name }), tools: offer.tools, starters: offer.starters };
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
  const begin = async (of: string, chat: string, worked: boolean, pressed: Promise<Press | undefined>): Promise<Turn | undefined> => {
    const press = await pressed;
    if (!press || begun.has(press) || performance.now() - press.last > PRESS_MS) return undefined;
    begun.add(press);
    return { offer: of, chat, ...(worked && { worked }), until: performance.now() + TURN_MS, calls: 0 };
  };
  /** Whether the assistant works in files for this person at all. Where it doesn't, no conversation of theirs has read one. Throws while that can't be told. */
  const worksInFiles = async (): Promise<boolean> => {
    const account = await loadAccount();
    if (isUnread(account)) throw new Error("unread");
    if (account.status !== "signed-in") return false;
    const roles = await loadRoles();
    if (!roles) throw new Error("unread");
    return roles.files === true;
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
      const output = await offer.call(what.name, input, stop.signal);
      if (!here()) throw GONE();
      say({ done: id, output });
    } catch (e) {
      say({ done: id, error: e instanceof OfferError ? { code: e.code, message: e.message } : { code: "failed", message: "It didn't work." } });
    } finally {
      calls.delete(id);
    }
  };
  /** What a conversation goes on to: `does` answers why not. */
  const other = async (id: string, does: (signal: AbortSignal) => Promise<string | undefined>) => {
    const stop = new AbortController();
    others.add(stop);
    const no = app.bundleId === OWN_ASSISTANT ? await worksInFiles().then((works) => (works ? does(stop.signal) : undefined)).catch(() => CANT_CHECK) : CANT_CHECK;
    others.delete(stop);
    say(no ? { done: id, error: { code: "denied", message: no } } : { done: id });
  };
  return {
    hear(m: Partial<Record<"making" | "copied" | "from" | "to" | "watch" | "begin" | "of" | "chat" | "worked" | "ask" | "turn" | "tool" | "input" | "drop", unknown>> | FromAssistant, press: Promise<Press | undefined>) {
      if ("watch" in m) {
        watching = true;
        sent = undefined;
        // At once, before the switch is read: the page waits for this to know that Alto answers it at all.
        look();
        void readSwitch();
      } else if ("drop" in m) calls.get(String(m.drop))?.stop.abort();
      else if ("begin" in m && typeof m.begin === "string") {
        const id = m.begin;
        const now = begin(String(m.of), String(m.chat).slice(0, 100), m.worked === true, press);
        turn = { id, now };
        void now.then((t) => say({ begun: id, ok: !!t }));
      }
      else if ("making" in m && typeof m.making === "string") void other(m.making, (signal) => mayMake(String(m.chat), m.worked === true, signal));
      else if ("copied" in m && typeof m.copied === "string") void other(m.copied, () => noteCopy(String(m.from), String(m.to), m.worked === true));
      else if ("ask" in m && typeof m.ask === "string" && !calls.has(m.ask)) void call(m.ask, m.turn, m.tool, m.input);
    },
    end() {
      turn = undefined;
      for (const off of offs) off?.();
      for (const { stop } of calls.values()) stop.abort();
      for (const stop of others) stop.abort();
    },
  };
}
