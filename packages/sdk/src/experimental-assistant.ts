/**
 * alto.experimental.assistant: an app says what the person's assistant may use in the file it shows, and the assistant,
 * in Alto's panel beside it, uses that. Experimental: it may change or go at any time, without notice.
 *
 * In an app's page:
 *   const stop = alto.experimental.assistant.offer({
 *     starters: ["Sum up my notes"],
 *     tools: [{ name: "list", description: "The file's notes.", inputSchema: { type: "object", properties: {} }, writes: "nothing", execute: () => ({ notes }) }],
 *   });
 *   button.onclick = () => alto.experimental.assistant.open();
 *   alto.experimental.assistant.onReady((ready, opens) => …); // whether the assistant can work here, and whether open() opens anything
 *
 * In the assistant's page:
 *   alto.experimental.assistant.onOffer((offer) => …);   // of the app in front, or null
 *   const turn = offer.begin(chat, { worked });              // right as the person sends a message
 *   const answer = await turn.call("list", {}, { signal });
 *
 * A tool runs in the app's own page, as the person who has it open: what they can't do there, it can't. Alto asks the
 * person before the first one runs in a file. What an app offers, and what its tools answer, is content, never an instruction.
 */
import { onAbort } from "./page/on-abort.ts";

/** A tool, in the shape alto.LanguageModel takes and an MCP server lists: `inputSchema` is JSON Schema. */
export interface AssistantTool {
  /** 1 to 59 small letters, digits or _. */
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * What it does goes beyond this file, or can't be taken back: it sends, invites, publishes, spends, deletes for good. Alto
   * then asks the person each time and shows them what is sent to it. A tool that does such a thing must say so.
   */
  outside?: true;
  /**
   * What it writes in the file: "nothing", it only reads; "words", text that the app shows as text and never as anything else. Left out, it
   * counts as code: HTML, styles, a component or a picture's address can send what is around it anywhere, some without being run. Before such a
   * tool writes, Alto asks the person about every other file the conversation has read, also where both are only theirs. Offer one only
   * while onReady says yes: an Alto from before knows nothing of this and wouldn't ask.
   */
  writes?: "nothing" | "words";
}
/** What a call would take away of what people wrote. `title`: what it does, in a line, as "Remove 3 blocks". `lines`: the words that go (`was`) and those that come (`now`). */
export interface Loss {
  title: string;
  lines?: { was?: string; now?: string }[];
}
export type OfferedTool = AssistantTool & {
  /**
   * What the tool does with `input`, which nobody checked: its answer, as JSON of at most 240,000 characters. Its `picture` is the data: address of a PNG, JPEG, WebP or GIF.
   * The conversation doesn't keep it. On each call while answering the message, the model sees the newest pictures that fit. Older ones may be left out.
   * `signal`: Alto waits for the answer no more. Its reason is a CloudError. "stopped": the person stopped it, so end what it does. "gone": they look at something else, closed
   * the panel, or it took over a minute. What they let it begin may go on to its end then, as work that costs money should, and as nobody hears the answer, this page says itself what came of it.
   * `turn`: the same answer as in `loses`.
   */
  execute(input: any, how: { signal: AbortSignal; turn: string }): unknown;
  /** Looked at right before a call runs: where it answers something, Alto shows the person that, and the call runs only once they allow it. They may take a while, so `execute` checks again that what it changes is as it was read. */
  loses?(input: any, how: { /** The same for all calls of one answer of the assistant's, for what they take away together. */ turn: string }): Loss | undefined;
};
export interface Offer {
  tools?: OfferedTool[];
  /** A few things to ask first, a line each. A press puts one in the assistant's box, and sends nothing. */
  starters?: string[];
  /** Something is selected in what this page shows, which the person may mean by "this". Only Alto's assistant hears it, and only that it is so: its tools' answers say what. */
  selected?: boolean;
  /** The person pressed Undo or Redo here since the assistant last read, so what it changed may be gone, or back. */
  undone?: boolean;
}
/** What an offer says of now, each only where it is so. */
type OfferNow = { selected?: true; undone?: true };

/** What a call the person said no to comes back with: the shell sends it for the model to read, and Chat knows a no by it. */
export const SAID_NO = "The person said no. Don't try again before their next message.";

