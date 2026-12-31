import { CloudError } from "./cloud-error.ts";
import { ask } from "./shell-ask.ts";

// --- Shared by link: a live file whose data lives in the Alto cloud
//
// No owner: the file's link (/f/<id>#k=<key>) is the capability, and anyone
// who has it can open and edit the file, with no sign-in. Alto makes no new
// one any more (shareFile); those there are work as before. The data is
// one text value in the app's own format; a write replaces it and the last one
// wins, but for one that names what it was typed over (saveOver). The shell holds the connection and the key. The cloud says when it
// stored each text (LiveText.at), on its own clock.

export type LiveTextStatus =
  | { state: "connecting" }
  | { state: "live"; peers: number }
  | { state: "offline"; message: string }
  | { state: "error"; code: string; message: string };

/** The text a refused write found. `maybe`: its answer was lost with the line, so it may have been in before that text. */
type Theirs = { text: string; maybe: boolean };

/** The text of the live file this frame runs, when it is shared by link (alto.liveText()). */
export class LiveText {
  /**
   * The link that opens this file, to copy and send. In a page that is only shown (a file shown read-only: Home's
   * widgets, Library's Info) it has no key, so it names the file and opens nothing.
   */
  readonly url: string;
  #port: MessagePort;
  #data: string | undefined;
  #at: number | undefined;
  /** The newest local write the cloud hasn't confirmed. */
  #pending: string | undefined;
  /** The revision of the text above. */
  #rev = 0;
  /** What waits for the pending write's answer, when it goes in only over what this frame saw (saveOver). */
  #over: { rev: number; done: (theirs?: Theirs) => void } | undefined;
  #sent = 0;
  #acked = 0;
  #first: Promise<string>;
  #resolveFirst!: (data: string) => void;
  #changeFns = new Set<(data: string) => void>();
  #statusFns = new Set<(s: LiveTextStatus) => void>();
  #status: LiveTextStatus = { state: "connecting" };

  /** alto.liveText() makes it. */
  constructor(port: MessagePort, url: string) {
    this.url = url;
    this.#port = port;
    this.#first = new Promise((r) => (this.#resolveFirst = r));
    port.onmessage = (e) => this.#onMessage(e.data as Record<string, unknown>);
    port.start();
  }

  /** The file's text as this frame last saw it; undefined until loaded(). */
  get data(): string | undefined {
    return this.#data;
  }
  get status(): LiveTextStatus {
    return this.#status;
  }

  /**
   * When the cloud stored the text loaded() or onChange last gave (ms, the cloud's clock): later for each write, and
   * the same for everyone. Whoever has the link writes the text, so a time kept in it can say anything; a time in it
   * past this one is false, and an app holds its times to it. Undefined until loaded(), or from a cloud that doesn't
   * say.
   */
  get at(): number | undefined {
    return this.#at;
  }

  /** Resolves with the file's text once the cloud has sent it. */
  loaded(): Promise<string> {
    return this.#first;
  }

  /** Runs `fn` with the text when someone else changed the file, but not while a write of this frame is unconfirmed: that one replaces theirs. */
  onChange(fn: (data: string) => void): () => void {
    this.#changeFns.add(fn);
    return () => void this.#changeFns.delete(fn);
  }

  /** Runs `fn` when the connection changes (connecting, live with N people, offline). */
  onStatus(fn: (s: LiveTextStatus) => void): () => void {
    this.#statusFns.add(fn);
    return () => void this.#statusFns.delete(fn);
  }

  /** Replaces the file's text for everyone. Resent after a reconnect until the cloud confirms it. */
  save(data: string) {
    this.#over = undefined;
    this.#data = data;
    this.#pending = data;
    this.#put(data);
  }

  /**
   * Replaces the file's text only where nobody changed it since this frame last saw it. Resolves with undefined once it is
   * in, else with the text that is there: nothing was stored then, and the app lays its change over that and saves again.
   * One at a time (`saving`). A cloud or shell from before this stores it like save.
   * @internal
   */
  saveOver(data: string): Promise<Theirs | undefined> {
    this.#data = data;
    this.#pending = data;
    return new Promise((done) => {
      this.#over = { rev: this.#rev, done };
      this.#put(data, this.#rev);
    });
  }

