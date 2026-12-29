// The webhook relay: how a service on the internet delivers a webhook to an
// LiveWorker on a host only its owner's devices reach (a Mac on a tailnet).
//
// The personal host, signed in to this cloud as its owner, registers a relay per LiveWorker and answers
// `env.alto.webhookUrl()` with the relay's public URL. A sender POSTs there; the cloud keeps the delivery and
// answers 202. The host holds an outbound request open (`pull`), gets each delivery, hands it to the LiveWorker's
// onWebhook, and acknowledges it. A delivery that isn't acknowledged is given again: at least once, like
// schedules. One the LiveWorker threw on, the host puts aside (`later`): it comes again later while the ones behind it
// come, and put-aside ones don't count toward the backlog (relay-queue.ts has the rules). The LiveWorker checks the
// sender itself (a signature), exactly as on a host that takes the POST directly.
// A relay nobody pulled for RELAY_LIMITS.idleMs (30 days) is gone, its URL 404 like any unknown one; an account has at
// most RELAY_LIMITS.perAccount (100) at once (its Workspace counts them).
//
//   POST /cli/relay                       (the owner's accounts token)  → { id, url, pull }
//   POST /hook/relay/<id>/<key>           (anyone with the URL)         → 202
//   GET  /cli/relay/<id>/pull?wait=25     (the owner)                   → { deliveries: [{ seq, at, headers, body, last? }] }
//   POST /cli/relay/<id>/ack { seqs }     (the owner)                   → { ok }   (or { upTo }: up to it, put-aside ones kept)
//   POST /cli/relay/<id>/later { seq }    (the owner)                   → { ok }   (given again later, the cloud says when)
//   DELETE /cli/relay/<id>                (the owner)                   → 204
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { RELAY_LIMITS } from "./relay-client";
import { loggedAlarm } from "../../alarm-error";
import { randomId, timingSafeEqual } from "../../b64";
import { RelayQueue } from "./relay-queue.ts";
import { isPlatformHeader, isProxyHeader } from "../../../../packages/protocol/src/cloud-headers";
import { readJson, readRequestCapped } from "../../platform/bodies";
import { fail, json } from "../../answers";


/** What of a sender's headers never reaches the LiveWorker, beside the platform's and a proxy's: credentials for this cloud, and what is about this connection. */
const DROPPED = /^(authorization|cookie|host|content-length|connection)$/i;



const RELAY_ID = /^[A-Za-z0-9_-]{16,32}$/;

/** A relay's record. `id` and `pulled` (when its owner last pulled, or made it) are missing on one made before expiry. */
type Meta = { owner: string; key: string; id?: string; pulled?: number };
type Exports = { Workspace: { getByName(user: string): { relayGone(id: string): Promise<void> } } };

