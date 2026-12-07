// The fake Atmosphere (tests/fake-atproto.ts), for the cloud suites: the cloud's test env sends every fetch to an
// *.atproto.test host to /__mock/atproto/<host>/<path> (APPOS_TEST_ATPROTO, cloud/atproto.ts atprotoFetch), and the
// authorization page sends the browser back to the test dashboard. The authorization server reads appOS's client
// metadata from the dashboard, as a real one reads it from appOS's origin.
//
// GET /__control/atproto-calls lists what reached the PDS; POST /__control/atproto { revoke?: true, expire?: true }
// revokes every session or expires every access token.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createFakeAtproto } from "../fake-atproto.ts";
import { DASHBOARD } from "./ports.ts";

const PREFIX = "/__mock/atproto/";

const fake = createFakeAtproto({
  async clientMetadata(clientId) {
    const res = await fetch(`${DASHBOARD}${new URL(clientId).pathname}`);
    if (!res.ok) throw new Error(`appOS's client metadata answered ${res.status}`);
    return res.json();
  },
  redirectOrigin: DASHBOARD,
});

export const FAKE_ATPROTO = { did: fake.did, handle: fake.handle };

/** Answers the request if it is the fake Atmosphere's (true), else leaves it (false). */
export async function mockAtproto(req: IncomingMessage, res: ServerResponse, url: URL, readBody: () => Promise<Buffer>): Promise<boolean> {
  if (url.pathname === "/__control/atproto-calls" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(fake.calls));
    return true;
  }
  if (url.pathname === "/__control/atproto" && req.method === "POST") {
    const b = JSON.parse((await readBody()).toString() || "{}") as { revoke?: boolean; expire?: boolean };
    if (b.revoke) fake.revokeAll();
    if (b.expire) fake.expireAccess();
    res.end("ok");
    return true;
  }
  if (!url.pathname.startsWith(PREFIX)) return false;
  const [host, ...rest] = url.pathname.slice(PREFIX.length).split("/");
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await readBody());
  const answer = await fake.fetch(`https://${host}/${rest.join("/")}${url.search}`, { method, headers, body, redirect: "manual" });
  res.writeHead(answer.status, Object.fromEntries(answer.headers));
  res.end(Buffer.from(await answer.arrayBuffer()));
  return true;
}