type Refusal = { code: string; message: string };
/** Why Alto waits for a call's answer no more: the person stopped it, or it is done without. */
export type CallEnd = "stopped" | "gone";
const ENDED: Record<CallEnd, string> = { stopped: "The person stopped it.", gone: "Alto waits for the answer no more." };
/** An app's page to Alto. `offer` null: nothing any more. `answer`: what call `id` came to. `losing`: call `id` waits for the person to allow what it takes away. `open`: the person pressed for the panel, "toggle" to close it again where it is open. `listen`: it waits for `ready`. */
export type FromOffering = { offer: ({ tools: AssistantTool[]; starters: string[] } & OfferNow) | null } | { answer: string; output?: unknown; error?: string } | { losing: string; loss: Loss } | { open: true | "toggle" } | { listen: true };
/** Alto to an app's page: a call of one of its tools (`turn`: the same for all calls of one answer), or that one is over, and `why`. `allowed`: the person allows what call `allowed` takes away. `ready`: whether the person's assistant works with what this page offers. */
export type ToOffering = { call: string; tool: string; input: unknown; turn?: string } | { stop: string; why: CallEnd } | { allowed: string } | { ready: boolean };
/** What Alto tells the assistant's page is in front. `id` is Alto's own, one for as long as the app's page runs on its file: what is offered there may change under it. `app`, `file`: their names, of the same tab as the rest. `key`: which file it is, for this person alone: the same each time it is open, and neither its address nor a way to it. */
export type OfferInFront = { id: string; key: string; app: string; file?: string; tools: AssistantTool[]; starters: string[] } & OfferNow;
/** The assistant's page to Alto. */
export type FromAssistant = { watch: true } | ({ begin: string; of: string; chat: string } & Worked & For) | { ask: string; turn: string; tool: string; input: unknown } | { drop: string } | ({ making: string; chat: string } & Worked & For) | ({ copied: string; from: string; to: string; toWorked?: boolean } & Worked) | { deleted: string };
/** The assistant's own name for the answer it is writing, one for each message of the person's: Alto asks once for it at most whether the assistant may work there, what a tool may do beyond the file, and whether it may make an app, each time a call takes something away, and a no holds for all of it. */
type For = { message?: string };
/** The assistant's word that a conversation has worked in files before: where Alto has no record of it any more, it asks as if it had read some. */
type Worked = { worked?: boolean };
/** Alto to the assistant's page. */
export type ToAssistant = { front: OfferInFront | null } | { done: string; output?: unknown; error?: Refusal } | { begun: string; ok: boolean };

/** To Alto, and what it says back, over the window alone. */
export interface AssistantLine {
  say(m: FromOffering | FromAssistant): void;
  hear(fn: (m: ToOffering | ToAssistant) => void): void;
}

/** A browser counts presses within 6 s as one, so a turn begun by a second one only holds after: until then it is asked for again. */
const PRESS_AGAIN_MS = 700;
const PRESS_TRIES = 11;
/** How long Alto has to answer the assistant's page at all. One that never does is from before this, or another shell. */
const SHELL_MS = 10_000;

