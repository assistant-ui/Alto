// The shell's side of the Atmosphere account (src/lib/atproto-account.ts, on src/lib/cloud-service.ts): what it asks
// the cloud for an app frame's call, and what it answers the frame. The cloud here is a fake fetch that answers as
// ShellEntry's /atproto routes do (cloud/worker.ts atprotoRoute).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Seen = { path: string; method: string; type: string | null; body: unknown };

let seen: Seen[];
let signedIn: boolean;
let route: (path: string, init: RequestInit) => Response | undefined;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.resetModules();
  seen = [];
  signedIn = true;
  route = () => undefined;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "https://appos.test");
    const headers = new Headers(init.headers);
    seen.push({ path: url.pathname + url.search, method: init.method ?? "GET", type: headers.get("content-type"), body: init.body instanceof ArrayBuffer ? [...new Uint8Array(init.body)] : init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === "/api/auth/session") return json(200, { user: signedIn ? { id: "u1", name: "Simon" } : null });
    return route(url.pathname, init) ?? json(404, { error: "not-found", message: "Not found" });
  });
});
afterEach(() => vi.unstubAllGlobals());

const DOCS = { collections: ["site.standard.document"], blobs: ["image/*"], rpc: [] };
const APP = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const load = () => import("../../src/lib/atproto-account");

describe("atprotoCall", () => {
  it("relays an XRPC call with the app's ceiling, and answers the PDS's answer", async () => {
    route = (p) => (p === "/api/cloud/atproto/call" ? json(200, { status: 200, headers: {}, body: '{"uri":"at://x"}' }) : undefined);
    const { atprotoCall } = await load();
    const request = { method: "POST", path: "/xrpc/com.atproto.repo.createRecord", headers: { "content-type": "application/json" }, body: "{}" };
    expect(await atprotoCall(APP, DOCS, request)).toEqual({ answer: { status: 200, headers: {}, body: '{"uri":"at://x"}' } });
    expect(seen.at(-1)).toMatchObject({ path: "/api/cloud/atproto/call", method: "POST", body: { app: APP, atproto: DOCS, request } });
  });

  it("sends a blob's bytes to /blob with its type, the app and its ceiling", async () => {
    route = (p) => (p === "/api/cloud/atproto/blob" ? json(200, { status: 200, headers: {}, body: '{"blob":{}}' }) : undefined);
    const { atprotoCall } = await load();
    const bytes = new Uint8Array([137, 80, 78, 71]).buffer;
    expect(await atprotoCall(APP, DOCS, { method: "POST", path: "/xrpc/com.atproto.repo.uploadBlob", headers: { "Content-Type": "image/png" }, body: bytes })).toMatchObject({ answer: { status: 200 } });
    const sent = seen.at(-1)!;
    expect(sent.type).toBe("image/png");
    expect(sent.body).toEqual([137, 80, 78, 71]);
    const q = new URLSearchParams(sent.path.split("?")[1]);
    expect([q.get("app"), JSON.parse(q.get("atproto")!)]).toEqual([APP, DOCS]);
  });

  it("answers whoami, and null when no Atmosphere account is in appOS", async () => {
    let connected = false;
    route = (p) => (p === "/api/cloud/atproto/call" ? (connected ? json(200, { whoami: { did: "did:plc:x" } }) : json(403, { error: "not-connected", message: "Connect first." })) : undefined);
    const { atprotoCall } = await load();
    expect(await atprotoCall(APP, DOCS, { whoami: true })).toEqual({ whoami: null });
    connected = true;
    expect(await atprotoCall(APP, DOCS, { whoami: true })).toEqual({ whoami: { did: "did:plc:x" } });
  });

  it("throws the cloud's refusal by its code, and not-connected signed out", async () => {
    route = () => json(403, { error: "more-scope", message: "Connect again." });
    const { atprotoCall } = await load();
    await expect(atprotoCall(APP, DOCS, { path: "/xrpc/x.y.z" })).rejects.toMatchObject({ code: "more-scope", message: "Connect again." });
    signedIn = false;
    const fresh = await (vi.resetModules(), load());
    await expect(fresh.atprotoCall(APP, DOCS, { path: "/xrpc/x.y.z" })).rejects.toMatchObject({ code: "not-connected" });
  });
});

describe("the account's Atmosphere summary", () => {
  it("is loaded once, tells listeners, and follows a decision pushed to the account", async () => {
    let apps: Record<string, unknown> = {};
    route = (p, init) => {
      if (p === "/api/cloud/atproto" && (init.method ?? "GET") === "GET") return json(200, { configured: true, linked: null, connected: null, apps });
      if (p === "/api/cloud/atproto/apps") {
        apps = { ...apps, ...(JSON.parse(String(init.body)) as Record<string, unknown>) };
        return json(200, { ok: true });
      }
      return undefined;
    };
    const { loadCloudAtproto, onCloudAtprotoChanged, pushAtprotoPolicy, accountAtprotoGrant } = await load();
    let told = 0;
    onCloudAtprotoChanged(() => told++);
    expect(await loadCloudAtproto()).toMatchObject({ configured: true, apps: {} });
    await loadCloudAtproto();
    expect(seen.filter((s) => s.path === "/api/cloud/atproto")).toHaveLength(1);
    expect(await accountAtprotoGrant(APP)).toBeUndefined();
    await pushAtprotoPolicy(APP, { allowed: false, ...DOCS });
    expect(await accountAtprotoGrant(APP)).toBe("denied");
    expect(told).toBe(2);
  });
});
