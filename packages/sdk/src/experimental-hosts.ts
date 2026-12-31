/**
 * alto.experimental.hosts: the person's hosts that run agents, for the app they chose as their assistant, and for now only Alto's
 * own Chat where it is switched on. Experimental and private: it may change or go at any time, without notice, and it is
 * in no reference. A connection reads alone: a command sent over it ends it. What the person writes goes by a call of its own.
 *
 *   const off = alto.experimental.hosts.watch((hosts) => …, (error) => …);
 *   StatewireWebsocket({ url: "https://host.invalid/", webSocket: alto.experimental.hosts.webSocket(hosts[0].id), … })
 */
export interface ExperimentalHost {
  /** This app's own name for the host. */
  id: string;
  name: string;
  online: boolean;
  /**
   * What its agents offer, as the host said last, also while it is offline; none where it never did. To choose from
   * at once: what it answers to the query "agents" is newer, and it checks a start itself.
   */
  agents?: HostAgent[];
  /** An agent can go on in a conversation that ended there (`resume`). */
  resumes?: true;
  /** The conversations the person removed from their chat app (`hide`), which the host may still list: not to be shown while they are ended. One that runs again is. */
  hidden?: string[];
}
/** A coding agent on a host. The one place that says what is known of it: Alto Cloud keeps this, Chat shows it. */
export interface HostAgent {
  harness: string;
  name: string;
  /** False: it is there, but a start would fail. */
  signedIn: boolean;
  /** The reason none can start on it there now. */
  why?: "signed-out" | "own-sign-in" | "not-running" | "not-yet" | "no-answer";
  /** Its usage limit is used up until then, ISO 8601. */
  fullUntil?: string;
  /** None where it didn't say. */
  models?: HostModel[];
}
export interface HostModel {
  id: string;
  name: string;
  /** Whose agent runs it, where the program runs others' (T3 Code): two of them may have the same name. */
  provider?: string;
  default?: true;
  /** How hard it can think, lowest first; empty for a model without levels. `effort`: the one it takes when none is named, where the agent says it. */
  efforts: string[];
  effort?: string;
}

type Refusal = { code: string; message: string };
/** What Alto says to one ask. `ended`: asking again won't help. */
export type FromHosts = { hosts: ExperimentalHost[] } | { open: true } | { data: string } | { done: { thread?: string } } | { closed: Refusal; ended?: true };
/** What the page says of one ask: what it asks for, a frame, how many characters of the frames it got it has read, or that it is done. */
export type ToHosts = { ask: { connect?: string; client?: string } } | { ask: { on: string } & HostCall } | { data: string } | { read: number } | { close: true };

/** What the person wrote: `id`, the app's own for it (a UUID), stays the message's in the conversation. */
export type HostWords = { id: string; text: string };
type HostCall = { do: "start"; how: { harness: string; model?: string; effort?: string; message: HostWords } } | { do: "resume"; thread: string; ended: string; how: { model?: string; effort?: string; message: HostWords } } | { do: "send"; thread: string; message: HostWords } | { do: "interrupt"; thread: string } | { do: "hide"; thread: string };

/** One ask to Alto, over the window alone, where Alto sees which page speaks: a port could be handed on. `hear` gets its answers until `stop`. */
export type AskHosts = (hear: (m: FromHosts) => void) => { say(m: ToHosts): void; stop(): void };

/** Characters read since it last said so, after which a connection says so again: Alto closes one that reads too slowly. */
const SAY_READ = 512 * 1024;

/** A connection to one host, as far as Statewire's client uses a WebSocket. */
class HostSocket {
  readyState = 0;
  readonly protocol: string;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  readonly #line: ReturnType<AskHosts>;
  #read = 0;

