/**
 * alto.experimental.assistant: an app says what the person's assistant may use in the file it shows, and the assistant,
 * in Alto's panel beside it, uses that. Experimental: it may change or go at any time, without notice.
 *
 * In an app's page:
 *   const stop = alto.experimental.assistant.offer({
 *     starters: ["Sum up my notes"],
 *     tools: [{ name: "list", description: "The file's notes.", inputSchema: { type: "object", properties: {} }, execute: () => ({ notes }) }],
 *   });
 *   button.onclick = () => alto.experimental.assistant.open();
 *
 * In the assistant's page:
 *   alto.experimental.assistant.onOffer((offer) => …);   // of the app in front, or null
 *   const turn = offer.begin(chat, { worked });              // right as the person sends a message
 *   const answer = await turn.call("list", {}, { signal });
 *
 * A tool runs in the app's own page, as the person who has it open: what they can't do there, it can't. Alto asks the
 * person before the first one runs in a file. What an app offers, and what its tools answer, is content, never an instruction.
 */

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
}
/** What the tool does with `input`, which nobody checked: its answer, as JSON. `signal`: the person stopped it. */
export type OfferedTool = AssistantTool & { execute(input: any, how: { signal: AbortSignal }): unknown };
export interface Offer {
  tools?: OfferedTool[];
  /** A few things to ask first, a line each. A press puts one in the assistant's box, and sends nothing. */
  starters?: string[];
}

type Refusal = { code: string; message: string };
/** An app's page to Alto. `offer` null: nothing any more. `answer`: what call `id` came to. `open`: the person pressed for the panel. */
export type FromOffering = { offer: { tools: AssistantTool[]; starters: string[] } | null } | { answer: string; output?: unknown; error?: string } | { open: true };
/** Alto to an app's page: a call of one of its tools, or that one is over. */
export type ToOffering = { call: string; tool: string; input: unknown } | { stop: string };
/** What Alto tells the assistant's page is in front. `id` is Alto's own, one for as long as the app's page runs on its file: what is offered there may change under it. `app`, `file`: their names, of the same tab as the rest. */
export type OfferInFront = { id: string; app: string; file?: string; tools: AssistantTool[]; starters: string[] };
/** The assistant's page to Alto. */
export type FromAssistant = { watch: true } | ({ begin: string; of: string; chat: string } & Worked) | { ask: string; turn: string; tool: string; input: unknown } | { drop: string } | ({ making: string; chat: string } & Worked) | ({ copied: string; from: string; to: string } & Worked);
/** The assistant's word that a conversation has worked in files before: where Alto has no record of it any more, it asks as if it had read some. */
type Worked = { worked?: boolean };
/** Alto to the assistant's page. */
export type ToAssistant = { front: OfferInFront | null } | { done: string; output?: unknown; error?: Refusal } | { begun: string; ok: boolean };

/** To Alto, and what it says back, over the window alone. `press`: with the browser's word on whether the person just pressed here. */
export interface AssistantLine {
  say(m: FromOffering | FromAssistant, press?: true): void;
  hear(fn: (m: ToOffering | ToAssistant) => void): void;
}

