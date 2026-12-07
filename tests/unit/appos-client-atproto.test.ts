// appos-client's appos.atproto (01-spec/10-atproto.md): the page's way to the person's Atmosphere account, against a
// fake shell that answers appos:atproto the way appOS does (whoami, the PDS's answer, or a refusal code) and a fake
// PDS behind it that answers from what it was sent.
import { afterEach, describe, expect, it, vi } from "vitest";

const SHELL = "http://localhost:10031";
const DID = "did:plc:alice";

type XrpcRequest = { method: string; path: string; headers: Record<string, string>; body: string | ArrayBuffer | null };
type Reply = { answer: { status: number; headers: Record<string, string>; body: string } } | { whoami: { did: string; handle?: string } | null } | { error: string; message: string };

/** A frame under a shell whose appos:atproto answers come from `shell`. What crosses postMessage is cloned, transfers detach. */
function fakeFrame(shell: (request: { whoami: true } | XrpcRequest) => Reply) {
  const listeners = new Set<(e: unknown) => void>();
  const send = (data: unknown) => {
    for (const fn of [...listeners]) fn({ source: parent, origin: SHELL, data });
  };
  const parent = {
    postMessage(data: Record<string, unknown>, _origin: string, transfer: Transferable[] = []) {
      const got = structuredClone(data, { transfer }) as { type: string; id: string; request: { whoami: true } | XrpcRequest };
      if (got.type !== "appos:atproto") return;
      queueMicrotask(() => send({ type: "appos:atproto:reply", id: got.id, ...shell(got.request) }));
    },
  };
  const win: Record<string, unknown> = {
    parent,
    addEventListener: (_: string, fn: (e: unknown) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn),
  };
  const globals = {
    window: win,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    location: { ancestorOrigins: [SHELL], hash: "", search: "", pathname: "/", href: "http://k1.localhost:10032/" },
    document: { title: "Test", referrer: "", documentElement: { dataset: { apposColorScheme: "light" }, style: {}, classList: { toggle() {} } } },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  return { globals, send };
}

/** A PDS for `did` behind the shell: records by collection/rkey, blobs echoed back, other paths echo what came. */
function fakePds(account: () => { did: string; handle?: string } | null) {
  const records = new Map<string, Record<string, unknown>>();
  const json = (status: number, body: unknown, headers: Record<string, string> = {}): Reply => ({
    answer: { status, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) },
  });
  return (request: { whoami: true } | XrpcRequest): Reply => {
    if ("whoami" in request) return { whoami: account() };
    const url = new URL(request.path, "https://pds.test");
    const nsid = url.pathname.slice("/xrpc/".length);
    if (nsid === "com.atproto.repo.createRecord" || nsid === "com.atproto.repo.putRecord") {
      const input = JSON.parse(request.body as string) as { repo: string; collection: string; rkey?: string; record: Record<string, unknown> };
      const uri = `at://${input.repo}/${input.collection}/${input.rkey ?? "3kself"}`;
      records.set(uri, input.record);
      return json(200, { uri, cid: "bafyrecord" });
    }
    if (nsid === "com.atproto.repo.getRecord") {
      const q = url.searchParams;
      const uri = `at://${q.get("repo")}/${q.get("collection")}/${q.get("rkey")}`;
      const value = records.get(uri);
      return value ? json(200, { uri, cid: "bafyrecord", value }) : json(400, { error: "RecordNotFound", message: `Could not locate record: ${uri}` });
    }
    if (nsid === "com.atproto.repo.uploadBlob") {
      const bytes = request.body as ArrayBuffer;
      return json(200, { blob: { $type: "blob", ref: { $link: "bafyblob" }, mimeType: request.headers["content-type"], size: bytes.byteLength } });
    }
    return json(401, { error: "AuthMissing", proxy: request.headers["atproto-proxy"] ?? null, method: request.method }, { "www-authenticate": "DPoP" });
  };
}

