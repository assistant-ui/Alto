// appOS's Atmosphere service (01-spec/10-atproto.md, cloud/atproto.ts): a person connects their Atmosphere account
// once, apps that declare appos.atproto call their PDS through appOS within that ceiling, and no app ever sees the
// session. The Atmosphere is the fake on the mock (tests/cloud/mock-atproto.ts). Same stack as api.spec.ts: the real
// workers under wrangler dev, no browser.
import { expect, test } from "@playwright/test";
import { DASHBOARD, MOCK, didKeyOf, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { FAKE_ATPROTO } from "./mock-atproto";

const uniq = () => Math.random().toString(36).slice(2, 10);
const JSON_HEADERS = { "content-type": "application/json" };
const DOCS = { collections: ["site.standard.document"], blobs: ["image/*"] };

const allow = (shell: Shell, did: string, ceiling: Record<string, unknown> = DOCS, allowed = true) =>
  shell.fetch("/api/cloud/atproto/apps", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ [did]: { allowed, ...ceiling } }) });

const frameCall = async (shell: Shell, app: string, request: unknown, atproto: unknown = DOCS) => {
  const res = await shell.fetch("/api/cloud/atproto/call", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ app, atproto, request }) });
  return { status: res.status, body: (await res.json()) as any };
};

const create = (title: string) => ({
  method: "POST",
  path: "/xrpc/com.atproto.repo.createRecord",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ repo: FAKE_ATPROTO.did, collection: "site.standard.document", record: { $type: "site.standard.document", title } }),
});

/** Settings' Connect, as the page does it: start, the PDS's sign-in, then finish with what it sent back. */
async function connect(shell: Shell, body: Record<string, unknown> = {}) {
  const start = await shell.fetch("/api/cloud/atproto/connect", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  expect(start.status, await start.clone().text()).toBe(200);
  const url = new URL(((await start.json()) as { url: string }).url);
  const back = await fetch(`${MOCK}/__mock/atproto/${url.host}${url.pathname}${url.search}`, { redirect: "manual" });
  const to = new URL(back.headers.get("location")!);
  // The PDS sends the browser back to Settings → Atmosphere.
  expect(`${to.origin}${to.pathname}`).toBe(`${DASHBOARD}/settings/atmosphere`);
  return shell.fetch("/api/cloud/atproto/connect", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ query: to.search.slice(1) }) });
}

const pdsCalls = async () => (await (await fetch(`${MOCK}/__control/atproto-calls`)).json()) as { nsid: string; scope?: string; status: number }[];

const PUBLISH_BACKEND = `
import { DurableObject } from "cloudflare:workers";
export class Probe extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const at = this.env.appos.atproto;
    try {
      if (url.pathname === "/whoami") return Response.json({ who: await at.whoami(), caller: Object.keys(this.env.appos.caller() ?? {}) });
      if (url.pathname === "/publish") {
        const made = await at.createRecord({ collection: "site.standard.document", record: { $type: "site.standard.document", title: url.searchParams.get("title") } });
        const rkey = made.uri.split("/").pop();
        return Response.json({ made, got: await at.getRecord({ collection: "site.standard.document", rkey }) });
      }
      if (url.pathname === "/post") return Response.json(await at.createRecord({ collection: "app.bsky.feed.post", record: {} }));
      if (url.pathname === "/missing") return Response.json(await at.getRecord({ collection: "site.standard.document", rkey: "nope" }));
      if (url.pathname === "/schedule") {
        await this.env.appos.schedule(1, {});
        return Response.json({ ok: true });
      }
      if (url.pathname === "/scheduled") return Response.json(this.ctx.storage.kv.get("scheduled") ?? null);
    } catch (e) {
      return Response.json({ code: e.code, status: e.status });
    }
    return new Response("probe");
  }
  async onSchedule() {
    try {
      this.ctx.storage.kv.put("scheduled", { who: await this.env.appos.atproto.whoami() });
    } catch (e) {
      this.ctx.storage.kv.put("scheduled", { code: e.code });
    }
  }
}
`;

