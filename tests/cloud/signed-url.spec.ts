// Signed URLs (docs/backend.md, "Signed URLs"): a LiveWorker signs a URL of one path under its file's address
// (env.appos.signUrl), and GET or HEAD of exactly that path reaches its fetch() with no sign-in until it expires: as
// nobody, signed by the owner. Everything else (no signature, another path or method, a tampered or expired one,
// a token beside it, another parameter) is the address's one answer for nothing. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { DASHBOARD } from "./apps";
import { ownedFile, uniq } from "./agent";

async function sign(owner: Awaited<ReturnType<typeof ownedFile>>["owner"], liveWorker: string, path: string, ttl?: number) {
  return owner.json(`${liveWorker}/sign?path=${encodeURIComponent(path)}${ttl ? `&ttl=${ttl}` : ""}`);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The address's answer for nothing: 401, its challenge naming the path's resource metadata, no token error. */
async function nothing(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  expect(res.status, url).toBe(401);
  expect(res.headers.get("cache-control"), url).toBe("no-store");
  const challenge = res.headers.get("www-authenticate") ?? "";
  expect(challenge, url).toContain(`resource_metadata="${DASHBOARD}/.well-known/oauth-protected-resource`);
  expect(challenge, url).not.toContain("invalid_token");
}

test("a signed URL of one path: GET and HEAD reach the app with no sign-in, as nobody, signed by the owner", async () => {
  const { owner, liveWorker, address, sub } = await ownedFile();
  const signed = await sign(owner, liveWorker, "/echo");
  expect(signed.status).toBe(200);
  expect(signed.body.url).toMatch(new RegExp(`^${escape(address)}/echo\\?appos-sig=\\d+\\.[A-Za-z0-9_-]{43}$`));
  const res = await fetch(signed.body.url);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("x-appos-leak")).toBeNull();
  expect(res.headers.get("x-app")).toBe("kept");
  const body = await res.json();
  expect(body).toMatchObject({ path: "/echo", method: "GET", auth: null, cookie: null, appos: [], identity: { user: null, roles: [] } });
  expect(body.caller).toEqual({ roles: [], signed: true, signer: sub });
  const head = await fetch(signed.body.url, { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("cache-control")).toBe("no-store");
  expect(await head.text()).toBe("");
});

test("a path is signed and checked in one spelling, and the app gets that spelling", async () => {
  const { owner, liveWorker, address } = await ownedFile();
  const { url } = (await sign(owner, liveWorker, "/ech%6F")).body as { url: string };
  expect(url).toMatch(new RegExp(`^${escape(address)}/echo\\?appos-sig=`));
  const sig = new URL(url).searchParams.get("appos-sig")!;
  const res = await fetch(`${address}/ech%6f?appos-sig=${sig}`);
  expect(res.status).toBe(200);
  expect((await res.json()).path).toBe("/echo");
  for (const other of ["/echo/", "/ECHO", "/echo.", "/echo%20"]) await nothing(`${address}${other}?appos-sig=${sig}`);
  // An encoded "/" or a control character: the dashboard doesn't take it for an address (its own page answers), and it
  // never reaches the app. Dot segments never leave the client's URL parser, and under wrangler dev `…//echo` arrives
  // merged, as `/echo` (the signed path). tests/unit/signed-url.test.ts has them all, for the edge's own check.
  for (const other of [`${address}/echo%2F`, `${address}/echo%00`, `${address}/echo%5C`]) {
    expect(await (await fetch(`${other}?appos-sig=${sig}`)).text(), other).not.toContain('"signed":true');
  }
});

test("everything else at a signed URL is the address's one answer for nothing", async () => {
  const { owner, liveWorker, address } = await ownedFile();
  const { url } = (await sign(owner, liveWorker, "/echo")).body as { url: string };
  const sig = new URL(url).searchParams.get("appos-sig")!;
  await nothing(`${address}/echo`);
  await nothing(url, { method: "POST", body: "x" });
  await nothing(url, { method: "PUT", body: "x" });
  await nothing(`${address}/claims?appos-sig=${sig}`);
  await nothing(`${address}/echo/more?appos-sig=${sig}`);
  await nothing(`${address}?appos-sig=${sig}`);
  const [exp, mac] = sig.split(".") as [string, string];
  await nothing(`${address}/echo?appos-sig=${exp}.${mac[0] === "A" ? "B" : "A"}${mac.slice(1)}`);
  await nothing(`${address}/echo?appos-sig=${Number(exp) + 60}.${mac}`);
  await nothing(`${url}&x=1`);
  await nothing(`${url}&appos-sig=${sig}`);
  await nothing(url, { headers: { authorization: "Bearer nope" } });
  // Another file's address with this file's signature, and an address that names nothing.
  const other = await ownedFile();
  await nothing(`${other.address}/echo?appos-sig=${sig}`);
  await nothing(`${DASHBOARD}/nobody-${uniq()}/nothing/echo?appos-sig=${sig}`);
});

test("a signed URL ends when it expires, and when the file moves away from its address", async () => {
  const { owner, liveWorker, shell, app, id } = await ownedFile();
  const short = (await sign(owner, liveWorker, "/echo", 1)).body.url as string;
  const long = (await sign(owner, liveWorker, "/echo")).body.url as string;
  expect((await fetch(long)).status).toBe(200);
  await new Promise((r) => setTimeout(r, 2100));
  await nothing(short);
  const renamed = await shell.fetch("/api/cloud/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "rename", app: app.did, id, name: `Renamed ${uniq()}` }) });
  expect(renamed.status).toBe(200);
  await nothing(long);
});

test("signUrl takes a path under the file and a lifetime of an hour at most", async () => {
  const { owner, liveWorker } = await ownedFile();
  for (const path of ["/_info", "/%5Finfo", "/a/../b", "echo", "/", "/a//b", "/a/", "/%2e%2e", "/a%2Fb", "/a?b"]) {
    const r = await sign(owner, liveWorker, path);
    expect(r.status, path).toBe(400);
    expect(r.body.error, path).toMatch(/^signUrl: the path/);
  }
  for (const ttl of [3601, -5, 1.5]) {
    const r = await owner.json(`${liveWorker}/sign?path=%2Fecho&ttl=${ttl}`);
    expect(r.status, String(ttl)).toBe(400);
    expect(r.body.error, String(ttl)).toMatch(/^signUrl: ttlSeconds/);
  }
  expect((await sign(owner, liveWorker, "/pkg.tgz", 3600)).status).toBe(200);
});
