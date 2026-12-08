// appOS's Atmosphere service rules (cloud/atproto.ts): appos.atproto in the manifest (src/lib/swbn/manifest.ts), the
// ceiling a call runs under, the PDS scope that covers a set of grants, what an app may send to the user's PDS, the
// client metadata paths, and the test env's fetch.
import { describe, expect, it } from "vitest";
import { BundleBuilder } from "wbn";
import {
  ATPROTO_CALLBACK_PATH,
  AtprotoRefusal,
  MAX_ATPROTO_BLOB,
  MAX_ATPROTO_BODY,
  TEST_ATPROTO_CLIENT,
  atprotoFetch,
  checkRequest,
  clientIdFor,
  clientMetadataInput,
  scopeCovers,
  scopeFor,
  scopeOfClientPath,
} from "../../cloud/atproto";
import { ceilingOf, holds, parseAtproto, readManifest, type AtprotoInfo, type AtprotoRpc } from "../../src/lib/swbn/manifest";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof AtprotoRefusal ? e.code : `threw ${String(e)}`;
  }
  return "ok";
};

const info = (collections: string[] = [], blobs: string[] = [], rpc: AtprotoRpc[] = []): AtprotoInfo => ({ collections, blobs, rpc });
const none = info();
const SVC = "did:web:knotless.dev#knotless_appview";
const OTHER = "did:web:other.example#svc";

describe("parseAtproto", () => {
  it("takes true and {} as whoami only", () => {
    expect(parseAtproto(true)).toEqual(none);
    expect(parseAtproto({})).toEqual(none);
  });

  it("keeps blob types lowercase, as requests send them", () => {
    expect(parseAtproto({ blobs: ["IMAGE/PNG", "Video/*"] })!.blobs).toEqual(["image/png", "video/*"]);
  });

  it("keeps valid NSIDs as collections, once each, at most 32", () => {
    expect(parseAtproto({ collections: ["app.bsky.feed.post", "app.bsky.feed.post", "nope", 3, null, "com.example.thing"] })).toEqual(
      info(["app.bsky.feed.post", "com.example.thing"]),
    );
    const many = Array.from({ length: 40 }, (_, i) => `com.example.c${i}`);
    const parsed = parseAtproto({ collections: [...many, ...many] })!;
    expect(parsed.collections).toEqual(many.slice(0, 32));
    expect(parseAtproto({ collections: "app.bsky.feed.post" })).toEqual(none);
  });

  it("keeps valid MIME patterns as blobs", () => {
    expect(parseAtproto({ blobs: ["image/*", "*/*", "image/png", "image/png", "image", "x/../y", "", 7] })!.blobs).toEqual(["image/*", "*/*", "image/png"]);
  });

  it("keeps rpc entries with methods and a named service", () => {
    const parsed = parseAtproto({
      rpc: [
        { lxm: ["dev.knotless.getFeed", "dev.knotless.getFeed", "nope"], aud: SVC },
        { lxm: ["dev.knotless.getFeed"], aud: "*" },
        { lxm: ["dev.knotless.getFeed"], aud: "did:web:knotless.dev" },
        { lxm: [], aud: SVC },
        { lxm: ["nope"], aud: SVC },
        { lxm: "dev.knotless.getFeed", aud: SVC },
        { aud: SVC },
        null,
        "x",
      ],
    })!;
    expect(parsed.rpc).toEqual([{ lxm: ["dev.knotless.getFeed"], aud: SVC }]);
    const many = Array.from({ length: 40 }, () => ({ lxm: ["dev.knotless.getFeed"], aud: SVC }));
    expect(parseAtproto({ rpc: many })!.rpc).toHaveLength(32);
  });

  it("takes any other shape as no declaration", () => {
    for (const v of [undefined, null, false, "atproto", ["app.bsky.feed.post"], 1]) expect(parseAtproto(v), JSON.stringify(v)).toBeUndefined();
  });

  it("is read from a bundle's manifest", () => {
    const manifest = (appos: unknown) => {
      const b = new BundleBuilder("b2");
      b.addExchange("/", 200, { "content-type": "text/html" }, '<link rel="manifest" href="/m.json">');
      b.addExchange("/m.json", 200, { "content-type": "application/json" }, JSON.stringify({ appos }));
      b.setPrimaryURL("/");
      return readManifest(b.createBundle());
    };
    expect(manifest({ atproto: { collections: ["app.bsky.feed.post"] } }).atproto).toEqual(info(["app.bsky.feed.post"]));
    expect(manifest({ atproto: "yes" })).not.toHaveProperty("atproto");
    expect(manifest({})).not.toHaveProperty("atproto");
  });
});