test.describe("Atmosphere service", () => {
  test("Settings connects the linked Atmosphere account once, shows it, and disconnects; the session never comes back", async () => {
    const shell = await Shell.as(`alice-${uniq()}`, { atproto_did: FAKE_ATPROTO.did, atproto_handle: "old.handle.example.com" });
    const before = (await (await shell.fetch("/api/cloud/atproto")).json()) as any;
    expect(before).toEqual({ configured: true, linked: { did: FAKE_ATPROTO.did, handle: "old.handle.example.com" }, connected: null, apps: {} });

    // A sign-in someone else started, or an old one, is refused.
    const stray = await shell.fetch("/api/cloud/atproto/connect", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ query: "code=x&state=not-ours&iss=https://auth.atproto.test" }) });
    expect(stray.status).toBe(400);

    // No handle typed: appOS starts from the account accounts links.
    const done = await connect(shell);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ did: FAKE_ATPROTO.did, handle: FAKE_ATPROTO.handle });
    const after = (await (await shell.fetch("/api/cloud/atproto")).json()) as any;
    expect(after.connected).toMatchObject({ did: FAKE_ATPROTO.did, handle: FAKE_ATPROTO.handle, scope: "atproto" });
    expect(JSON.stringify(after)).not.toMatch(/"(at|rt)_/);

    expect((await Shell.anonymous().fetch("/api/cloud/atproto")).status).toBe(401);
    const off = await shell.fetch("/api/cloud/atproto", { method: "DELETE" });
    expect(await off.json()).toEqual({ revoked: true });
    expect(((await (await shell.fetch("/api/cloud/atproto")).json()) as any).connected).toBeNull();
  });

  test("the client metadata a PDS reads lists exactly the scope of each sign-in, and nothing appOS never asks for", async () => {
    const scope = "atproto repo:site.standard.document blob:image/*";
    const id = Buffer.from(scope).toString("base64url");
    const res = await fetch(`${DASHBOARD}/atproto-client/${id}.json`);
    expect(res.status).toBe(200);
    const meta = (await res.json()) as any;
    expect(meta).toMatchObject({
      client_id: `https://appos-test.assistant-ui.com/atproto-client/${id}.json`,
      scope,
      token_endpoint_auth_method: "private_key_jwt",
      dpop_bound_access_tokens: true,
      redirect_uris: ["https://appos-test.assistant-ui.com/settings/atmosphere"],
    });
    // Public keys only.
    expect(meta.jwks.keys).toHaveLength(1);
    expect(meta.jwks.keys[0].d).toBeUndefined();
    expect((await fetch(`${DASHBOARD}/atproto-client/${Buffer.from("atproto identity:*").toString("base64url")}.json`)).status).not.toBe(200);
  });

  test("an app's page writes within its ceiling after the person allows it, and the scope grows with what they allow", async () => {
    const shell = await Shell.as(`alice-${uniq()}`);
    const app = didKeyOf(await newSigner());
    expect((await frameCall(shell, app, create("x"))).body.error).toBe("not-connected");

    // Allowing the app connects with what it needs, by the handle the person types.
    expect((await connect(shell, { identifier: FAKE_ATPROTO.handle, atproto: DOCS })).status).toBe(200);
    expect(((await (await shell.fetch("/api/cloud/atproto")).json()) as any).connected.scope).toBe("atproto repo:site.standard.document blob:image/*");
    expect((await frameCall(shell, app, create("x"))).body.error).toBe("ask");
    expect((await frameCall(shell, app, create("x"), null)).body.error).toBe("not-declared");
    expect((await allow(shell, app)).status).toBe(200);

    const made = await frameCall(shell, app, { ...create("Hello"), headers: { "content-type": "application/json", authorization: "Bearer stolen" } });
    expect(made.status).toBe(200);
    expect(made.body.status).toBe(200);
    expect(JSON.parse(made.body.body).uri).toMatch(new RegExp(`^at://${FAKE_ATPROTO.did}/site.standard.document/`));
    expect((await frameCall(shell, app, { path: `/xrpc/com.atproto.repo.listRecords?repo=${FAKE_ATPROTO.did}&collection=site.standard.document` })).body.status).toBe(200);
    // A blob of a declared type, through the binary route.
    const blob = await shell.fetch(`/api/cloud/atproto/blob?${new URLSearchParams({ app, atproto: JSON.stringify(DOCS) })}`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array([137, 80, 78, 71]) });
    expect(JSON.parse(((await blob.json()) as any).body).blob.mimeType).toBe("image/png");

    // Outside the ceiling, or on the PDS's other methods: never.
    const post = { ...create("x"), body: JSON.stringify({ repo: FAKE_ATPROTO.did, collection: "app.bsky.feed.post", record: {} }) };
    expect((await frameCall(shell, app, post)).body.error).toBe("scope");
    expect((await frameCall(shell, app, { path: "/xrpc/com.atproto.server.getSession" })).body.error).toBe("bad-request");
    expect((await frameCall(shell, app, { ...create("x"), body: JSON.stringify({ repo: "did:plc:someoneelse0000000000000", collection: "site.standard.document", record: {} }) })).body.error).toBe("bad-request");

    // A newer build declares posts: asked again, then a sign-in that allows more.
    const wider = { ...DOCS, collections: [...DOCS.collections, "app.bsky.feed.post"] };
    expect((await frameCall(shell, app, post, wider)).body.error).toBe("ask");
    await allow(shell, app, wider);
    expect((await frameCall(shell, app, post, wider)).body.error).toBe("more-scope");
    expect((await connect(shell)).status).toBe(200);
    expect((await frameCall(shell, app, post, wider)).body.status).toBe(200);

    // Turned off.
    await allow(shell, app, wider, false);
    expect((await frameCall(shell, app, create("x"), wider)).body.error).toBe("denied");
    expect(JSON.stringify(made.body)).not.toMatch(/"(at|rt)_/);
    // What reached the PDS for posts carried the scope that allows them.
    expect((await pdsCalls()).filter((c) => c.nsid === "com.atproto.repo.createRecord" && c.status === 200).at(-1)!.scope).toContain("app.bsky.feed.post");
  });

  test("a LiveWorker publishes as the person calling it, and as no one from a schedule", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: PUBLISH_BACKEND, appos: { atproto: DOCS } });
    const alice = await Shell.as(`alice-${uniq()}`, { atproto_did: FAKE_ATPROTO.did });
    const frame = await Frame.open(alice, app, "1.0.0");
    const file = await frame.liveWorker();

    // Linked in accounts, not yet allowed: whoami asks first.
    expect((await alice.fetch("/api/cloud/atproto")).status).toBe(200);
    expect((await frame.json(`${file}/whoami`)).body).toMatchObject({ code: "ask" });
    await allow(alice, app.did);
    // whoami answers from the link before any sign-in; the caller the app sees carries no ticket.
    const who = (await frame.json(`${file}/whoami`)).body;
    expect(who.who).toEqual({ did: FAKE_ATPROTO.did });
    expect(who.caller).not.toContain("ticket");
    expect((await frame.json(`${file}/publish?title=Hi`)).body).toMatchObject({ code: "not-connected" });

    expect((await connect(alice)).status).toBe(200);
    const published = (await frame.json(`${file}/publish?title=Hi`)).body;
    expect(published.got.value).toMatchObject({ title: "Hi" });
    expect((await frame.json(`${file}/whoami`)).body.who).toEqual({ did: FAKE_ATPROTO.did, handle: FAKE_ATPROTO.handle });
    // The PDS's own error comes back by name.
    expect((await frame.json(`${file}/missing`)).body).toEqual({ code: "RecordNotFound", status: 400 });
    expect((await frame.json(`${file}/post`)).body).toMatchObject({ code: "scope" });

    await frame.json(`${file}/schedule`);
    await expect.poll(async () => (await frame.json(`${file}/scheduled`)).body, { timeout: 15_000 }).toEqual({ code: "no-caller" });
  });

  test("an app that doesn't declare appos.atproto gets nothing, and a made-up ticket is dropped", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: PUBLISH_BACKEND });
    const shell = await Shell.as(`alice-${uniq()}`, { atproto_did: FAKE_ATPROTO.did });
    await shell.fetch("/api/cloud/atproto");
    await allow(shell, app.did);
    const frame = await Frame.open(shell, app, "1.0.0");
    const file = await frame.liveWorker();
    expect((await frame.json(`${file}/whoami`)).body).toMatchObject({ code: "not-declared" });
    expect((await frame.json(`${file}/whoami`, { headers: { "x-appos-ticket": "a".repeat(32) } })).body.code).toBe("not-declared");
  });
});
