// appOS's own production apps, as appOS publishes them: their newest signed bundles (did:web, checked against the DID
// document on its domain), sent to apposd by the shell's own client and run in boxes. Needs the internet.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { innerBundle, sha512Hex, type HostedApp } from "../src/kit.ts";
import { type Host, type Shell, type SignedIn, rpc, signIn, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;

before(async () => {
  host = await startHost();
  shell = await startShell();
  me = await signIn(host, shell);
});
after(async () => {
  await host?.close();
  await shell?.close();
});

/** The newest build an app's update feed lists, as the shell would get it. */
async function published(feed: string): Promise<{ app: HostedApp; did: string; version: string }> {
  const { versions } = (await (await fetch(feed)).json()) as { versions: { version: string; src: string; hash: string }[] };
  const newest = versions[0]!;
  const bytes = new Uint8Array(await (await fetch(newest.src)).arrayBuffer());
  assert.equal(await sha512Hex(innerBundle(bytes)), newest.hash, "the feed's hash is the bundle's");
  const did = decodeURIComponent(new URL(newest.src).pathname.split("/")[1]!);
  return { app: { did, bundle: bytes.slice().buffer }, did, version: newest.version };
}

test("Markdown, appOS's own build, runs here", async () => {
  const markdown = await published("https://appos.assistant-ui.workers.dev/apps/markdown/updates.json");
  assert.match(markdown.did, /^did:web:appos\.assistant-ui\.workers\.dev:/);
  const { id } = await me.client.create(markdown.app, "Doc");
  assert.deepEqual(await rpc(me, markdown.app, id, "write", "# Hello from apposd"), { rev: 1 });
  assert.equal(await rpc(me, markdown.app, id, "title"), "Hello from apposd");
  console.log(`markdown ${markdown.version} (${markdown.did}) ran`);
});

test("Draw, published under its maker's own domain, runs here", async () => {
  const draw = await published("https://appos.assistant-ui.workers.dev/apps/draw/updates.json");
  const { id } = await me.client.create(draw.app, "Board");
  assert.deepEqual(await rpc(me, draw.app, id, "strokes", 0), { strokes: [] });
  console.log(`draw ${draw.version} (${draw.did}) ran`);
});

test("the production appOS shell's client document is one apposd takes", async () => {
  const shell = "https://appos.assistant-ui.workers.dev";
  const u = new URL(`${host.origin}/authorize`);
  const q = {
    response_type: "code",
    client_id: `${shell}/oauth-client.json`,
    redirect_uri: `${shell}/accounts`,
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    state: "s",
  };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const res = await fetch(u, { redirect: "manual" });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<b>appOS<\/b> \(https:\/\/appos\.assistant-ui\.workers\.dev\) wants to run apps on this machine/);
  assert.match(res.headers.get("content-security-policy") ?? "", /form-action 'self' https:\/\/appos\.assistant-ui\.workers\.dev/);
});

test("a DID document whose name points at a private address isn't fetched", async () => {
  const markdown = await published("https://appos.assistant-ui.workers.dev/apps/markdown/updates.json");
  const local = await startHost({ lookup: async () => ["10.0.0.1"] });
  try {
    const other = await signIn(local, shell);
    await assert.rejects(other.client.create(markdown.app, "Doc"), (e: Error & { code?: string }) => e.code === "publisher-unavailable");
    assert.deepEqual(local.host.store.builds(markdown.did), []);
  } finally {
    await local.close();
  }
});
