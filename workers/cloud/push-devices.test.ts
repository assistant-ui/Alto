// node --test workers/cloud/push-devices.test.ts
// Settings lists a person's devices with notifications on and removes one from another device (a lost or stolen one):
// shell-entry.ts pushRoute and the Inbox (worker.ts), in workerd (Miniflare, wrangler's own copy), as each person signed
// in. A person sees and removes only their own devices, never an endpoint or a key, and a removed device gets no more
// pushes. The push services are the test's (outboundService); each notice's pushes are all sent once the Inbox logs
// its "push" event.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";
import { toBase64Url } from "../dashboard/src/lib/swbn/keys.ts";

const APP = "did:web:notes.example.com";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

let mf: { dispatchFetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> };
/** The paths of the pushes the push service took, in order. */
const pushed: string[] = [];
let onPushLog: ((e: { devices: number; sent: number }) => void) | undefined;

/** A browser's subscription: a fresh P-256 key and auth secret, at its own endpoint on Chrome's push service. */
async function subscription(name: string, userAgent?: string) {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)));
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh, auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))) }, ...(userAgent ? { userAgent } : {}) };
}

/** A call to /push… as `user`, signed in. */
async function as(user: string, method: string, path: string, body?: unknown) {
  const res = await mf.dispatchFetch(`http://cloud${path}`, { method, headers: { "x-user": user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return { text, json: JSON.parse(text) };
}
const list = async (user: string) => (await as(user, "GET", "/push/devices")).json.devices as { id: string; at: number; label?: string }[];

/** An app's notice to `user`, pushed (notify()): the paths its pushes went to, once all are sent. */
async function notify(user: string): Promise<string[]> {
  const from = pushed.length;
  const logged = new Promise<{ devices: number; sent: number }>((resolve) => (onPushLog = resolve));
  const res = await mf.dispatchFetch("http://cloud/notify", { method: "POST", headers: { "x-user": user } });
  assert.equal(res.status, 200, await res.text());
  const e = await logged;
  assert.equal(e.sent, e.devices);
  return pushed.slice(from).sort();
}

before(async () => {
  const cloud = (
    await build({
      stdin: { contents: `export * as cloud from "./worker.ts"; export { pushRoute } from "./shell-entry.ts";`, resolveDir: "workers/cloud", loader: "ts" },
      bundle: true,
      write: false,
      format: "esm",
      platform: "neutral",
      mainFields: ["module", "main"],
      conditions: ["workerd", "worker", "browser", "import"],
      external: ["cloudflare:*", "node:*"],
      logLevel: "error",
    })
  ).outputFiles[0]!.text;
  const classes = ["AppRunner", "AppStore", "KeyStore", "Inbox", "LiveFile", "FileQuota", "AiAccount", "HookRelay", "SignInRenewals", "Drive", "Directory", "OAuthClients", "Workspace", "GithubAccount", "MintStore", "DbatStore"];
  const entrypoints = ["Gateway", "Tail", "InstanceApi", "AppEntry", "ShellEntry"];
  // ShellEntry signs the person in, then hands /push… to pushRoute as them: here the test names them (x-user).
  const main = `import { cloud, pushRoute } from "./cloud.js";
${[...classes, ...entrypoints].map((c) => `export const ${c} = cloud.${c};`).join("\n")}
export default {
  async fetch(request, env, ctx) {
    const user = request.headers.get("x-user");
    const path = new URL(request.url).pathname;
    try {
      if (path === "/notify") {
        await ctx.exports.Inbox.getByName(user).add({ app: ${JSON.stringify(APP)}, title: "New comment", at: Date.now() }, true);
        return Response.json({ ok: true });
      }
      return await pushRoute(request, path, user, env, ctx.exports);
    } catch (e) {
      return new Response(String((e && e.stack) || e), { status: 500 });
    }
  },
};`;
  const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  const { Miniflare } = await import(createRequire(createRequire(import.meta.url).resolve("wrangler/package.json")).resolve("miniflare"));
  mf = new Miniflare({
    handleStructuredLogs: ({ message }: { message: string }) => {
      try {
        const e = JSON.parse(message);
        if (e?.event === "push") onPushLog?.(e);
      } catch {}
    },
    workers: [
      {
        config: {
          name: "cloud",
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["nodejs_compat", "experimental"],
          manifest: { mainModule: "main.js", modules: { "main.js": { type: "esm", contents: main }, "cloud.js": { type: "esm", contents: cloud } } },
          env: {
            LOADER: { type: "worker-loader" },
            BLOBS: { type: "r2", name: "blobs" },
            BUNDLES: { type: "r2", name: "bundles" },
            APPOS_SHELL_ORIGINS: { type: "text", value: "https://appos.example.test" },
            APPOS_VAPID_KEY: { type: "text", value: JSON.stringify({ kty, crv, x, y, d }) },
          },
          exports: Object.fromEntries(classes.map((c) => [c, { type: "durable-object", storage: "sqlite" }])),
        },
        // Chrome's push service: it takes every push.
        dev: {
          outboundService: {
            type: "fetcher",
            handler: (request: Request) => {
              const url = new URL(request.url);
              if (url.origin !== "https://fcm.googleapis.com") return new Response("not found", { status: 404 });
              pushed.push(url.pathname);
              return new Response(null, { status: 201 });
            },
          },
        },
      },
    ],
  });
  await as("ana", "PUT", "/push/apps", { [APP]: { allowed: true, name: "Notes" } });
  await as("bo", "PUT", "/push/apps", { [APP]: { allowed: true, name: "Notes" } });
});
after(() => mf?.dispose());

test("a person lists and removes only their own devices, and a removed device gets no more pushes", async () => {
  const laptop = await subscription("ana-laptop", MAC_CHROME);
  const phone = await subscription("ana-phone", IPHONE_APP);
  const old = await subscription("ana-old");
  const tablet = await subscription("bo-tablet", MAC_CHROME);
  for (const s of [old, laptop, phone]) await as("ana", "PUT", "/push/devices", s);
  await as("bo", "PUT", "/push/devices", tablet);

  // Ana's devices, newest first, each by an id with when it was turned on and its label: no endpoint and no key.
  const res = await as("ana", "GET", "/push/devices");
  for (const s of [laptop, phone, old]) for (const secret of [s.endpoint, s.keys.p256dh, s.keys.auth]) assert.ok(!res.text.includes(secret), `GET /push/devices sends ${secret}`);
  const mine = res.json.devices as { id: string; at: number; label?: string }[];
  assert.deepEqual(
    mine.map((d) => d.label ?? null),
    ["iPhone", "Chrome on Mac", null],
  );
  for (const d of mine) {
    assert.deepEqual(Object.keys(d).sort(), d.label ? ["at", "id", "label"] : ["at", "id"]);
    assert.match(d.id, /^[\w-]{16}$/);
    assert.ok(d.at > 0);
  }
  const [phoneId, laptopId, oldId] = mine.map((d) => d.id) as [string, string, string];
  const theirs = await list("bo");
  assert.equal(theirs.length, 1);
  const tabletId = theirs[0]!.id;

  // Each pushes: Ana's three, and Bo's tablet only for Bo.
  assert.deepEqual(await notify("ana"), ["/fcm/send/ana-laptop", "/fcm/send/ana-old", "/fcm/send/ana-phone"]);
  assert.deepEqual(await notify("bo"), ["/fcm/send/bo-tablet"]);

  // Neither removes the other's device by its id.
  await as("ana", "DELETE", `/push/devices/${tabletId}`);
  await as("bo", "DELETE", `/push/devices/${laptopId}`);
  assert.deepEqual((await list("bo")).map((d) => d.id), [tabletId]);
  assert.deepEqual((await list("ana")).map((d) => d.id), [phoneId, laptopId, oldId]);

  // Ana's laptop is stolen: from her phone she removes it, and it gets nothing more. Bo's tablet still gets his.
  await as("ana", "DELETE", `/push/devices/${laptopId}`);
  assert.deepEqual((await list("ana")).map((d) => d.id), [phoneId, oldId]);
  assert.deepEqual(await notify("ana"), ["/fcm/send/ana-old", "/fcm/send/ana-phone"]);
  assert.deepEqual(await notify("bo"), ["/fcm/send/bo-tablet"]);

  // Removing it again changes nothing.
  await as("ana", "DELETE", `/push/devices/${laptopId}`);
  assert.deepEqual((await list("ana")).map((d) => d.id), [phoneId, oldId]);
});