async function load(frame: ReturnType<typeof fakeFrame>) {
  for (const [k, v] of Object.entries(frame.globals)) vi.stubGlobal(k, v);
  return (await import("../../packages/appos-client/src/index")).appos;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("appos.atproto.whoami", () => {
  it("answers the person's account, or null when they have none in appOS", async () => {
    let who: { did: string; handle?: string } | null = { did: DID, handle: "alice.test" };
    const appos = await load(fakeFrame(fakePds(() => who)));
    expect(await appos.atproto.whoami()).toEqual({ did: DID, handle: "alice.test" });

    vi.resetModules();
    who = null;
    const fresh = await load(fakeFrame(fakePds(() => who)));
    expect(await fresh.atproto.whoami()).toBeNull();
  });

  it("keeps the account for the page until appOS says it changed, then asks again and calls onChange", async () => {
    let who = { did: DID };
    const frame = fakeFrame(fakePds(() => who));
    const appos = await load(frame);
    expect(await appos.atproto.whoami()).toEqual({ did: DID });
    who = { did: "did:plc:bob" };
    expect(await appos.atproto.whoami()).toEqual({ did: DID });

    let changes = 0;
    const off = appos.atproto.onChange(() => changes++);
    frame.send({ type: "appos:atproto-changed" });
    expect(changes).toBe(1);
    expect(await appos.atproto.whoami()).toEqual({ did: "did:plc:bob" });

    off();
    frame.send({ type: "appos:atproto-changed" });
    expect(changes).toBe(1);
  });
});

describe("appos.atproto records", () => {
  it("writes to the person's own repo and answers the PDS's JSON", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const record = { $type: "site.standard.document", title: "Hi" };
    const out = await appos.atproto.createRecord({ collection: "site.standard.document", record, rkey: "one" });
    expect(out).toEqual({ uri: `at://${DID}/site.standard.document/one`, cid: "bafyrecord" });
    expect(await appos.atproto.getRecord({ collection: "site.standard.document", rkey: "one" })).toEqual({ uri: out.uri, cid: "bafyrecord", value: record });
  });

  it("throws the PDS's error name as the code, with its status", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const err = await appos.atproto.getRecord({ collection: "site.standard.document", rkey: "gone" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: "CloudError", code: "RecordNotFound", status: 400, message: `Could not locate record: at://${DID}/site.standard.document/gone` });
  });

  it("throws not-connected when the person has no Atmosphere account in appOS", async () => {
    const appos = await load(fakeFrame(fakePds(() => null)));
    await expect(appos.atproto.createRecord({ collection: "site.standard.document", record: {} })).rejects.toMatchObject({ code: "not-connected" });
    await expect(appos.atproto.agent()).rejects.toMatchObject({ code: "not-connected" });
  });

  it("throws appOS's refusal codes, and asks again after one", async () => {
    let refusal: string | undefined = "ask";
    const pds = fakePds(() => ({ did: DID }));
    const appos = await load(fakeFrame((request) => (refusal ? { error: refusal, message: `refused: ${refusal}` } : pds(request))));
    for (const code of ["ask", "denied", "scope", "more-scope", "reconnect", "not-declared", "too-large"]) {
      refusal = code;
      await expect(appos.atproto.listRecords({ collection: "site.standard.document" })).rejects.toMatchObject({ name: "CloudError", code, message: `refused: ${code}` });
    }
    refusal = undefined;
    expect((await appos.atproto.agent()).did).toBe(DID);
  });
});

describe("appos.atproto.fetchHandler", () => {
  it("answers the PDS's Response as it is and sends atproto-proxy and content-type on", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const res = await appos.atproto.fetchHandler("/xrpc/dev.knotless.getFeed?limit=5", {
      method: "GET",
      headers: new Headers({ "atproto-proxy": "did:web:knotless.dev#knotless_appview", "content-type": "application/json" }),
    });
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("DPoP");
    expect(await res.json()).toEqual({ error: "AuthMissing", proxy: "did:web:knotless.dev#knotless_appview", method: "GET" });
  });

  it("is what agent() carries, with the person's DID", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const agent = await appos.atproto.agent();
    expect(agent.did).toBe(DID);
    expect((await agent.fetchHandler("/xrpc/dev.knotless.getFeed", {})).status).toBe(401);
  });
});

describe("appos.atproto.uploadBlob", () => {
  it("sends a Blob as bytes of its own type and answers the ref", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const { blob } = await appos.atproto.uploadBlob(new Blob([new Uint8Array(3)], { type: "image/png" }));
    expect(blob).toEqual({ $type: "blob", ref: { $link: "bafyblob" }, mimeType: "image/png", size: 3 });
  });

  it("sends only a typed array's own bytes, and leaves the caller's buffer whole", async () => {
    const appos = await load(fakeFrame(fakePds(() => ({ did: DID }))));
    const buffer = new ArrayBuffer(10);
    expect((await appos.atproto.uploadBlob(new Uint8Array(buffer, 2, 4), "image/jpeg")).blob).toMatchObject({ mimeType: "image/jpeg", size: 4 });
    expect((await appos.atproto.uploadBlob(buffer, "video/mp4")).blob).toMatchObject({ mimeType: "video/mp4", size: 10 });
    expect(buffer.byteLength).toBe(10);
  });
});
