// The webhook relay: how a service on the internet delivers a webhook to an
// LiveWorker on a host only its owner's devices reach (a Mac on a tailnet).
//
// The personal host, signed in to this cloud as its owner, registers a relay per LiveWorker and answers
// `env.appos.webhookUrl()` with the relay's public URL. A sender POSTs there; the cloud keeps the delivery and
// answers 202. The host holds an outbound request open (`pull`), gets each delivery, hands it to the LiveWorker's
// onWebhook, and acknowledges it. A delivery that isn't acknowledged is given again: at least once, like
// schedules. The LiveWorker checks the sender itself (a signature), exactly as on a host that takes the POST directly.
//
//   POST /cli/relay                       (the owner's accounts token)  → { id, url, pull }
//   POST /hook/relay/<id>/<key>           (anyone with the URL)         → 202
//   GET  /cli/relay/<id>/pull?wait=25     (the owner)                   → { deliveries: [{ seq, at, headers, body }] }
//   POST /cli/relay/<id>/ack { upTo }     (the owner)                   → { ok }
//   DELETE /cli/relay/<id>                (the owner)                   → 204
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { RELAY_LIMITS } from "./relay-client";
import { b64 } from "./b64";
import { readRequestCapped } from "./bodies";


/** Headers of the sender that reach the LiveWorker: its own, never credentials or anything the platform sets. */
const DROPPED = /^(authorization|cookie|host|content-length|connection|cf-.*|x-appos-.*|x-forwarded-.*|x-real-ip)$/i;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const fail = (error: string, message: string, status: number) => json({ error, message }, status);

function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const rand = (n: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const RELAY_ID = /^[A-Za-z0-9_-]{16,32}$/;

/** One relay: its owner, its key, and the deliveries waiting for the owner's host. */
export class HookRelay extends DurableObject {
  #waiters = new Set<() => void>();

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS deliveries (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, headers TEXT NOT NULL, body BLOB NOT NULL)`);
  }

  /** Makes the relay for `owner`. */
  create(owner: string): { key: string } {
    const key = rand(24);
    this.ctx.storage.kv.put("meta", { owner, key, created: Date.now() });
    return { key };
  }

  #meta() {
    return this.ctx.storage.kv.get<{ owner: string; key: string }>("meta");
  }

  /** A sender's POST. The same 404 for a relay that doesn't exist and a wrong key. */
  async deliver(key: string, headers: [string, string][], body: ArrayBuffer): Promise<{ status: number; error?: string }> {
    const meta = this.#meta();
    if (!meta || !equal(key, meta.key)) return { status: 404, error: "not-found" };
    if (body.byteLength > RELAY_LIMITS.bodyBytes) return { status: 413, error: "too-big" };
    const sql = this.ctx.storage.sql;
    const minute = Math.floor(Date.now() / 60_000);
    const rate = this.ctx.storage.kv.get<{ minute: number; n: number }>("rate");
    const n = rate?.minute === minute ? rate.n + 1 : 1;
    this.ctx.storage.kv.put("rate", { minute, n });
    if (n > RELAY_LIMITS.perMinute) return { status: 429, error: "rate-limited" };
    sql.exec(`DELETE FROM deliveries WHERE at < ?`, Date.now() - RELAY_LIMITS.keepMs);
    if ((sql.exec(`SELECT count(*) AS n FROM deliveries`).one().n as number) >= RELAY_LIMITS.waiting) return { status: 429, error: "backlog" };
    sql.exec(`INSERT INTO deliveries (at, headers, body) VALUES (?, ?, ?)`, Date.now(), JSON.stringify(headers.filter(([k]) => !DROPPED.test(k))), body);
    for (const wake of this.#waiters) wake();
    return { status: 202 };
  }

  #owned(user: string) {
    const meta = this.#meta();
    return !!meta && meta.owner === user;
  }

  /** The owner's host asks for what is waiting, holding the request up to `waitS` seconds when nothing is. */
  async pull(user: string, waitS: number): Promise<{ status: number; deliveries?: { seq: number; at: number; headers: [string, string][]; body: string }[] }> {
    if (!this.#owned(user)) return { status: 404 };
    const read = () =>
      this.ctx.storage.sql
        .exec(`SELECT seq, at, headers, body FROM deliveries ORDER BY seq LIMIT 20`)
        .toArray()
        .map((r) => ({ seq: r.seq as number, at: r.at as number, headers: JSON.parse(r.headers as string) as [string, string][], body: b64(new Uint8Array(r.body as ArrayBuffer)) }));
    let found = read();
    if (!found.length && waitS > 0) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.#waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, Math.min(waitS, RELAY_LIMITS.waitS) * 1000);
        this.#waiters.add(done);
      });
      // Removed while it waited (remove() wakes it): its rows are gone with it.
      if (!this.#owned(user)) return { status: 404 };
      found = read();
    }
    return { status: 200, deliveries: found };
  }

  /** The host handed these to the LiveWorker: they are gone. */
  ack(user: string, upTo: number): { status: number } {
    if (!this.#owned(user)) return { status: 404 };
    this.ctx.storage.sql.exec(`DELETE FROM deliveries WHERE seq <= ?`, upTo);
    return { status: 200 };
  }

  async remove(user: string): Promise<{ status: number }> {
    if (!this.#owned(user)) return { status: 404 };
    await this.ctx.storage.deleteAll();
    // A pull waiting here answers 404 now, not later on a table that is gone.
    for (const wake of this.#waiters) wake();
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
    return fail(r.error ?? "error", r.status === 404 ? "No such webhook." : r.status === 413 ? "Webhook bodies are capped at 1 MB." : "Too many deliveries are waiting; try again later.", r.status);
  }
  if (path !== "/cli/relay" && !path.startsWith("/cli/relay/")) return undefined;
  if (!user) return fail("signed-out", "Sign in with assistant-ui.", 401);
  if (path === "/cli/relay") {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    const id = rand(16);
    const { key }: { key: string } = await stub(id).create(user);
    return json({ id, url: `${origin}/api/cloud/hook/relay/${id}/${key}`, pull: `${origin}/api/cloud/cli/relay/${id}/pull` }, 201);
  }
  const m = /^\/cli\/relay\/([^/]+)(?:\/(pull|ack))?$/.exec(path);
  if (!m || !RELAY_ID.test(m[1]!)) return fail("not-found", "No such relay.", 404);
  const relay = stub(m[1]!);
  if (m[2] === "pull" && request.method === "GET") {
    const wait = Number(new URL(request.url).searchParams.get("wait") ?? RELAY_LIMITS.waitS);
    const r: { status: number; deliveries?: unknown[] } = await relay.pull(user, Number.isFinite(wait) ? Math.max(0, wait) : RELAY_LIMITS.waitS);
    return r.status === 200 ? json({ deliveries: r.deliveries }) : fail("not-found", "No such relay.", 404);
  }
  if (m[2] === "ack" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as { upTo?: unknown } | null;
    if (typeof body?.upTo !== "number") return fail("bad-request", "Send { upTo }.", 400);
    const r: { status: number } = await relay.ack(user, body.upTo);
    return r.status === 200 ? json({ ok: true }) : fail("not-found", "No such relay.", 404);
  }
  if (!m[2] && request.method === "DELETE") {
    const r: { status: number } = await relay.remove(user);
    return r.status === 204 ? new Response(null, { status: 204 }) : fail("not-found", "No such relay.", 404);
  }
  return fail("method", "Not allowed.", 405);
}
