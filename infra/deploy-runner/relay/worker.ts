// appos-deploy-hook: GitHub's push webhook for assistant-ui/appOS, relayed to the deploy runner (../runner.mjs), which
// keeps a WebSocket open to it from wherever it runs, so the runner needs no address of its own.
//   POST /github   GitHub's push delivery, sent whole (body and signature header) to every runner connected; the last
//                  one is kept for a runner that connects later. The runner checks the signature: the relay holds no
//                  secret, so it has none to set or leak, and a forged delivery reaches no further than the runner's
//                  check (which, even passed, only makes it deploy what main is on GitHub).
//   GET  /runner   a runner's WebSocket, with ?key=<its key>: one whose SHA-256 is RUNNER_KEY_SHA256 (wrangler.jsonc),
//                  so only the runner hears what's pushed (a private repo's commits).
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

  async deliver(d: Delivery) {
    await this.ctx.storage.put("last", d);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        ws.send(JSON.stringify(d));
      } catch {}
    }
    return sockets.length;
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
      const runners = await relay.deliver({ event, delivery: req.headers.get("x-github-delivery") ?? "", signature, body });
      return Response.json({ runners }, { status: 202 });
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
