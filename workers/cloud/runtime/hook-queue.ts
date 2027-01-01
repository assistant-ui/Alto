// The webhook deliveries of one file that its app couldn't take: its object was restarting (a deploy, an update) or
// overloaded as they came. Their senders heard 202, which GitHub for one needs, as it never sends a failed one again. So
// from then on they are ours: each is handed over, in their order, until the app has taken it, for RELAY_LIMITS.keepMs
// (relay-queue.ts has the rules; a host's relay keeps its own by the same). One we couldn't keep isn't promised: its
// sender hears 503. What the app itself answers, an error too, is its sender's, and isn't kept. One that is kept has no
// sender any more: it is done once the app answers anything but a 5xx or 429 (isTaken), and comes again until then.
// Only what has the file's own key in its address is kept: the runner tells the key's digest (know).
// The file's runner checks the address's key at every try, and doesn't give its app one that it took already (HOOK_ID),
// when only its answer was lost. So a delivery runs once, unless a restart cut the app off in it.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { sha256Hex } from "../../../packages/app-bundle/src/swbn/digest";
import { fromBase64 } from "../../../packages/app-bundle/src/swbn/keys";
import { RELAY_LIMITS } from "../agents/relay/relay-client";
import { RelayQueue } from "../agents/relay/relay-queue.ts";
import { loggedAlarm } from "../alarm-error";
import { appRunner } from "../identity/did/did-alias";
import { timingSafeEqual } from "../b64";
import { HOOK_ID, HOOK_KEY } from "../names";
import { log } from "../platform/log";
import type { CloudExports } from "../platform/rpc";
import { isTaken, toWebhook } from "./runner/runner-reset";

/** The most that is kept of one file, in all: never more, so nothing kept is dropped for another. */
const MOST = { count: 100, bytes: 20 * 1024 * 1024 };
const FIRST_MS = 1_000;
/** When a delivery without an answer is kept, for now: its file may be overloaded, and GitHub hangs up after 10 s, with which the edge's call may end. */
export const KEEP_AFTER_MS = 7_000;

/** What of a sender's headers isn't kept: credentials, which no app gets either, and what is about the connection. */
const DROPPED = new Set(["authorization", "cookie", "host", "content-length", "transfer-encoding", "connection"]);

type File = { app: Parameters<typeof appRunner>[1]; className: string; name: string };

export const hookRequest = (headers: HeadersInit, body: BodyInit, search: string) => new Request(`https://runner.invalid/_hook${search}`, { method: "POST", headers, body });

/** What is kept of a key to know it by. */
export const hookDigest = (key: string) => sha256Hex(new TextEncoder().encode(key));
const digestIn = async (headers: [string, string][]) => hookDigest(headers.find(([k]) => k === HOOK_KEY)?.[1] ?? "");

export class HookQueue extends DurableObject {
  readonly #queue: RelayQueue;
  declare ctx: DurableObjectState & { exports: CloudExports };

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.#queue = new RelayQueue(ctx.storage.sql, { ...RELAY_LIMITS, waiting: MOST.count, aside: MOST.count }, "hook");
  }

  /**
   * The digest of the file's key as it is now, from its runner; null once it has none. What is kept under another goes:
   * the runner would refuse it.
   */
  async know(digest: string | null): Promise<void> {
    if (this.#known() === digest) return;
    this.ctx.storage.kv.put("digest", digest);
    for (const { seq, headers } of this.ctx.storage.sql.exec("SELECT seq, headers FROM deliveries").toArray()) {
      const of = await digestIn(JSON.parse(headers as string));
      if (of !== this.#known()) this.#queue.ack(undefined, [seq as number]);
    }
    if (this.#known() === null) this.ctx.storage.kv.delete("file");
  }
  /** Undefined: the runner has told nothing yet. */
  #known = () => this.ctx.storage.kv.get<string | null>("digest");

  /**
   * Keeps delivery `id` to `file`, once; false when its key isn't the file's, or MOST is kept already: the same to its
   * sender. A file with a key tells it as it starts. One that hasn't started since that was written has told nothing
   * yet, and know() sorts its deliveries once it does. That can go once every running file has started on this version.
   */
  async keep(file: File, id: string, headers: [string, string][], body: ArrayBuffer, search: string): Promise<boolean> {
    const digest = await digestIn(headers);
    const known = this.#known();
    if (known !== undefined && (known === null || !timingSafeEqual(digest, known))) return false;
    if (this.ctx.storage.sql.exec("SELECT 1 FROM deliveries WHERE instr(headers, ?) > 0", JSON.stringify([HOOK_ID, id])).toArray().length) return true;
    const { count, bytes } = this.ctx.storage.sql.exec("SELECT count(*) AS count, coalesce(sum(length(body)), 0) AS bytes FROM deliveries").one() as { count: number; bytes: number };
    if (count >= MOST.count || bytes + body.byteLength > MOST.bytes) return false;
    if (!this.#queue.add([...headers.filter(([k]) => !DROPPED.has(k.toLowerCase()) && k !== HOOK_ID), [HOOK_ID, id]], body, search)) return false;
    this.ctx.storage.kv.put("file", file);
    // One put aside may be due only in an hour: this one doesn't wait for it.
    const at = Date.now() + FIRST_MS;
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at) await this.ctx.storage.setAlarm(at);
    return true;
  }

  /** The app answered delivery `id` after all, and its sender has that answer. */
  drop(id: string) {
    this.ctx.storage.sql.exec("DELETE FROM deliveries WHERE instr(headers, ?) > 0", JSON.stringify([HOOK_ID, id]));
  }

  async alarm(): Promise<void> {
    await loggedAlarm("HookQueue", async () => {
      this.#queue.expire();
      const file = this.ctx.storage.kv.get<File>("file");
      for (const d of file ? this.#queue.ready() : []) {
        let res: Response | undefined;
        try {
          res = await toWebhook(appRunner(this.ctx.exports, file!.app, file!), hookRequest(d.headers, fromBase64(d.body), d.search));
        } catch (e) {
          log("hook-again-failed", { message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
          this.#queue.later(d.seq);
          continue;
        }
        await res?.body?.cancel().catch(() => {});
        // Taken, or refused for good: its address is gone, or the app says that it isn't for it.
        if (res && isTaken(res.status)) this.#queue.ack(undefined, [d.seq]);
        else this.#queue.later(d.seq);
        // The file can't take any just now: the others aren't tried before the next alarm.
        if (!res) break;
      }
      const next = this.#queue.nextAt();
      if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + FIRST_MS));
    });
  }
}