describe("ceilings", () => {
  const declared = info(["a.b.c", "x.y.z"], ["image/*", "video/mp4"], [
    { lxm: ["s.v.one", "s.v.two"], aud: SVC },
    { lxm: ["o.t.one"], aud: OTHER },
  ]);

  it("cuts the declaration to what the user allowed, per service", () => {
    const policy = info(["x.y.z", "q.q.q"], ["image/*"], [
      { lxm: ["s.v.two", "o.t.one"], aud: SVC },
      { lxm: ["s.v.one"], aud: OTHER },
    ]);
    expect(ceilingOf(declared, policy)).toEqual(info(["x.y.z"], ["image/*"], [{ lxm: ["s.v.two"], aud: SVC }]));
    expect(ceilingOf(declared, none)).toEqual(none);
    expect(ceilingOf(declared, declared)).toEqual(declared);
  });

  it("holds a declaration the user has seen all of, and not one that grew", () => {
    expect(holds(declared, declared)).toBe(true);
    expect(holds(declared, info(["a.b.c"], [], [{ lxm: ["s.v.one"], aud: SVC }]))).toBe(true);
    expect(holds(declared, none)).toBe(true);
    expect(holds(declared, info(["a.b.c", "new.col.lection"]))).toBe(false);
    expect(holds(declared, info([], ["image/png"]))).toBe(false);
    expect(holds(declared, info([], [], [{ lxm: ["s.v.three"], aud: SVC }]))).toBe(false);
    // The same method at another service is new.
    expect(holds(declared, info([], [], [{ lxm: ["s.v.one"], aud: OTHER }]))).toBe(false);
  });
});

describe("scopeFor", () => {
  it("asks for whoami alone with no grants", () => {
    expect(scopeFor([])).toBe("atproto");
    expect(scopeFor([none, none])).toBe("atproto");
  });

  it("covers every ceiling's collections, sorted and once each", () => {
    expect(scopeFor([info(["app.bsky.feed.post"])])).toBe("atproto repo:app.bsky.feed.post");
    expect(scopeFor([info(["b.c.d", "a.b.c"]), info(["a.b.c", "x.y.z"])])).toBe("atproto repo?collection=a.b.c&collection=b.c.d&collection=x.y.z");
  });

  it("covers blobs and services, grouped per service", () => {
    expect(scopeFor([info([], ["image/*"])])).toBe("atproto blob:image/*");
    expect(scopeFor([info([], ["video/mp4", "image/*"]), info([], ["image/*"])])).toBe("atproto blob?accept=image/*&accept=video/mp4");
    expect(
      scopeFor([
        info([], [], [{ lxm: ["s.v.two"], aud: SVC }]),
        info([], [], [
          { lxm: ["s.v.one", "s.v.two"], aud: SVC },
          { lxm: ["o.t.one"], aud: OTHER },
        ]),
      ]),
    ).toBe("atproto rpc?lxm=s.v.one&lxm=s.v.two&aud=did:web:knotless.dev%23knotless_appview rpc:o.t.one?aud=did:web:other.example%23svc");
  });

  it("never asks for identity or account", () => {
    const s = scopeFor([info(["a.b.c"], ["*/*"], [{ lxm: ["s.v.one"], aud: SVC }])]);
    expect(s.startsWith("atproto ")).toBe(true);
    expect(s).not.toMatch(/identity:|account:/);
  });
});