  constructor(ask: AskHosts, host: string, url: string, protocols?: string | string[]) {
    this.protocol = [protocols ?? []].flat()[0] ?? "";
    this.#line = ask((m) => {
      if ("open" in m) this.#open();
      else if ("data" in m) this.#heard(m.data);
      else if ("closed" in m) this.#closed(m.closed, m.ended);
    });
    this.#line.say({ ask: { connect: host, client: new URL(url).searchParams.get("client") ?? "" } });
  }
  #open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  #heard(data: string) {
    if (this.readyState !== 1) return;
    this.onmessage?.(new MessageEvent("message", { data }));
    this.#read += data.length;
    if (this.#read < SAY_READ || this.readyState !== 1) return;
    this.#line.say({ read: this.#read });
    this.#read = 0;
  }
  #closed({ code, message }: Refusal, ended?: true) {
    if (this.readyState === 3) return;
    if (ended) {
      // Statewire's client stops for a host's own word alone: a closed line it dials again.
      this.#open();
      this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ fin: { reason: "forbidden", code, message } }) }));
    }
    this.#end(code);
  }
  #end(reason: string) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#line.stop();
    this.onclose?.(new CloseEvent("close", { code: 4000, reason }));
  }
  send(data: string): void {
    if (this.readyState !== 1) throw new DOMException("The connection isn't open.", "InvalidStateError");
    this.#line.say({ data });
  }
  close(): void {
    if (this.readyState === 3) return;
    this.#line.say({ close: true });
    this.#end("closed");
  }
}

/**
 * An Alto from before Dec 30, 2026, still open in a tab, takes one call for each press, and presses within 6 s count as one:
 * until then the call is asked again. Alto since then refuses none for that. This can go Jan 15, 2027, with "no-press" in Chat.
 */
const PRESS_AGAIN_MS = 700;
const PRESS_TRIES = 11;

/** `refused`: a refusal as the app gets it. */
export const experimentalHosts = (ask: AskHosts, refused: (e: Refusal) => Error) => {
  const once = (on: string, what: HostCall) =>
    new Promise<{ thread?: string }>((resolve, reject) => {
      const line = ask((m) => {
        if ("done" in m) resolve(m.done);
        else if ("closed" in m) reject(refused(m.closed));
        else return;
        line.stop();
      });
      line.say({ ask: { on, ...what } });
    });
  const call = async (on: string, what: HostCall, tries = PRESS_TRIES): Promise<{ thread?: string }> => {
    try {
      return await once(on, what);
    } catch (e) {
      if ((e as { code?: string }).code !== "no-press" || tries <= 1) throw e;
      await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS));
      return call(on, what, tries - 1);
    }
  };
  return {
    /**
     * Starts an agent on a host with the person's first words, once they said yes in Alto's own window: its
     * conversation. This and those below only as the person asks for it. Reject with a CloudError.
     */
    start: async (on: string, how: { harness: string; model?: string; effort?: string; message: HostWords }): Promise<{ thread: string }> => ({ thread: (await call(on, { do: "start", how })).thread! }),
    /**
     * Has an agent go on in conversation `thread`, which ended at `ended` (its `at` in the host's list, as it is), with the
     * person's next words, once they said yes in Alto's own window: the conversation it goes on in.
     */
    resume: async (on: string, thread: string, ended: string, how: { model?: string; effort?: string; message: HostWords }): Promise<{ thread: string }> => ({ thread: (await call(on, { do: "resume", thread, ended, how })).thread! }),
    /** The person's words to the agent of a conversation: done once the host has them. */
    send: async (on: string, thread: string, message: HostWords): Promise<void> => void (await call(on, { do: "send", thread, message })),
    /** Stops the turn that runs there. */
    interrupt: async (on: string, thread: string): Promise<void> => void (await call(on, { do: "interrupt", thread })),
    /** Takes an ended conversation out of what this app is given, on all the person's devices. It stays on its host. */
    hide: async (on: string, thread: string): Promise<void> => void (await call(on, { do: "hide", thread })),
    /** The person's hosts, now and as they change, until the function it returns is called. `onEnd`: Alto tells no more, and why. */
    watch(fn: (hosts: ExperimentalHost[]) => void, onEnd?: (error: Refusal) => void): () => void {
      const line = ask((m) => {
        if ("hosts" in m) fn(m.hosts);
        else if ("closed" in m) {
          line.stop();
          onEnd?.(m.closed);
        }
      });
      line.say({ ask: {} });
      return () => {
        line.say({ close: true });
        line.stop();
      };
    },
    /** The `webSocket` option of Statewire's client, whose every connection then goes to this host; the `url` beside it only has to be one. */
    webSocket: (id: string): new (url: string, protocols?: string | string[]) => WebSocket =>
      class extends HostSocket {
        constructor(url: string, protocols?: string | string[]) {
          super(ask, id, url, protocols);
        }
      } as unknown as new (url: string, protocols?: string | string[]) => WebSocket,
  };
};
