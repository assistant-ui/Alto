// services.unstable_tools: the site's own data and actions, for the app it embeds. Experimental: it may change or go at
// any time, without notice. The app's side is alto.experimental.site (packages/sdk/src/page/experimental-site.ts).
//
// Wire, on the frame's own messages (the loader takes them only from this frame, on this app's origin, and answers only there):
//   app  -> host  alto:experimental-site { id, op: "list" }               answered { tools: [{ name, description?, needsPress? }] }
//   app  -> host  alto:experimental-site { id, op: "call", tool, input }  answered { output } or { refused: { code, message } }
//
// A refusal has a place of its own: its code may be the site's, and `error` is the protocol's ("unavailable": a shell without this).
//
// Whatever an app sends is untrusted. It reaches a tool's code only as `inputSchema` let it through, and what that code
// answers reaches the app only as `outputSchema` let it through. A tool runs in the site's page, as the person there.

/** What zod, Valibot, ArkType and others share: https://standardschema.dev. */
interface Schema<In = any, Out = any> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    validate(value: unknown): Checked<Out> | Promise<Checked<Out>>;
    readonly types?: { readonly input: In; readonly output: Out } | undefined;
  };
}
type Checked<Out> = { readonly value: Out; readonly issues?: undefined } | { readonly issues: readonly Issue[] };
interface Issue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}
type Before<S> = S extends Schema<infer In> ? In : void;
type After<S> = S extends Schema<any, infer Out> ? Out : undefined;

interface ToolContext {
  /**
   * For the ids this app was shown, or the person picked for it: a tool adds those it hands out, and one that takes an id
   * refuses what isn't in here. It starts empty, is this embed's alone, and ends when the app's page is loaded again.
   */
  shown: Set<string>;
  /** Aborted when the page goes or a site withdraws this view's tool. An unfinished call still counts toward the limit of 20. */
  signal: AbortSignal;
}

interface ToolOptions<I, O> {
  /** What it does, for the app to read. */
  description?: string;
  /**
   * Only right after the person pressed in the app (a click, a tap or a key; it counts for a few seconds, and for more than
   * one call). It says that they are there, not that they agreed: ask them yourself before what can't be taken back.
   * Safari and Firefox don't say which frame a press was in: there it is one on the page while the app has the focus.
   */
  needsPress?: boolean;
  /** What the app may send, as zod or any Standard Schema has it. Without one the tool gets no input. */
  inputSchema?: I;
  /** What the app gets: only what this lets through. zod's and Valibot's objects drop what they don't name; ArkType's keep it unless told otherwise. Without one it hears that the tool is done, and nothing more. */
  outputSchema?: O;
  /** Throw a ToolError to tell the app why not. Of anything else thrown it hears only that it failed; the console here has the rest. */
  execute(input: After<I>, context: ToolContext): Before<O> | Promise<Before<O>>;
}

/** The tools a site offers an app, by the name it calls them. */
export type Tools = Record<string, Omit<ToolOptions<Schema, Schema>, "execute"> & { execute(input: any, context: ToolContext): unknown }>;

/** One thing a site offers the app it embeds: gives `execute` the types of its schemas. */
export const tool = <I extends Schema | undefined = undefined, O extends Schema | undefined = undefined>(options: ToolOptions<I, O>) => options;

/** A refusal in words the app may show: its call rejects with this `code` and `message`. */
export class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}

/** The most calls of one app's that run at once. */
const MAX_RUNNING = 20;

async function check(schema: Schema | undefined, value: unknown): Promise<Checked<unknown>> {
  if (!schema) return { value: undefined };
  if (!schema["~standard"]) throw new TypeError("A tool's inputSchema and outputSchema are zod's, or another Standard Schema.");
  return schema["~standard"].validate(value);
}
const inWords = ({ message, path = [] }: Issue) =>
  [path.map((at) => String(typeof at === "object" ? at.key : at)).join("."), message].filter(Boolean).join(": ");

/** Whether this browser says of a message whether the person just pressed in the frame it is from. */
const TELLS_PRESS = typeof MessageEvent !== "undefined" && "userActivation" in MessageEvent.prototype;
type Activation = { isActive: boolean } | null | undefined;
/** Longer than a browser counts a press. */
const PRESS_MS = 5_500;

/**
 * Whether the person just pressed in `iframe`. Where the browser doesn't say it of the message: the page has a press that
 * counts (one in a frame counts for the pages above it), and the frame has the focus. A tap in Safari on a touch screen
 * moves no focus: then the frame is the only one in sight, and this page itself had no press meanwhile (`ownPress`).
 */
