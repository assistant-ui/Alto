// appos-deploy-hook: GitHub's push webhook for assistant-ui/appOS, relayed to the deploy runner (../runner.mjs), which
// keeps a WebSocket open to it from wherever it runs, so the runner needs no address of its own.
//   POST /github   GitHub's push delivery, sent whole (body and signature header) to every runner connected; the last
//                  one is kept for a runner that connects later. Only one signed with the webhook's secret: the relay
//                  checks it, with the secret the runner hands it on each connect (kept in the Durable Object's
//                  storage; never in its config or code), and the runner checks it again. Before any runner has
//                  connected, nothing is accepted (503).
//   GET  /runner   a runner's WebSocket, with ?key=<its key>: one whose SHA-256 is RUNNER_KEY_SHA256 (wrangler.jsonc),
//                  so only the runner hears what's pushed (a private repo's commits). Its first message is the
//                  webhook's secret, {"secret": "…"}.
//   GET  /         how many runners are connected.
// One Durable Object holds the sockets, hibernating between messages ("ping" is answered without waking it).
import { DurableObject } from "cloudflare:workers";

type Env = { RUNNER_KEY_SHA256: string; RELAY: DurableObjectNamespace<Relay> };
type Delivery = { event: string; delivery: string; signature: string; body: string };

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (data: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(data)));
/** GitHub's push payloads are a few KB; anything past this isn't one. */
const MAX_BODY = 1 << 20;
function same(a: string, b: string) {
  const x = enc.encode(a);
  const y = enc.encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

export class Relay extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** A runner's WebSocket (the Worker checked its key): over fetch, as a 101 can't come back over RPC. */
  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const last = await this.ctx.storage.get<Delivery>("last");
    if (last) server.send(JSON.stringify(last));
    return new Response(null, { status: 101, webSocket: client });
  }

  /** A runner's message: the webhook's secret ("ping" is answered without waking this). */
  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    try {
      const { secret } = JSON.parse(message) as { secret?: unknown };
      if (typeof secret === "string" && secret) await this.ctx.storage.put("secret", secret);
    } catch {}
  }

  /** Whether the delivery is signed with the webhook's secret: undefined when no runner has said it yet. */
  async signed(body: string, signature: string): Promise<boolean | undefined> {
    const secret = await this.ctx.storage.get<string>("secret");
    if (!secret) return undefined;
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return same(`sha256=${hex(await crypto.subtle.sign("HMAC", key, enc.encode(body)))}`, signature);
  }

  async deliver(d: Delivery) {
    const ok = await this.signed(d.body, d.signature);
    if (ok !== true) return { refused: ok === undefined ? "no runner has connected yet" : "bad signature" };
    await this.ctx.storage.put("last", d);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        ws.send(JSON.stringify(d));
      } catch {}
    }
    return { runners: sockets.length };
  }

  runners() {
    return this.ctx.getWebSockets().length;
  }

  webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code);
    } catch {}
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const relay = env.RELAY.get(env.RELAY.idFromName("appOS"));
    if (url.pathname === "/github" && req.method === "POST") {
      const event = req.headers.get("x-github-event") ?? "";
      if (event !== "push") return new Response(null, { status: 204 });
      const signature = req.headers.get("x-hub-signature-256") ?? "";
      const body = await req.text();
      if (!signature.startsWith("sha256=") || body.length > MAX_BODY) return new Response("not a signed push", { status: 400 });
      const r = await relay.deliver({ event, delivery: req.headers.get("x-github-delivery") ?? "", signature, body });
      if ("refused" in r) return new Response(r.refused, { status: r.refused === "bad signature" ? 401 : 503 });
      return Response.json(r, { status: 202 });
    }
    if (url.pathname === "/runner") {
      if (req.headers.get("upgrade") !== "websocket") return new Response("a WebSocket", { status: 426 });
      if (!same(await sha256(url.searchParams.get("key") ?? ""), env.RUNNER_KEY_SHA256)) return new Response("no", { status: 403 });
      return relay.fetch(new Request("https://relay/connect", { headers: req.headers }));
    }
    if (url.pathname === "/" && req.method === "GET") return Response.json({ runners: await relay.runners() });
    return new Response("not found", { status: 404 });
  },
};
