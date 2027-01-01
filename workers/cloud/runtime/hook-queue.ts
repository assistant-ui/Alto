// The webhook deliveries of one file that its app couldn't take: its object was restarting (a deploy, an update) or
// overloaded as they came. Their senders heard 202, which GitHub for one needs, as it never sends a failed one again. So
// from then on they are ours: each is handed over, in their order, until the app has taken it, for RELAY_LIMITS.keepMs
// (relay-queue.ts has the rules; a host's relay keeps its own by the same). One we couldn't keep isn't promised: its
// sender hears 503. What the app itself answers, an error too, is its sender's, and isn't kept.
// The file's runner checks the address's key at every try, and doesn't give its app one that it took already (HOOK_ID),
// when only its answer was lost. So a delivery runs once, unless a restart cut the app off in it.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { fromBase64 } from "../../../packages/app-bundle/src/swbn/keys";
import { RELAY_LIMITS } from "../agents/relay/relay-client";
import { RelayQueue } from "../agents/relay/relay-queue.ts";
import { loggedAlarm } from "../alarm-error";
import { appRunner } from "../identity/did/did-alias";
import { HOOK_ID } from "../names";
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

export class HookQueue extends DurableObject {
  #queue: RelayQueue;
  declare ctx: DurableObjectState & { exports: CloudExports };

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.#queue = this.#open();
  }
  #open = () => new RelayQueue(this.ctx.storage.sql, { ...RELAY_LIMITS, waiting: MOST.count, aside: MOST.count }, "hook");

  /** Keeps delivery `id` to `file`, once; false when MOST is kept already. */
  async keep(file: File, id: string, headers: [string, string][], body: ArrayBuffer, search: string): Promise<boolean> {
    if (this.ctx.storage.sql.exec("SELECT 1 FROM deliveries WHERE instr(headers, ?) > 0", JSON.stringify([HOOK_ID, id])).toArray().length) return true;
    const { count, bytes } = this.ctx.storage.sql.exec("SELECT count(*) AS count, coalesce(sum(length(body)), 0) AS bytes FROM deliveries").one() as { count: number; bytes: number };
    if (count >= MOST.count || bytes + body.byteLength > MOST.bytes) return false;
    if (!this.#queue.add([...headers.filter(([k]) => !DROPPED.has(k.toLowerCase()) && k !== HOOK_ID), [HOOK_ID, id]], body, search)) return false;
    this.ctx.storage.kv.put("file", file);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + FIRST_MS);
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
        // The file can't take any just now: the others wait behind this one.
        if (!res) break;
      }
      const next = this.#queue.nextDue();
      if (next !== null) return this.ctx.storage.setAlarm(Math.max(next, Date.now() + FIRST_MS));
      if (this.#queue.oldest() !== null) return this.ctx.storage.setAlarm(Date.now() + FIRST_MS);
      await this.ctx.storage.deleteAll();
      this.#queue = this.#open();
    });
  }
}