describe("checkRequest", () => {
  const did = "did:plc:me";
  const ceiling = info(["app.bsky.feed.post"], ["image/*", "video/mp4"], [{ lxm: ["s.v.one"], aud: SVC }]);
  const q = (nsid: string, params: Record<string, string>) => `/xrpc/${nsid}?${new URLSearchParams(params)}`;
  const post = (nsid: string, input: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }) => ({
    method: "POST",
    path: `/xrpc/${nsid}`,
    headers,
    body: JSON.stringify(input),
  });
  const check = (req: unknown) => checkRequest(req, ceiling, did);

  it("reads the user's own repo in a declared collection, with GET only", () => {
    const path = q("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post", rkey: "3k" });
    expect(check({ path })).toEqual({ method: "GET", nsid: "com.atproto.repo.getRecord", path, headers: {}, body: null });
    expect(code(() => check({ method: "get", path: q("com.atproto.repo.listRecords", { repo: did, collection: "app.bsky.feed.post" }) }))).toBe("ok");
    expect(code(() => check({ method: "POST", path }))).toBe("bad-request");
    expect(code(() => check({ path: q("com.atproto.repo.getRecord", { repo: "did:plc:someone", collection: "app.bsky.feed.post", rkey: "3k" }) }))).toBe("bad-request");
    expect(code(() => check({ path: q("com.atproto.repo.listRecords", { collection: "app.bsky.feed.post" }) }))).toBe("bad-request");
    expect(code(() => check({ path: q("com.atproto.repo.listRecords", { repo: did, collection: "app.bsky.graph.follow" }) }))).toBe("scope");
    expect(code(() => check({ path: q("com.atproto.repo.listRecords", { repo: did }) }))).toBe("scope");
  });

  it("writes JSON to the user's own repo in a declared collection, with the action it is", () => {
    const record = { repo: did, collection: "app.bsky.feed.post", record: { text: "hi" } };
    const r = check(post("com.atproto.repo.createRecord", record));
    expect(r).toEqual({
      method: "POST",
      nsid: "com.atproto.repo.createRecord",
      path: "/xrpc/com.atproto.repo.createRecord",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(record),
      needs: { repo: { collection: "app.bsky.feed.post", action: "create" } },
    });
    expect(check(post("com.atproto.repo.putRecord", { ...record, rkey: "3k" })).needs).toEqual({ repo: { collection: "app.bsky.feed.post", action: "update" } });
    expect(check(post("com.atproto.repo.deleteRecord", { repo: did, collection: "app.bsky.feed.post", rkey: "3k" }, { "content-type": "application/json; charset=utf-8" })).needs).toEqual({
      repo: { collection: "app.bsky.feed.post", action: "delete" },
    });
    expect(code(() => check(post("com.atproto.repo.createRecord", { ...record, repo: "did:plc:someone" })))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.repo.createRecord", { ...record, collection: "app.bsky.graph.follow" })))).toBe("scope");
    expect(code(() => check(post("com.atproto.repo.createRecord", { repo: did, record: {} })))).toBe("scope");
    expect(code(() => check({ ...post("com.atproto.repo.createRecord", record), method: "GET", body: null }))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.repo.createRecord", record, { "content-type": "text/plain" })))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.repo.createRecord", record, {})))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.repo.createRecord", [record])))).toBe("bad-request");
    expect(code(() => check({ ...post("com.atproto.repo.createRecord", record), body: "{not json" }))).toBe("bad-request");
    expect(code(() => check({ ...post("com.atproto.repo.createRecord", record), body: new TextEncoder().encode(JSON.stringify(record)).buffer }))).toBe("bad-request");
  });

  it("caps a JSON body at 1 MB", () => {
    const at = (size: number) => {
      const base = JSON.stringify({ repo: did, collection: "app.bsky.feed.post", record: { text: "" } });
      return { ...post("com.atproto.repo.createRecord", null), body: base.replace('"text":""', `"text":"${"x".repeat(size - base.length)}"`) };
    };
    expect(code(() => check(at(MAX_ATPROTO_BODY)))).toBe("ok");
    expect(code(() => check(at(MAX_ATPROTO_BODY + 1)))).toBe("bad-request");
  });

  it("uploads blobs of a declared type as bytes, up to the cap", () => {
    const blob = (type: string | undefined, body: ArrayBuffer | null = new Uint8Array(10).buffer) => ({
      method: "POST",
      path: "/xrpc/com.atproto.repo.uploadBlob",
      headers: type === undefined ? {} : { "Content-Type": type },
      body,
    });
    const r = check(blob("image/png"));
    expect(r).toMatchObject({ method: "POST", nsid: "com.atproto.repo.uploadBlob", headers: { "content-type": "image/png" }, needs: { blob: { mime: "image/png" } } });
    expect(r.body).toBeInstanceOf(ArrayBuffer);
    expect(check(blob("Video/MP4; codecs=x")).needs).toEqual({ blob: { mime: "video/mp4" } });
    expect(code(() => check(blob("video/webm")))).toBe("scope");
    expect(code(() => check(blob("application/pdf")))).toBe("scope");
    expect(code(() => check(blob(undefined)))).toBe("scope");
    expect(code(() => check(blob("image/png", null)))).toBe("bad-request");
    // A blob is bytes, never text.
    expect(code(() => check({ ...blob("image/png"), body: "not bytes" as never }))).toBe("bad-request");
    expect(code(() => check({ ...blob("image/png"), method: "GET", body: null }))).toBe("bad-request");
    expect(code(() => check(blob("image/png", new Uint8Array(MAX_ATPROTO_BLOB).buffer)))).toBe("ok");
    expect(code(() => check(blob("image/png", new Uint8Array(MAX_ATPROTO_BLOB + 1).buffer)))).toBe("bad-request");
    expect(code(() => checkRequest(blob("application/pdf"), info([], ["*/*"]), did))).toBe("ok");
  });

  it("proxies only a declared method to its declared service", () => {
    const path = q("s.v.one", { limit: "5" });
    expect(check({ path, headers: { "Atproto-Proxy": SVC, Cookie: "c" } })).toEqual({
      method: "GET",
      nsid: "s.v.one",
      path,
      headers: { "atproto-proxy": SVC },
      body: null,
      needs: { rpc: { lxm: "s.v.one", aud: SVC } },
    });
    const posted = check({ method: "POST", path: "/xrpc/s.v.one", headers: { "atproto-proxy": SVC, "content-type": "application/json" }, body: "{}" });
    expect(posted.headers).toEqual({ "atproto-proxy": SVC, "content-type": "application/json" });
    expect(code(() => check({ method: "POST", path: "/xrpc/s.v.one", headers: { "atproto-proxy": SVC }, body: "{}" }))).toBe("bad-request");
    expect(code(() => check({ path: "/xrpc/s.v.two", headers: { "atproto-proxy": SVC } }))).toBe("scope");
    expect(code(() => check({ path, headers: { "atproto-proxy": OTHER } }))).toBe("scope");
    expect(code(() => check({ path, headers: { "atproto-proxy": "did:web:knotless.dev" } }))).toBe("scope");
    // The proxy header doesn't open the PDS's own methods either.
    expect(code(() => check({ path: q("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post" }), headers: { "atproto-proxy": SVC } }))).toBe("scope");
    // Without the header, a declared method isn't sent at all.
    expect(code(() => check({ path }))).toBe("bad-request");
  });

  it("sends nothing else", () => {
    for (const nsid of ["com.atproto.server.deleteAccount", "com.atproto.identity.updateHandle", "com.atproto.repo.applyWrites", "app.bsky.feed.getTimeline", "com.atproto.server.getSession"]) {
      expect(code(() => check({ path: `/xrpc/${nsid}` })), nsid).toBe("bad-request");
      expect(code(() => check({ method: "POST", path: `/xrpc/${nsid}`, headers: { "content-type": "application/json" }, body: "{}" })), nsid).toBe("bad-request");
    }
  });

  it("refuses malformed requests", () => {
    for (const path of ["/xrpc/", "/xrpc/a", "xrpc/com.atproto.repo.getRecord", "/xrpc/com.atproto.repo.getRecord/x", "/xrpc/com.atproto.repo.getRecord?a b", "https://pds.example/xrpc/com.atproto.repo.getRecord", "/xrpc/com_atproto"]) {
      expect(code(() => check({ path })), path).toBe("bad-request");
    }
    const read = q("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post" });
    expect(code(() => check({ path: read, body: "x" }))).toBe("bad-request");
    for (const method of ["PUT", "DELETE", "HEAD", "PATCH"]) expect(code(() => check({ method, path: read })), method).toBe("bad-request");
    expect(code(() => check({ method: "POST", path: "/xrpc/com.atproto.repo.createRecord", body: { repo: did } }))).toBe("bad-request");
    for (const req of [null, undefined, "x", {}, { path: 1 }]) expect(code(() => check(req)), JSON.stringify(req)).toBe("bad-request");
  });
});