  /** True while a local write is not yet in the cloud. */
  get saving(): boolean {
    return this.#pending !== undefined;
  }

  close() {
    this.#port.postMessage({ t: "close" });
    this.#port.close();
  }

  #put(data: string, over?: number) {
    this.#sent++;
    this.#port.postMessage({ t: "put", data, over });
  }

  /** The pending write is over: it is in, or `theirs` is there. */
  #answer(theirs?: Theirs) {
    const over = this.#over;
    this.#pending = this.#over = undefined;
    over?.done(theirs);
  }

  /** Somebody else's text is there, and the pending write isn't. */
  #stale(m: Record<string, unknown>, maybe: boolean) {
    this.#rev = m.rev as number;
    this.#at = typeof m.at === "number" ? m.at : undefined;
    this.#data = m.data as string;
    this.#answer({ text: this.#data, maybe });
  }

  #setStatus(s: LiveTextStatus) {
    this.#status = s;
    for (const fn of this.#statusFns) fn(s);
  }

  #changed(data: string, at: unknown) {
    if (data === this.#data) return;
    this.#at = typeof at === "number" ? at : undefined;
    this.#data = data;
    for (const fn of this.#changeFns) fn(data);
  }

  #onMessage(m: Record<string, unknown>) {
    switch (m.t) {
      case "welcome": {
        // A new connection: what was sent before may be lost.
        this.#sent = this.#acked = 0;
        const data = m.data as string;
        const first = this.#data === undefined;
        const over = this.#over?.rev;
        if (over !== undefined && over !== m.rev && this.#pending !== data) {
          // Live first: until the app has heard of it, the write counts as pending.
          this.#setStatus({ state: "live", peers: m.peers as number });
          this.#stale(m, true);
          break;
        }
        if (this.#pending !== undefined && this.#pending !== data) this.#put(this.#pending, over);
        else {
          this.#rev = m.rev as number;
          this.#answer();
          if (first) (this.#data = data), (this.#at = typeof m.at === "number" ? m.at : undefined);
          else this.#changed(data, m.at);
        }
        this.#setStatus({ state: "live", peers: m.peers as number });
        if (first) this.#resolveFirst(this.#data ?? data);
        break;
      }
      case "ack":
        this.#rev = m.rev as number;
        if (++this.#acked >= this.#sent) this.#answer();
        break;
      case "stale":
        this.#acked++;
        this.#stale(m, false);
        break;
      case "data":
        // A write that reached the cloud before ours: ours replaces it, or comes back as stale.
        if (this.#pending !== undefined) break;
        this.#rev = m.rev as number;
        this.#changed(m.data as string, m.at);
        break;
      case "peers":
        if (this.#status.state === "live") this.#setStatus({ state: "live", peers: m.peers as number });
        break;
      case "error":
        // A save refused (too big, not understood) is answered too: it won't come back as an ack.
        if ((m.code === "too-big" || m.code === "bad-message") && ++this.#acked >= this.#sent) this.#pending = this.#over = undefined;
        if (m.code === "offline") this.#setStatus({ state: "offline", message: String(m.message) });
        else this.#setStatus({ state: "error", code: String(m.code), message: String(m.message) });
        break;
    }
  }
}

export async function liveText(): Promise<LiveText | undefined> {
  const channel = new MessageChannel();
  try {
    const r = await ask("alto:live-file", {}, 20_000, [channel.port2]);
    return new LiveText(channel.port1, r.url);
  } catch (e) {
    channel.port1.close();
    if (e instanceof CloudError && e.code === "not-live") return undefined;
    throw e;
  }
}

/**
 * The link of the file this frame runs, when it was shared by one before: anyone with the link opens the file and edits
 * it live, with no sign-in, and alto.liveText() connects to it. Alto makes no new link of this kind any more: for any
 * other file it rejects with code "no-new-links", and a message for the person. Share with alto.share() instead. A
 * file still in the browser of somebody signed in, in an app with `movesIn`, goes to their files first: Alto opens its
 * own Share sheet for it, and this rejects with code "moved".
 */
export async function shareFile(): Promise<{ url: string; created: boolean }> {
  return ask("alto:share-file", {}, 30_000);
}