/** One relay: its owner, its key, and the deliveries waiting for the owner's host. */
export class HookRelay extends DurableObject {
  #waiters = new Set<() => void>();
  #queue: RelayQueue;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.#queue = new RelayQueue(ctx.storage.sql);
  }

  /** Makes the relay `id` for `owner`. */
  async create(owner: string, id: string): Promise<{ key: string }> {
    const key = randomId(24);
    this.ctx.storage.kv.put("meta", { owner, key, id, pulled: Date.now() } satisfies Meta);
    await this.#arm();
    return { key };
  }

  /**
   * The relay, or undefined when there is none or it expired (nobody pulled for idleMs: then it goes now). One made
   * before relays expired has no `pulled`: its clock starts at this read.
   */
  async #meta(): Promise<Meta | undefined> {
    const meta = this.ctx.storage.kv.get<Meta>("meta");
    if (!meta) return undefined;
    if (meta.pulled === undefined) {
      this.ctx.storage.kv.put("meta", { ...meta, pulled: Date.now() });
      await this.#arm();
      return { ...meta, pulled: Date.now() };
    }
    if (Date.now() - meta.pulled < RELAY_LIMITS.idleMs) return meta;
    await this.#drop(meta, true);
    return undefined;
  }

  /**
   * Deletes the relay whole, and its place in its owner's count (a Workspace that missed it finds out on its own:
   * relayMade asks each relay it counts whether it is live). `expired`: it keeps who owned it, so that owner's pull
   * hears 410 expired, and its host makes a new one (relayClient run's onReplaced).
   */
  async #drop(meta: Meta, expired = false) {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (expired) {
      this.ctx.storage.kv.put("expired", { owner: meta.owner, at: Date.now() });
      await this.ctx.storage.setAlarm(Date.now() + RELAY_LIMITS.idleMs);
    }
    if (meta.id) await (this.ctx as unknown as { exports: Exports }).exports.Workspace.getByName(meta.owner).relayGone(meta.id).catch(() => {});
    // A pull waiting here answers now, not later on a table that is gone.
    for (const wake of this.#waiters) wake();
  }

  /**
   * The one alarm, at the first of the two deadlines: the oldest delivery's keepMs, the relay's idleMs. It moves earlier
   * when a delivery's comes first. `again`: from the alarm itself, which handles both and sets the next.
   */
  async #arm(again = false) {
    const meta = this.ctx.storage.kv.get<Meta>("meta");
    if (!meta) return;
    const oldest = this.#queue.oldest();
    const idle = (meta.pulled ?? Date.now()) + RELAY_LIMITS.idleMs;
    const next = oldest === null ? idle : Math.min(idle, oldest + RELAY_LIMITS.keepMs);
    const set = again ? null : await this.ctx.storage.getAlarm();
    if (set === null || set > next) await this.ctx.storage.setAlarm(next);
  }

  /** Its owner's account is deleted (operator.ts): one that expired forgets whose it was. */
  forgetOwner(user: string): boolean {
    return this.ctx.storage.kv.get<{ owner: string }>("expired")?.owner === user && this.ctx.storage.kv.delete("expired");
  }

  /** Whether the relay is there and not expired: its owner's Workspace asks, to count only live relays. */
  async live(): Promise<boolean> {
    return !!(await this.#meta());
  }

  /** The owner's call on a relay that is gone: 410 when it expired (their host makes a new one), else 404. */
  #gone(user: string): number {
    return this.ctx.storage.kv.get<{ owner: string }>("expired")?.owner === user ? 410 : 404;
  }

  /** A sender's POST. The same 404 for a relay that doesn't exist and a wrong key. */
  async deliver(key: string, headers: [string, string][], body: ArrayBuffer): Promise<{ status: number; error?: string }> {
    const meta = await this.#meta();
    if (!meta || !timingSafeEqual(key, meta.key)) return { status: 404, error: "not-found" };
    if (body.byteLength > RELAY_LIMITS.bodyBytes) return { status: 413, error: "too-big" };
    const minute = Math.floor(Date.now() / 60_000);
    const rate = this.ctx.storage.kv.get<{ minute: number; n: number }>("rate");
    const n = rate?.minute === minute ? rate.n + 1 : 1;
    this.ctx.storage.kv.put("rate", { minute, n });
    if (n > RELAY_LIMITS.perMinute) return { status: 429, error: "rate-limited" };
    if (!this.#queue.add(headers.filter(([k]) => !DROPPED.test(k) && !isPlatformHeader(k) && !isProxyHeader(k)), body)) return { status: 429, error: "backlog" };
    // Unpulled deliveries go after keepMs even if no sender comes again (alarm).
    await this.#arm();
    for (const wake of this.#waiters) wake();
    return { status: 202 };
  }

  async #owned(user: string) {
    const meta = await this.#meta();
    return !!meta && meta.owner === user;
  }

  /**
   * The owner's host asks for what is waiting (not put aside, or put aside and due again), holding the request up to
   * `waitS` seconds, or until one put aside is due, when nothing is.
   */
  async pull(user: string, waitS: number): Promise<{ status: number; deliveries?: ReturnType<RelayQueue["ready"]> }> {
    if (!(await this.#owned(user))) return { status: this.#gone(user) };
    // A pull keeps the relay: its idle clock starts again.
    this.ctx.storage.kv.put("meta", { ...this.ctx.storage.kv.get<Meta>("meta")!, pulled: Date.now() });
    const read = () => this.#queue.ready();
    let found = read();
    if (!found.length && waitS > 0) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.#waiters.delete(done);
          resolve();
        };
        const due = this.#queue.nextDue();
        const timer = setTimeout(done, Math.min(Math.min(waitS, RELAY_LIMITS.waitS) * 1000, due === null ? Infinity : Math.max(due - Date.now(), 0)));
        this.#waiters.add(done);
      });
      // Removed while it waited (remove() wakes it): its rows are gone with it.
      if (!(await this.#owned(user))) return { status: this.#gone(user) };
      found = read();
    }
    return { status: 200, deliveries: found };
  }

  /** The host handed these to the LiveWorker (or gave up on them): they are gone. */
  async ack(user: string, upTo: number | undefined, seqs: number[] = []): Promise<{ status: number }> {
    if (!(await this.#owned(user))) return { status: 404 };
    this.#queue.ack(upTo, seqs);
    return { status: 200 };
  }

  /** The LiveWorker threw on `seq`: it comes again later (RelayQueue.later), and the ones behind it come. */
  async later(user: string, seq: number): Promise<{ status: number }> {
    if (!(await this.#owned(user))) return { status: 404 };
    this.#queue.later(seq);
    return { status: 200 };
  }

  /** Drops deliveries older than keepMs, or the whole relay once nobody pulled for idleMs, and comes again. */
  async alarm(): Promise<void> {
    await loggedAlarm("HookRelay", async () => {
      // #meta drops an expired relay.
      if (!(await this.#meta())) {
        const at = this.ctx.storage.kv.get<{ at: number }>("expired")?.at;
        if (at !== undefined && Date.now() >= at + RELAY_LIMITS.idleMs) this.ctx.storage.kv.delete("expired");
        return;
      }
      this.#queue.expire();
      await this.#arm(true);
    });
  }

  async remove(user: string): Promise<{ status: number }> {
    const meta = await this.#meta();
    if (!meta || meta.owner !== user) return { status: 404 };
    await this.#drop(meta);
    return { status: 204 };
  }
}

/**
 * The relay's routes on ShellEntry. `path` has no /api/cloud; `user` is the verified person, when the request
 * carried a token. Undefined: not a relay path.
 */
export async function relayRoute(request: Request, path: string, user: string | undefined, origin: string, exports: any): Promise<Response | undefined> {
  const stub = (id: string) => exports.HookRelay.getByName(id);
  const hook = /^\/hook\/relay\/([^/]+)\/([A-Za-z0-9_-]{16,64})$/.exec(path);
  if (hook) {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!RELAY_ID.test(hook[1]!)) return fail("not-found", "No such webhook.", 404);
    // Read only up to the cap, declared length or not.
    const bytes = await readRequestCapped(request, RELAY_LIMITS.bodyBytes);
    if (!bytes) return fail("too-big", "Webhook bodies are capped at 1 MB.", 413);
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const r: { status: number; error?: string } = await stub(hook[1]!).deliver(hook[2]!, [...request.headers], body);
    if (r.status === 202) return json({ ok: true, relayed: true }, 202);
    return fail(r.error ?? "error", r.status === 404 ? "No such webhook." : r.status === 413 ? "Webhook bodies are capped at 1 MB." : r.error === "rate-limited" ? "Too many webhook deliveries; try again in a minute." : "Too many deliveries are waiting; try again later.", r.status);
  }
  if (path !== "/cli/relay" && !path.startsWith("/cli/relay/")) return undefined;
  if (!user) return fail("signed-out", "Sign in with assistant-ui.", 401);
  if (path === "/cli/relay") {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    const id = randomId(16);
    if (!(await exports.Workspace.getByName(user).relayMade(id))) return fail("quota", `An account has at most ${RELAY_LIMITS.perAccount} webhook relays; remove one first.`, 507);
    const { key }: { key: string } = await stub(id).create(user, id);
    return json({ id, url: `${origin}/api/cloud/hook/relay/${id}/${key}`, pull: `${origin}/api/cloud/cli/relay/${id}/pull` }, 201);
  }
  const m = /^\/cli\/relay\/([^/]+)(?:\/(pull|ack|later))?$/.exec(path);
  if (!m || !RELAY_ID.test(m[1]!)) return fail("not-found", "No such relay.", 404);
  const relay = stub(m[1]!);
  if (m[2] === "pull" && request.method === "GET") {
    const wait = Number(new URL(request.url).searchParams.get("wait") ?? RELAY_LIMITS.waitS);
    const r: { status: number; deliveries?: unknown[] } = await relay.pull(user, Number.isFinite(wait) ? Math.max(0, wait) : RELAY_LIMITS.waitS);
    if (r.status === 410) return fail("expired", `Nobody pulled this relay for ${RELAY_LIMITS.idleMs / 86400_000} days, so it is gone: make a new one.`, 410);
    return r.status === 200 ? json({ deliveries: r.deliveries }) : fail("not-found", "No such relay.", 404);
  }
  if (m[2] === "ack" && request.method === "POST") {
    const body = (await readJson(request, 4096)) as { upTo?: unknown; seqs?: unknown } | null | undefined;
    const seqs = body?.seqs ?? [];
    const upTo = body?.upTo;
    if ((upTo !== undefined && typeof upTo !== "number") || !Array.isArray(seqs) || seqs.length > 20 || !seqs.every((s) => typeof s === "number")) return fail("bad-request", "Send { seqs }.", 400);
    const r: { status: number } = await relay.ack(user, upTo as number | undefined, seqs);
    return r.status === 200 ? json({ ok: true }) : fail("not-found", "No such relay.", 404);
  }
  if (m[2] === "later" && request.method === "POST") {
    // A host kit from before sends afterS too: the cloud decides when now.
    const body = (await readJson(request, 1024)) as { seq?: unknown } | null | undefined;
    if (typeof body?.seq !== "number") return fail("bad-request", "Send { seq }.", 400);
    const r: { status: number } = await relay.later(user, body.seq);
    return r.status === 200 ? json({ ok: true }) : fail("not-found", "No such relay.", 404);
  }
  if (!m[2] && request.method === "DELETE") {
    const r: { status: number } = await relay.remove(user);
    return r.status === 204 ? new Response(null, { status: 204 }) : fail("not-found", "No such relay.", 404);
  }
  return fail("method", "Not allowed.", 405);
}
