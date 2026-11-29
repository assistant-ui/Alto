// Signed URLs (docs/backend.md, "Signed URLs"): a LiveWorker of a file its owner opened to the web signs a URL of one
// path under the file's address (env.appos.signUrl), and GET or HEAD of exactly that path reaches its fetch() with no
// sign-in until it expires, as nobody, at any address of the file. Everything else (a file not open, no signature,
// another path or method, a tampered or expired one, a token beside it, another parameter, a file in Trash) is the
// address's one answer for nothing. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { DASHBOARD } from "./apps";
import { ownedFile, post, uniq } from "./agent";

async function sign(owner: Awaited<ReturnType<typeof ownedFile>>["owner"], liveWorker: string, path: string, ttl?: number) {
  return owner.json(`${liveWorker}/sign?path=${encodeURIComponent(path)}${ttl ? `&ttl=${ttl}` : ""}`);
}

/** A file its owner opened to the web (appOS's prompt: the shell's _openweb), which a URL needs. */
async function openFile() {
  const f = await ownedFile({ openWeb: true });
  expect((await f.owner.json(`${f.liveWorker}/_openweb`, post({ open: true }))).status).toBe(200);
  return f;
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

test("a signed URL of one path: GET and HEAD reach the app with no sign-in, as nobody", async () => {
  const { owner, liveWorker, address } = await openFile();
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
  expect(body.caller).toEqual({ roles: [], signed: true });
  const head = await fetch(signed.body.url, { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("cache-control")).toBe("no-store");
  expect(await head.text()).toBe("");
});

test("only while its owner has the file open to the web: signUrl refuses before, and closing ends every URL it signed", async () => {
  const { owner, liveWorker } = await ownedFile({ openWeb: true });
  const refused = await sign(owner, liveWorker, "/echo");
  expect(refused.status).toBe(400);
  expect(refused.body.error).toMatch(/^not-allowed: the file's owner hasn't allowed connections from the open web/);
  expect((await owner.json(`${liveWorker}/_openweb`, post({ open: true }))).status).toBe(200);
  const { url } = (await sign(owner, liveWorker, "/echo")).body as { url: string };
  expect((await fetch(url)).status).toBe(200);
  expect((await owner.json(`${liveWorker}/_openweb`, post({ open: false }))).status).toBe(200);
  await nothing(url);
  expect((await sign(owner, liveWorker, "/echo")).body.error).toMatch(/^not-allowed/);
});

test("the answer goes out without headers that would outlive it, act beyond it or open it to other sites", async () => {
  const { owner, liveWorker } = await openFile();
  const res = await fetch((await sign(owner, liveWorker, "/cached")).body.url);
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("cached");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-app")).toBe("kept");
  for (const name of ["cdn-cache-control", "cloudflare-cdn-cache-control", "surrogate-control", "expires", "clear-site-data", "refresh", "link", "access-control-allow-origin", "access-control-allow-credentials"]) {
    expect(res.headers.get(name), name).toBeNull();
  }
});

test("an event stream at a signed URL ends when the URL expires", async () => {
  const { owner, liveWorker } = await openFile();
  const stream = await fetch((await sign(owner, liveWorker, "/events", 3)).body.url);
  expect(stream.status).toBe(200);
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  const reader = stream.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("data: 0");
  const started = Date.now();
  let done = false;
  while (!done && Date.now() - started < 15_000) done = (await reader.read()).done;
  expect(done).toBe(true);
  expect(Date.now() - started).toBeLessThan(8_000);
});

test("a path is signed and checked in one spelling, and the app gets that spelling", async () => {
  const { owner, liveWorker, address } = await openFile();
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
  const { owner, liveWorker, address } = await openFile();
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
  const other = await openFile();
  await nothing(`${other.address}/echo?appos-sig=${sig}`);
  await nothing(`${DASHBOARD}/nobody-${uniq()}/nothing/echo?appos-sig=${sig}`);
});

test("a signature works at any address of its file until it expires; only Trash or closing the file ends it sooner", async () => {
  const { owner, liveWorker, shell, app, id, sub } = await openFile();
  const short = (await sign(owner, liveWorker, "/echo", 1)).body.url as string;
  const long = (await sign(owner, liveWorker, "/echo")).body.url as string;
  const sig = new URL(long).searchParams.get("appos-sig")!;
  expect((await fetch(long)).status).toBe(200);
  await new Promise((r) => setTimeout(r, 2100));
  await nothing(short);
  // It names the file, not its address: after a rename the old address names nothing, and the new one takes it, in
  // any case and with an extension too.
  const name = `Renamed ${uniq()}`;
  const renamed = await shell.fetch("/api/cloud/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "rename", app: app.did, id, name }) });
  expect(renamed.status).toBe(200);
  await nothing(long);
  const moved = `${DASHBOARD}/${sub}/${encodeURIComponent(name)}`;
  for (const at of [moved, `${DASHBOARD}/${sub}/${encodeURIComponent(name.toUpperCase())}`, `${moved}.git`, `${moved}.zip`]) {
    const res = await fetch(`${at}/echo?appos-sig=${sig}`);
    expect(res.status, at).toBe(200);
    expect((await res.json()).caller, at).toEqual({ roles: [], signed: true });
  }
  expect((await owner.json(`${liveWorker}/_delete`, { method: "POST", body: "{}" })).status).toBe(200);
  await nothing(`${moved}/echo?appos-sig=${sig}`);
});

test("signUrl takes a path under the file and a lifetime of an hour at most", async () => {
  const { owner, liveWorker } = await openFile();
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