describe("checkRequest's query", () => {
  it("refuses a parameter named twice, which a server might read differently than appOS checked it", () => {
    const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
    const ceiling = { collections: ["x.y.z"], blobs: [], rpc: [{ lxm: ["s.v.one"], aud: "did:web:svc.example#svc" }] };
    expect(code(() => checkRequest({ path: `/xrpc/com.atproto.repo.listRecords?repo=${did}&collection=x.y.z` }, ceiling, did))).toBe("ok");
    expect(code(() => checkRequest({ path: `/xrpc/com.atproto.repo.listRecords?repo=${did}&repo=did:plc:bbbbbbbbbbbbbbbbbbbbbbbb&collection=x.y.z` }, ceiling, did))).toBe("bad-request");
    expect(code(() => checkRequest({ path: `/xrpc/com.atproto.repo.getRecord?repo=${did}&collection=x.y.z&collection=a.b.c&rkey=r` }, ceiling, did))).toBe("bad-request");
    expect(code(() => checkRequest({ path: "/xrpc/s.v.one?a=1&a=2", headers: { "atproto-proxy": "did:web:svc.example#svc" } }, ceiling, did))).toBe("bad-request");
  });
});

describe("scopeCovers", () => {
  it("needs nothing for reads", () => {
    expect(scopeCovers("atproto", undefined)).toBe(true);
  });

  it("checks writes, blobs and services against the granted scope", () => {
    const create = { repo: { collection: "app.bsky.feed.post", action: "create" as const } };
    expect(scopeCovers("atproto repo:app.bsky.feed.post", create)).toBe(true);
    expect(scopeCovers("atproto repo:app.bsky.feed.post?action=create", { repo: { collection: "app.bsky.feed.post", action: "delete" } })).toBe(false);
    expect(scopeCovers("atproto repo:app.bsky.graph.follow", create)).toBe(false);
    expect(scopeCovers("atproto", create)).toBe(false);
    expect(scopeCovers("atproto repo?collection=a.b.c&collection=app.bsky.feed.post", create)).toBe(true);
    expect(scopeCovers("atproto repo?collection=a.b.c&collection=x.y.z", create)).toBe(false);

    expect(scopeCovers("atproto blob:image/*", { blob: { mime: "image/png" } })).toBe(true);
    expect(scopeCovers("atproto blob:image/*", { blob: { mime: "video/mp4" } })).toBe(false);
    expect(scopeCovers("atproto blob?accept=image/*&accept=video/mp4", { blob: { mime: "video/mp4" } })).toBe(true);

    const rpc = { rpc: { lxm: "s.v.one", aud: SVC } };
    expect(scopeCovers("atproto rpc:s.v.one?aud=did:web:knotless.dev%23knotless_appview", rpc)).toBe(true);
    expect(scopeCovers("atproto rpc?lxm=s.v.one&lxm=s.v.two&aud=did:web:knotless.dev%23knotless_appview", rpc)).toBe(true);
    expect(scopeCovers("atproto rpc:s.v.one?aud=did:web:other.example%23svc", rpc)).toBe(false);
    expect(scopeCovers("atproto rpc:s.v.two?aud=did:web:knotless.dev%23knotless_appview", rpc)).toBe(false);
  });

  it("agrees with the scope scopeFor asks for", () => {
    const c = info(["a.b.c", "x.y.z"], ["image/*"], [{ lxm: ["s.v.one"], aud: SVC }]);
    const s = scopeFor([c]);
    expect(scopeCovers(s, { repo: { collection: "x.y.z", action: "update" } })).toBe(true);
    expect(scopeCovers(s, { blob: { mime: "image/jpeg" } })).toBe(true);
    expect(scopeCovers(s, { rpc: { lxm: "s.v.one", aud: SVC } })).toBe(true);
    expect(scopeCovers(s, { repo: { collection: "q.q.q", action: "create" } })).toBe(false);
  });
});

