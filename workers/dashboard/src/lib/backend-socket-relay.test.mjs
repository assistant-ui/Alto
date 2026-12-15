// node --test workers/dashboard/src/lib/backend-socket-relay.test.mjs
// The deprecated socket relay (backend.ts doSocket), kept until Jan 14, 2027 for apps built on appos-client 0.0.34 and
// older, whose backend.connect still posts { op: "ws" } on the shell's port: the shell opens the socket to the cloud
// with the app's token and build, and relays open, messages both ways and close. backend.ts runs through Vite with the
// shell's account and cloud stood in for (signed in, a token, the build held).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const STUBS = {
  "/src/lib/cloud.ts": `
    export class CloudError extends Error { constructor(code, message) { super(message); this.code = code; } }
    export const loadAccount = async () => ({ status: "signed-in" });
    export const appToken = async () => ({ token: "app-token" });
    export const ensureUploaded = async () => {};
    export const forgetUploaded = () => {};
    export const dropCloudTreeCache = () => {};
    export const liveWorkerLink = () => undefined;`,
  "/src/lib/swbn/verify.ts": `export const bundleHash = async () => "h".repeat(64);`,
  "/src/lib/hosted.ts": `export const appBytes = async () => new ArrayBuffer(0); export const isHosted = () => false;`,
  "/src/lib/live-workers/hosts.ts": `export const createLiveWorker = async () => { throw new Error("no"); }; export const liveWorkerHosts = () => []; export const routeLiveWorker = () => undefined;`,
  "/src/lib/swbn/integrity.ts": `export const innerBundle = () => undefined;`,
  "/src/lib/swbn/manifest.ts": `export const readManifest = () => ({});`,
};

let server;
let serveBackend;
const opened = [];
before(async () => {
  globalThis.location = new URL("https://appos.example/");
  globalThis.WebSocket = class FakeSocket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    protocol = "";
    sent = [];
    constructor(url, protocols) {
      super();
      this.url = String(url);
      this.protocols = protocols;
      opened.push(this);
      queueMicrotask(() => {
        this.readyState = 1;
        this.protocol = "appos";
        this.onopen?.();
      });
    }
    send(data) {
      this.sent.push(data);
    }
    close(code = 1000, reason = "") {
      this.readyState = 3;
      this.onclose?.({ code, reason, wasClean: true });
    }
  };
  server = await createServer({
    root: new URL("../..", import.meta.url).pathname,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    plugins: [
      {
        name: "stub-shell",
        enforce: "pre",
        load(id) {
          for (const [end, code] of Object.entries(STUBS)) if (id.endsWith(end)) return code;
        },
      },
    ],
  });
  ({ serveBackend } = await server.ssrLoadModule("/src/lib/backend.ts"));
});
after(() => server?.close());

/** The app's end of the port, as appos-client 0.0.34 used it: what the shell sent back, in order. */
function oldClient() {
  const channel = new MessageChannel();
  const heard = [];
  const waiters = [];
  channel.port1.onmessage = (e) => {
    heard.push(e.data);
    for (const w of waiters.splice(0)) w();
  };
  const next = async (op) => {
    for (;;) {
      const m = heard.find((x) => x.op === op);
      if (m) return heard.splice(heard.indexOf(m), 1)[0];
      await new Promise((done) => waiters.push(done));
    }
  };
  return { port: channel.port1, shellPort: channel.port2, next, close: () => channel.port1.close() };
}

test("an old client's backend.connect: the shell opens it with the app's token and build, and relays it both ways", async () => {
  const app = { did: "did:web:example.com:apps:chat", version: "1.2", build: 7, bundle: new ArrayBuffer(0) };
  const c = oldClient();
  const stop = serveBackend(c.shellPort, async () => app);
  try {
    c.port.postMessage({ op: "ws", id: 1, path: "/actor/cloud-Chat-k1/live", protocols: ["chat.v1"] });
    const open = await c.next("ws-open");
    assert.deepEqual(open, { op: "ws-open", id: 1, protocol: "" });
    const ws = opened.at(-1);
    const url = new URL(ws.url);
    assert.equal(`${url.protocol}//${url.host}${url.pathname}`, "wss://appos.example/api/cloud/app/v1/actor/cloud-Chat-k1/live");
    assert.equal(url.searchParams.get("appos_b"), "7");
    assert.equal(url.searchParams.get("appos_h"), "h".repeat(64));
    assert.deepEqual(ws.protocols, ["appos", "appos.bearer.app-token", "chat.v1"]);

    c.port.postMessage({ op: "ws-send", id: 1, data: "hello" });
    await new Promise((done) => setTimeout(done, 10));
    assert.deepEqual(ws.sent, ["hello"]);
    ws.onmessage({ data: "hi back" });
    assert.deepEqual(await c.next("ws-message"), { op: "ws-message", id: 1, data: "hi back" });

    c.port.postMessage({ op: "ws-close", id: 1, code: 1000, reason: "bye" });
    assert.deepEqual(await c.next("ws-close"), { op: "ws-close", id: 1, code: 1000, reason: "bye", clean: true });
  } finally {
    stop();
    c.close();
  }
});

test("a live connection to a file on another host is refused, as before", async () => {
  const c = oldClient();
  const stop = serveBackend(c.shellPort, async () => ({ did: "did:web:x", bundle: new ArrayBuffer(0) }));
  try {
    c.port.postMessage({ op: "ws", id: 2, path: "/actor/home.example.com-Chat-k1/live", protocols: [] });
    const err = await c.next("error");
    assert.equal(err.code, "unsupported");
  } finally {
    stop();
    c.close();
  }
});