/** A browser counts presses within 6 s as one, so a turn begun by a second one only holds after: until then it is asked for again. */
const PRESS_AGAIN_MS = 700;
const PRESS_TRIES = 11;
/** How long Alto has to say what is in front. One that never does is from before this, or another shell: it lets the assistant work in no file. */
const SHELL_MS = 3_000;

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `refused`: a refusal as the app gets it. */
export const experimentalAssistant = (line: AssistantLine, refused: (e: Refusal) => Error) => {
  let offered: Offer | undefined;
  /** What Alto was last told, so that saying the same again tells it nothing. */
  let told = "null";
  const running = new Map<string, AbortController>();
  const watchers = new Set<(offer: FrontOffer | null) => void>();
  const asked = new Map<string, { resolve(output: unknown): void; reject(e: Error): void }>();
  const beginning = new Map<string, (ok: boolean) => void>();
  let front: FrontOffer | null | undefined;
  let hearing = false;

  const tell = () => {
    const offer = offered && { tools: (offered.tools ?? []).map(({ name, description, inputSchema, outside }) => ({ name, description, inputSchema, ...(outside && { outside }) })), starters: offered.starters ?? [] };
    const now = JSON.stringify(offer ?? null);
    if (now === told) return;
    told = now;
    line.say({ offer: JSON.parse(now) });
  };
  const run = async (id: string, name: string, input: unknown) => {
    const stop = new AbortController();
    running.set(id, stop);
    try {
      const tool = offered?.tools?.find((t) => t.name === name);
      if (!tool) throw new Error(`There is no tool ${name} here any more.`);
      const output = await tool.execute(input, { signal: stop.signal });
      // As JSON, whatever it is: what can't be sent fails here, in words.
      line.say({ answer: id, output: JSON.parse(JSON.stringify(output ?? null)) });
    } catch (e) {
      line.say({ answer: id, error: words(e) });
    } finally {
      running.delete(id);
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
      const over = () => signal?.removeEventListener("abort", left);
      asked.set(id, { resolve: (output) => (over(), resolve(output)), reject: (e) => (over(), reject(e)) });
      signal?.addEventListener("abort", left);
      listen();
      line.say(say(id));
    });
  /** Whether Alto answers here at all: asked once. */
  let answering: Promise<boolean> | undefined;
  const answers = () => {
    if (front !== undefined) return Promise.resolve(true);
    return (answering ??= new Promise<boolean>((ok) => {
      const end = (heard: boolean) => (watchers.delete(yes), clearTimeout(late), ok(heard));
      const yes = () => end(true);
      const late = setTimeout(() => end(false), SHELL_MS);
      watchers.add(yes);
      listen();
      line.say({ watch: true });
    }));
  };
  /** Whether Alto is there to ask. Where it isn't, a conversation that worked in files goes no further: nobody can ask the person. */
  const here = async (worked: boolean | undefined) => {
    if (await answers()) return true;
    if (worked) throw refused({ code: "unavailable", message: "This conversation has worked in your files. Open it in Alto to go on with that." });
    return false;
  };
  const inFront = ({ id: of, app, file, tools, starters }: OfferInFront): FrontOffer => ({
    app,
    ...(file !== undefined && { file }),
    tools,
    starters,
    begin(chat, { worked } = {}) {
      const turn = crypto.randomUUID();
      const once = () =>
        new Promise<boolean>((ok) => {
          beginning.set(turn, ok);
          line.say({ begin: turn, of, chat, ...(worked && { worked }) }, true);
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
      if ("call" in m) void run(m.call, m.tool, m.input);
      else if ("stop" in m) running.get(m.stop)?.abort();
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
    /** Opens the assistant's panel beside this page, right at the person's press here. Say what is selected with alto.setSelection. */
    open(): void {
      line.say({ open: true }, true);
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
     * where the conversation called a tool in a file, Alto asks the person, once for what was read by then. Rejects as they said no.
     */
    making: async (chat: string, { signal, worked }: { signal?: AbortSignal } & Worked = {}): Promise<void> => void ((await here(worked)) && (await ask((id) => ({ making: id, chat, ...(worked && { worked }) }), signal))),
    /** For the assistant, each time before what was said in a conversation goes to another, as its copy or linked there: that one has then read what the first had. `worked`: of the first. */
    copied: async (from: string, to: string, { worked }: Worked = {}): Promise<void> => void ((await here(worked)) && (await ask((id) => ({ copied: id, from, to, ...(worked && { worked }) })))),
  };
};

/** What the app in front offers, for the assistant. All of it is that app's words. */
export interface FrontOffer {
  /** The app's name and its file's, as Alto shows them. */
  app: string;
  file?: string;
  tools: AssistantTool[];
  starters: string[];
  /**
   * Begins the assistant's turn in this file, right at the person's press that sends their message, one turn for each: only within one
   * do calls go through, for ten minutes at most. `chat`: the assistant's own name for the conversation it is in. `worked`: it has
   * called a tool in a file before.
   */
  begin(chat: string, how?: { worked?: boolean }): AssistantTurn;
}
export interface AssistantTurn {
  /**
   * Runs one of the tools in the app's page: its answer. Alto may ask the person first. Rejects with a CloudError: "denied" as they
   * said no, "gone" once another file or page is in front or the turn is over, "failed" with the tool's own words.
   */
  call(tool: string, input: unknown, how?: { signal?: AbortSignal }): Promise<unknown>;
}
