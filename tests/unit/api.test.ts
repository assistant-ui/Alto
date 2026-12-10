import { describe, expect, it } from "vitest";
import { fetchDidDocument, handleApi, resolveDns } from "../../sandbox/api";

type Call = { url: string; init?: RequestInit };

function fetcher(answer: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answer(url);
  };
  return { fn, calls };
}

const req = (q: string) => new URL(`https://key--x.apps.auiusercontent.com/__appos/did?${q}`);
const WEB = (did: string) => `id=${encodeURIComponent(did)}`;

describe("/__appos/did", () => {
  const doc = (id: string) => Response.json({ id });

  it("fetches did:web and did:plc documents, no redirects", async () => {
    const { fn, calls } = fetcher((url) =>
      doc(url.includes("plc.directory") ? "did:plc:ewvi7nxzyoun6zhxrhs64oiz" : url.includes("/apps/todo/") ? "did:web:example.com:apps:todo" : "did:web:example.com"),
    );
    const res = await fetchDidDocument(req(WEB("did:web:example.com")), fn);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "did:web:example.com" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls[0].url).toBe("https://example.com/.well-known/did.json");
    expect(calls[0].init?.redirect).toBe("manual");
    expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect((await fetchDidDocument(req(WEB("did:web:example.com:apps:todo")), fn)).status).toBe(200);
    expect(calls[1].url).toBe("https://example.com/apps/todo/did.json");
    expect((await fetchDidDocument(req(WEB("did:plc:ewvi7nxzyoun6zhxrhs64oiz")), fn)).status).toBe(200);
    expect(calls[2].url).toBe("https://plc.directory/did:plc:ewvi7nxzyoun6zhxrhs64oiz");
  });

  it("refuses unsupported and non-canonical DIDs without fetching", async () => {
    const { fn, calls } = fetcher(() => Response.json({}));
    for (const d of [
      "",
      "did:web:localhost",
      "did:web:1.2.3.4",
      "did:web:example.com%3A8443",
      "did:web:printer.local",
      "did:web:a.com%2F@evil.com",
      "did:web:evil.com#x",
      "did:web:Example.com",
      "did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp",
      "example.com",
      "did:web:a.com:..:x",
    ]) {
      expect((await fetchDidDocument(req(WEB(d)), fn)).status, d).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("does not follow redirects", async () => {
    const thrown = async () => {
      throw new TypeError("redirect mode is set to error");
    };
    expect((await fetchDidDocument(req(WEB("did:web:example.com")), thrown)).status).toBe(502);
    // A fetcher that returns the 3xx anyway is refused too.
    const redirect = fetcher(() => new Response(null, { status: 302, headers: { location: "https://example.com/x" } }));
    expect((await fetchDidDocument(req(WEB("did:web:example.com")), redirect.fn)).status).toBe(502);
  });

  it("requires a JSON content type, 64 KB at most, and the right id", async () => {
    const id = "did:web:example.com";
    const html = fetcher(() => new Response(JSON.stringify({ id }), { headers: { "content-type": "text/html" } }));
    expect((await fetchDidDocument(req(WEB(id)), html.fn)).status).toBe(502);
    const didJson = fetcher(() => new Response(JSON.stringify({ id }), { headers: { "content-type": "application/did+json" } }));
    expect((await fetchDidDocument(req(WEB(id)), didJson.fn)).status).toBe(200);
    const big = fetcher(() => new Response(JSON.stringify({ id, pad: "x".repeat(70 * 1024) }), { headers: { "content-type": "application/json" } }));
    expect((await fetchDidDocument(req(WEB(id)), big.fn)).status).toBe(502);
    const declared = fetcher(() => new Response("{}", { headers: { "content-type": "application/json", "content-length": "999999" } }));
    expect((await fetchDidDocument(req(WEB(id)), declared.fn)).status).toBe(502);
    const notJson = fetcher(() => new Response("<html>", { headers: { "content-type": "application/json" } }));
    expect((await fetchDidDocument(req(WEB(id)), notJson.fn)).status).toBe(502);
    const other = fetcher(() => doc("did:web:evil.com"));
    expect((await fetchDidDocument(req(WEB(id)), other.fn)).status).toBe(422);
  });

  it("says 404 for a missing document and 502 when the publisher fails", async () => {
    const id = WEB("did:web:example.com");
    expect((await fetchDidDocument(req(id), fetcher(() => new Response("", { status: 404 })).fn)).status).toBe(404);
    expect((await fetchDidDocument(req(id), fetcher(() => new Response("", { status: 500 })).fn)).status).toBe(502);
  });
});

describe("/__appos/dns", () => {
  it("only resolves _appos TXT names", async () => {
    const { fn, calls } = fetcher(() => Response.json({ Status: 0, AD: true }));
    const url = (q: string) => new URL(`https://key--x.localhost/__appos/dns?${q}`);
    expect((await resolveDns(url("name=_appos.example.com&type=TXT"), fn)).status).toBe(200);
    expect(calls[0].url).toBe("https://cloudflare-dns.com/dns-query?name=_appos.example.com&type=TXT&do=1");
    expect((await resolveDns(url("name=example.com&type=TXT"), fn)).status).toBe(400);
    expect((await resolveDns(url("name=_appos.example.com&type=A"), fn)).status).toBe(400);
    expect(calls).toHaveLength(1);
  });
});

describe("handleApi", () => {
  // The app's sandbox fetches its DID document when it opens the app and last checked the keys over 10 minutes ago: a
  // copy kept in the browser's cache (shared with another app's frame) or the edge's (shared with any page) would let
  // that page time a fetch of the URL to learn the app was just opened.
  it("answers /__appos/did with no-store and keeps it in no cache, the edge's included", async () => {
    const edge = new Map<string, Response>();
    const caches = {
      default: {
        match: async (r: Request) => edge.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void edge.set(r.url, res),
      },
    };
    const had = (globalThis as { caches?: unknown }).caches;
    (globalThis as { caches?: unknown }).caches = caches;
    try {
      const did = "did:web:example.com";
      const { fn, calls } = fetcher(() => Response.json({ id: did }));
      const url = `https://key--x.apps.auiusercontent.com/__appos/did?id=${encodeURIComponent(did)}`;
      // The sandbox's own fetch, then appOS's (an allowed parent, with CORS): each asks the publisher.
      const own = (await handleApi(new Request(url), fn))!;
      const shell = (await handleApi(new Request(url, { headers: { origin: "http://localhost:10031" } }), fn))!;
      for (const res of [own, shell]) {
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(await res.json()).toEqual({ id: did });
      }
      expect(own.headers.get("access-control-allow-origin")).toBeNull();
      expect(shell.headers.get("access-control-allow-origin")).toBe("http://localhost:10031");
      expect(calls).toHaveLength(2);
      expect(edge.size).toBe(0);
    } finally {
      (globalThis as { caches?: unknown }).caches = had;
    }
  });

  it("answers only its paths and GET", () => {
    expect(handleApi(new Request("https://x.localhost/__appos/boot.html"))).toBeUndefined();
    expect(handleApi(new Request("https://x.localhost/__appos/dns", { method: "POST" }))).toBeUndefined();
    expect(handleApi(new Request("https://x.localhost/__appos/did?id=x"))).toBeInstanceOf(Promise);
  });
});