function pressedIn(iframe: HTMLIFrameElement, event: MessageEvent, ownPress: number): boolean {
  if (TELLS_PRESS) return (event as MessageEvent & { userActivation?: Activation }).userActivation?.isActive === true;
  if (!(navigator as Navigator & { userActivation?: Activation }).userActivation?.isActive) return false;
  if (document.activeElement === iframe) return true;
  const alone = [...document.querySelectorAll("iframe")].every((f) => f === iframe || !f.offsetWidth || !f.offsetHeight);
  return document.activeElement?.tagName !== "IFRAME" && alone && performance.now() - ownPress > PRESS_MS;
}

/** Answers one embed's app with what its site offers now (`offered`). */
export function serveTools(iframe: HTMLIFrameElement, offered: () => Tools | undefined, view = false) {
  const pending = new Set<() => void>();
  const start = () => ({ shown: new Set<string>(), gone: new AbortController() });
  let page = start();
  let running = 0;
  let ownPress = -Infinity;
  const onPress = () => (ownPress = performance.now());
  const presses = TELLS_PRESS ? [] : ["pointerdown", "pointerup", "keydown"];
  for (const type of presses) window.addEventListener(type, onPress, true);

  const find = (name: unknown) => {
    const tools = offered();
    return tools && typeof name === "string" && Object.hasOwn(tools, name) ? tools[name] : undefined;
  };
  const notOffered = () => new ToolError("not-offered", "This site doesn't offer that to this app.");
  const run = async (data: Record<string, unknown>, event: MessageEvent, { shown, gone }: typeof page) => {
    const tool = find(data.tool);
    if (!tool) throw notOffered();
    if (tool.needsPress && !pressedIn(iframe, event, ownPress)) throw new ToolError("needs-user-gesture", "This needs your press in the app first.");
    if (running >= MAX_RUNNING) throw new ToolError("rate-limited", "The app asks this site for too much at once.");
    // Replacing a function during validation retires it. After dispatch, an inline React tool
    // may have re-rendered as a result of its own write. Only a withdrawal revokes that call.
    let dispatched = false;
    const revoked = view ? new AbortController() : undefined;
    const signal = revoked ? AbortSignal.any([gone.signal, revoked.signal]) : gone.signal;
    const recheck = () => {
      const current = find(data.tool);
      if (!current || (!dispatched && current !== tool)) revoked?.abort();
    };
    if (view) pending.add(recheck);
    running++;
    try {
      const input = await check(tool.inputSchema, data.input);
      const current = find(data.tool);
      if (signal.aborted || !current || (view && current !== tool)) throw notOffered();
      if (input.issues) throw new ToolError("invalid-input", input.issues.map(inWords).join("\n").slice(0, 2000));
      dispatched = true;
      const output = await check(tool.outputSchema, await tool.execute(input.value, { shown, signal }));
      if (output.issues) throw new TypeError(`What the tool "${String(data.tool)}" answered isn't what its outputSchema says:\n${output.issues.map(inWords).join("\n")}`);
      if (signal.aborted || !find(data.tool)) throw notOffered();
      return output.value;
    } catch (error) {
      throw revoked?.signal.aborted ? notOffered() : error;
    } finally {
      running--;
      pending.delete(recheck);
    }
  };

  return {
    recheck() {
      for (const check of pending) check();
    },
    /** One message of the app's. */
    async hear(data: Record<string, unknown>, event: MessageEvent, reply: (body: Record<string, unknown>) => void): Promise<void> {
      if (data.op === "list") {
        reply({ tools: Object.entries(offered() ?? {}).map(([name, { description, needsPress }]) => ({ name, ...(description && { description }), ...(needsPress && { needsPress }) })) });
        return;
      }
      const { signal } = page.gone;
      try {
        const output = await run(data, event, page);
        if (!signal.aborted) reply({ output });
      } catch (e) {
        if (signal.aborted) return;
        if (!(e instanceof ToolError)) console.error(e);
        const { code, message } = e instanceof ToolError ? e : new ToolError("failed", "The site couldn't do that.");
        reply({ refused: { code, message } });
      }
    },
    /** The app's page went: its calls end, and what it was shown is forgotten. */
    left() {
      page.gone.abort();
      page = start();
    },
    stop() {
      page.gone.abort();
      for (const type of presses) window.removeEventListener(type, onPress, true);
    },
  };
}