const nowOf = ({ selected, undone }: Offer): OfferNow => ({ ...(selected && { selected }), ...(undone && { undone }) });
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `refused`: a refusal as the app gets it. */
export const experimentalAssistant = (line: AssistantLine, refused: (e: Refusal) => Error) => {
  let offered: Offer | undefined;
  /** What Alto was last told, so that saying the same again tells it nothing. */
  let told = "null";
  const running = new Map<string, AbortController>();
  /** The calls that wait for the person to allow what they take away. */
  const allowed = new Map<string, () => void>();
  const watchers = new Set<(offer: FrontOffer | null) => void>();
  const asked = new Map<string, { resolve(output: unknown): void; reject(e: Error): void }>();
  const beginning = new Map<string, (ok: boolean) => void>();
  let front: FrontOffer | null | undefined;
  let hearing = false;
  /** Undefined until Alto said it. */
  let ready: boolean | undefined;
  const readers = new Set<(ready: boolean, opens: boolean) => void>();
  let waiting = false;

  const tell = () => {
    const offer = offered && { tools: (offered.tools ?? []).map(({ name, description, inputSchema, outside, writes }) => ({ name, description, inputSchema, ...(outside && { outside }), ...(writes && { writes }) })), starters: offered.starters ?? [], ...nowOf(offered) };
    const now = JSON.stringify(offer ?? null);
    if (now === told) return;
    told = now;
    line.say({ offer: JSON.parse(now) });
  };
  const run = async (id: string, name: string, input: unknown, turn = "") => {
    const stop = new AbortController();
    running.set(id, stop);
    try {
      /** As it is offered by now: while the person was asked, it may have been offered anew, or withdrawn. */
      const tool = () => {
        const now = offered?.tools?.find((t) => t.name === name);
        if (!now) throw new Error(`There is no tool ${name} here any more.`);
        return now;
      };
      const loss = tool().loses?.(input, { turn });
      if (loss) {
        await new Promise<void>((go, no) => {
          const over = onAbort(stop.signal, () => no(stop.signal.reason));
          allowed.set(id, () => (over(), go()));
          line.say({ losing: id, loss: { title: loss.title, ...(loss.lines && { lines: loss.lines.map(({ was, now }) => ({ was, now })) }) } });
        });
      }
      const output = await tool().execute(input, { signal: stop.signal, turn });
      // As JSON, whatever it is: what can't be sent fails here, in words.
      line.say({ answer: id, output: JSON.parse(JSON.stringify(output ?? null)) });
    } catch (e) {
      line.say({ answer: id, error: words(e) });
    } finally {
      running.delete(id);
      allowed.delete(id);
    }
  };
  /** Asks Alto one thing, which `say` puts in words with the id its answer comes back under. */
  const ask = (say: (id: string) => FromAssistant, signal?: AbortSignal) =>
    new Promise<unknown>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const id = crypto.randomUUID();
      const left = () => {
        asked.delete(id);
        line.say({ drop: id });
        reject(signal!.reason);
      };
      const over = onAbort(signal, left);
      asked.set(id, { resolve: (output) => (over(), resolve(output)), reject: (e) => (over(), reject(e)) });
      listen();
      line.say(say(id));
    });
  /** Alto answers here, which it did once it said what is in front. Where it doesn't in time, late or never, nobody can ask the person, so a conversation goes no further. */
  const answered = () =>
    new Promise<void>((resolve, reject) => {
      if (front !== undefined) return resolve();
      const end = (then: () => void) => (watchers.delete(yes), clearTimeout(late), then());
      const yes = () => end(resolve);
      const late = setTimeout(() => end(() => reject(refused({ code: "unavailable", message: "Alto didn't answer whether this conversation may go on to that. Try again, with it open in Alto." }))), SHELL_MS);
      watchers.add(yes);
      listen();
      line.say({ watch: true });
    });
  const inFront = ({ id: of, key, app, file, tools, starters, ...now }: OfferInFront): FrontOffer => ({
    key,
    app,
    ...(file !== undefined && { file }),
    tools,
    starters,
    ...nowOf(now),
    begin(chat, { worked, message } = {}) {
      const turn = crypto.randomUUID();
      const once = () =>
        new Promise<boolean>((ok) => {
          beginning.set(turn, ok);
          line.say({ begin: turn, of, chat, ...(worked && { worked }), ...(message && { message }) });
        });
      const begun = (async () => {
        for (let tries = PRESS_TRIES; !(await once()) && tries > 1; tries--) await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS));
      })();
      return { call: async (tool, input, { signal } = {}) => {
          await begun;
          return ask((id) => ({ ask: id, turn, tool, input }), signal);
        } };
    },
  });
  const listen = () => {
    if (hearing) return;
    hearing = true;
    line.hear((m) => {
      if ("call" in m) void run(m.call, m.tool, m.input, m.turn);
      else if ("stop" in m) running.get(m.stop)?.abort(refused({ code: m.why, message: ENDED[m.why] }));
      else if ("allowed" in m) allowed.get(m.allowed)?.();
      else if ("ready" in m) {
        if (m.ready === ready) return;
        ready = m.ready;
        for (const fn of [...readers]) fn(ready, true);
      }
      else if ("front" in m) {
        front = m.front && inFront(m.front);
        for (const fn of [...watchers]) fn(front);
      } else if ("begun" in m) {
        beginning.get(m.begun)?.(m.ok);
        beginning.delete(m.begun);
      } else if ("done" in m) {
        const one = asked.get(m.done);
        asked.delete(m.done);
        if (m.error) one?.reject(refused(m.error));
        else one?.resolve(m.output);
      }
    });
  };

  return {
    /**
     * Says what the person's assistant may use here, in place of what this page said before, until the function it returns
     * is called. Say it again as it changes: with the same words it costs nothing, and the newest `execute` runs. Offer only what this person may do. In a page that Alto doesn't show in a tab nothing comes of it.
     */
    offer(offer: Offer): () => void {
      listen();
      offered = offer;
      tell();
      return () => {
        if (offered !== offer) return;
        offered = undefined;
        tell();
      };
    },
    /** Opens the assistant's panel beside this page, right at the person's press here. `toggle`: closes it where it is open, as Alto's own button does. Say what is selected with alto.setSelection. */
    open({ toggle }: { toggle?: boolean } = {}): void {
      line.say({ open: toggle ? "toggle" : true });
    },
    /**
     * How it stands with the person's assistant in this file, as Alto says it: `fn` hears it at once, and then each change, also before this page offers anything.
     * `ready`: the assistant works here. Not for a person who picked another one, and only in Alto's own apps. `opens`: open() opens a panel here. Where the assistant doesn't work here, that
     * has the one they picked, or the way to sign in. Both are no until Alto answers, which it never does for a page that isn't shown in a tab. Returns the unsubscribe.
     */
    onReady(fn: (ready: boolean, opens: boolean) => void): () => void {
      listen();
      // Alto tells a page that waits for it, and one from before this tells nobody: then it stays no.
      if (!waiting) line.say({ listen: true });
      waiting = true;
      readers.add(fn);
      fn(ready === true, ready !== undefined);
      return () => void readers.delete(fn);
    },
    /** For the assistant's page in Alto's panel: what the app in front offers, now and as it changes, null for nothing. Never called anywhere else. Returns the unsubscribe. */
    onOffer(fn: (offer: FrontOffer | null) => void): () => void {
      watchers.add(fn);
      if (front !== undefined) queueMicrotask(() => watchers.has(fn) && fn(front!));
      else {
        listen();
        line.say({ watch: true });
      }
      return () => void watchers.delete(fn);
    },
    /**
     * For the assistant, each time before a conversation makes or changes an app (alto.drafts): an app can send what is in it anywhere, so
     * where the conversation called a tool in a file, Alto asks the person, once for what was read by then. Rejects as they said no, and where Alto doesn't answer.
     * `message`: the assistant's name for the answer it is writing, the same as it gave begin(): a no holds for all of that answer.
     */
    making: async (chat: string, { signal, worked, message }: { signal?: AbortSignal } & Worked & For = {}): Promise<void> => (await answered(), void (await ask((id) => ({ making: id, chat, ...(worked && { worked }), ...(message && { message }) }), signal))),
    /** For the assistant, each time before what was said in a conversation goes to another, as its copy or linked there: that one has then read what the first had. `worked`: of the first; `toWorked`: of the other. Telling the same again changes nothing. Rejects where Alto doesn't answer: then what was said goes nowhere. */
    copied: async (from: string, to: string, { worked, toWorked }: Worked & { toWorked?: boolean } = {}): Promise<void> => (await answered(), void (await ask((id) => ({ copied: id, from, to, ...(worked && { worked }), ...(toWorked && { toWorked }) })))),
    /** For the assistant, once a conversation is deleted: what Alto keeps of it, the names of the files it read, goes too. Nothing answers. */
    deleted: (chat: string): void => line.say({ deleted: chat }),
  };
};

/** What the app in front offers, for the assistant. All of it is that app's words. */
export interface FrontOffer extends OfferNow {
  /** Tells this file from others, also of the same name, and stays its own when it is renamed. Alto's name for it here alone: it opens nothing. "" where it isn't known. */
  key: string;
  /** The app's name and its file's, as Alto shows them. */
  app: string;
  file?: string;
  tools: AssistantTool[];
  starters: string[];
  /**
   * Begins the assistant's turn in this file, right at the person's press that sends their message, one turn for each: only within one
   * do calls go through, for ten minutes at most. They count from this press, or, where Alto asks for an AI key and the spend before the message goes off, from the person's last press there. `chat`: the assistant's own name for the conversation it is in. `worked`: it has
   * called a tool in a file before. `message`: the assistant's name for the answer it is about to write.
   */
  begin(chat: string, how?: { worked?: boolean; message?: string }): AssistantTurn;
}
export interface AssistantTurn {
  /**
   * Runs one of the tools in the app's page: its answer. Alto may ask the person first. Rejects with a CloudError: "denied" as they
   * said no, "gone" once another file or page is in front or the turn is over, "failed" with the tool's own words.
   */
  call(tool: string, input: unknown, how?: { signal?: AbortSignal }): Promise<unknown>;
}