describe("client metadata", () => {
  const pathOf = (scope: string) => new URL(clientIdFor(TEST_ATPROTO_CLIENT, scope)).pathname;
  const b64u = (text: string) => Buffer.from(text).toString("base64url");
  /** A scope of exactly `length` characters, all of it distinct repo permissions (an NSID's name is 63 at most). */
  const longScope = (length: number) => {
    const token = (i: number, size: number) => ` repo:com.example.c${i}`.padEnd(size, "x");
    let s = "atproto";
    let i = 0;
    while (length - s.length > 162) s += token(i++, 81);
    const rest = length - s.length;
    return s + token(i, Math.floor(rest / 2)) + token(i + 1, Math.ceil(rest / 2));
  };

  it("carries the scope in the client_id and reads it back", () => {
    const scope = scopeFor([info(["a.b.c", "x.y.z"], ["image/*"], [{ lxm: ["s.v.one"], aud: SVC }])]);
    expect(clientIdFor(TEST_ATPROTO_CLIENT, "atproto")).toBe(`${TEST_ATPROTO_CLIENT}/atproto-client/${b64u("atproto")}.json`);
    expect(scopeOfClientPath(pathOf(scope))).toBe(scope);
    expect(scopeOfClientPath(pathOf("atproto"))).toBe("atproto");
  });

  it("vouches only for scopes appOS asks for", () => {
    for (const scope of [
      "atproto identity:*",
      "atproto account:email",
      "atproto repo:a.b.c identity:handle",
      "repo:a.b.c",
      "transition:generic atproto",
      "atproto repo:a.b.c repo:a.b.c",
      "atproto  repo:a.b.c",
      "atproto nonsense",
    ]) {
      expect(scopeOfClientPath(pathOf(scope)), scope).toBeUndefined();
    }
    const canonical = b64u("atproto");
    expect(scopeOfClientPath(`/atproto-client/${canonical}.json`)).toBe("atproto");
    // The same bytes, spelled another way.
    expect(scopeOfClientPath(`/atproto-client/${canonical.slice(0, -1)}x.json`)).toBeUndefined();
    expect(scopeOfClientPath(`/atproto-client/${canonical}==.json`)).toBeUndefined();
    // Past the longest scope, though every token is one appOS asks for.
    expect(scopeOfClientPath(pathOf(longScope(1500)))).toBe(longScope(1500));
    expect(scopeOfClientPath(pathOf(longScope(1501)))).toBeUndefined();
    for (const path of ["/atproto-client/.json", `/atproto-client/${canonical}`, `/atproto-client/${canonical}.json/x`, `/other/${canonical}.json`, `/atproto-client/${"A".repeat(2049)}.json`, `/atproto-client/${Buffer.from([0xff, 0xfe]).toString("base64url")}.json`]) {
      expect(scopeOfClientPath(path), path).toBeUndefined();
    }
  });

  it("builds the metadata for a scope, back to Settings on each origin", () => {
    expect(clientMetadataInput(TEST_ATPROTO_CLIENT, ["https://a.example", "https://b.example"], "atproto repo:a.b.c")).toEqual({
      client_id: clientIdFor(TEST_ATPROTO_CLIENT, "atproto repo:a.b.c"),
      client_name: "appOS",
      client_uri: TEST_ATPROTO_CLIENT,
      redirect_uris: [`https://a.example${ATPROTO_CALLBACK_PATH}`, `https://b.example${ATPROTO_CALLBACK_PATH}`],
      scope: "atproto repo:a.b.c",
    });
    expect(code(() => clientMetadataInput(TEST_ATPROTO_CLIENT, ["https://a.example"], `atproto ${"x".repeat(1500)}`))).toBe("bad-request");
  });
});

describe("spaces (the pilot)", () => {
  const TYPE = "com.example.notes";
  const NOTE = "com.example.note";
  const ME = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
  const THEM = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
  const ceiling = { collections: [], blobs: [], rpc: [], spaces: [{ type: TYPE, collections: [NOTE] }] };
  const mine = `at:space/${ME}/${TYPE}/self`;
  const theirs = `at:space/${THEM}/${TYPE}/x`;
  const post = (nsid: string, input: Record<string, unknown>) => ({ method: "POST", path: `/xrpc/${nsid}`, headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const get = (nsid: string, params: Record<string, string>) => ({ path: `/xrpc/${nsid}?${new URLSearchParams(params)}` });
  const check = (req: unknown) => checkRequest(req, ceiling, ME);

  it("reads spaces from the manifest: a type with collections, once each type", () => {
    expect(parseAtproto({ spaces: [{ type: TYPE, collections: [NOTE, "bad"] }, { type: TYPE, collections: [NOTE] }, { type: "bad", collections: [NOTE] }, { type: "com.example.empty", collections: [] }] })!.spaces).toEqual([{ type: TYPE, collections: [NOTE] }]);
    expect(parseAtproto({ collections: [] })!.spaces).toBeUndefined();
    expect(ceilingOf(ceiling, { collections: [], blobs: [], rpc: [] }).spaces).toBeUndefined();
    expect(holds({ collections: [], blobs: [], rpc: [] }, ceiling)).toBe(false);
  });

  it("writes in any space of a declared type, in the person's own repo, in a declared collection", () => {
    expect(check(post("com.atproto.space.createRecord", { space: theirs, repo: ME, collection: NOTE, record: {} })).needs).toEqual({ space: { target: theirs, op: { action: "create", collection: NOTE } } });
    expect(check(post("com.atproto.space.deleteRecord", { space: mine, repo: ME, collection: NOTE, rkey: "r" })).needs).toMatchObject({ space: { op: { action: "delete" } } });
    expect(code(() => check(post("com.atproto.space.createRecord", { space: mine, repo: THEM, collection: NOTE, record: {} })))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.space.createRecord", { space: mine, repo: ME, collection: "com.example.other", record: {} })))).toBe("scope");
    expect(code(() => check(post("com.atproto.space.createRecord", { space: `at:space/${ME}/com.example.other/x`, repo: ME, collection: NOTE, record: {} })))).toBe("scope");
    expect(code(() => check(post("com.atproto.space.createRecord", { space: "not a ref", repo: ME, collection: NOTE, record: {} })))).toBe("bad-request");
    expect(code(() => check({ ...get("com.atproto.space.createRecord", {}) }))).toBe("bad-request");
  });

  it("reads the person's own records, makes memberspaces, and manages members only in their own spaces", () => {
    expect(check(get("com.atproto.space.listRecords", { space: theirs, repo: ME })).needs).toEqual({ space: { target: theirs, op: { action: "read_self" } } });
    expect(code(() => check(get("com.atproto.space.listRecords", { space: theirs, repo: THEM })))).toBe("bad-request");
    // A collection it names is one the space type declares; getRecord always names one.
    expect(code(() => check(get("com.atproto.space.listRecords", { space: theirs, repo: ME, collection: NOTE })))).toBe("ok");
    expect(code(() => check(get("com.atproto.space.listRecords", { space: theirs, repo: ME, collection: "com.example.other" })))).toBe("scope");
    expect(code(() => check(get("com.atproto.space.getRecord", { space: theirs, repo: ME, rkey: "r" })))).toBe("scope");
    expect(check(post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.memberspace.policy" } })).needs).toEqual({ space: { target: { spaceType: TYPE, authority: "self", skey: "*" }, op: { manage: "create" } } });
    expect(code(() => check(post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.managedspace.policy" } })))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.space.createSpace", { spaceType: "com.example.other", policy: { $type: "com.atproto.memberspace.policy" } })))).toBe("scope");
    expect(check(post("com.atproto.memberspace.putMembers", { space: mine, members: [] })).needs).toMatchObject({ space: { target: { authority: "self", skey: "self" }, op: { manage: "update" } } });
    expect(check(get("com.atproto.memberspace.listMembers", { space: mine })).needs).toMatchObject({ space: { op: { action: "read_self" } } });
    expect(code(() => check(post("com.atproto.memberspace.removeMembers", { space: theirs, dids: [] })))).toBe("bad-request");
    expect(code(() => check(post("com.atproto.space.getRepo", { space: mine })))).toBe("bad-request");
  });

  it("asks for the space permissions, which cover those calls, and accepts them in a client_id", () => {
    const scope = scopeFor([ceiling]);
    expect(scopeCovers(scope, check(post("com.atproto.space.createRecord", { space: theirs, repo: ME, collection: NOTE, record: {} })).needs)).toBe(true);
    expect(scopeCovers(scope, check(post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.memberspace.policy" } })).needs)).toBe(true);
    expect(scopeCovers("atproto", check(post("com.atproto.memberspace.putMembers", { space: mine, members: [] })).needs)).toBe(false);
    expect(scopeOfClientPath(new URL(clientIdFor("https://appos.example", scope)).pathname)).toBe(scope);
  });
});

describe("atprotoFetch", () => {
  const recorder = () => {
    const seen: Request[] = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(input, init));
      return new Response("ok");
    }) as typeof fetch;
    return { seen, f };
  };

  it("sends the test env's made-up hosts to the fake Atmosphere", async () => {
    const { seen, f } = recorder();
    const go = atprotoFetch("http://mock:8787/atp", f);
    await go("https://pds.atproto.test/xrpc/x.y.z?q=1", { method: "POST", body: "hi", headers: { "content-type": "text/plain" } });
    expect(seen[0]!.url).toBe("http://mock:8787/atp/pds.atproto.test/xrpc/x.y.z?q=1");
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.headers.get("content-type")).toBe("text/plain");
    expect(await seen[0]!.text()).toBe("hi");
  });

  it("passes other hosts through, and is fetch itself outside tests", async () => {
    const { seen, f } = recorder();
    await atprotoFetch("http://mock:8787/atp", f)("https://bsky.social/xrpc/x.y.z");
    await atprotoFetch("http://mock:8787/atp", f)("https://atproto.test.evil.example/x");
    expect(seen.map((r) => r.url)).toEqual(["https://bsky.social/xrpc/x.y.z", "https://atproto.test.evil.example/x"]);
    expect(atprotoFetch(undefined, f)).toBe(f);
    expect(atprotoFetch("", f)).toBe(f);
  });
});
