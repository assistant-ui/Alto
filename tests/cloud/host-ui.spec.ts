// Settings → Actor hosts end to end, signed out of appOS (a host needs no
// appOS account): Add a host sends the browser to a (mocked) host's authorize
// page with this shell's client metadata URL, PKCE and a state; the host
// sends it back with a code; the shell trades it, with a DPoP proof, for a
// token. Two hosts, each with its own token and key; one made the default;
// Remove revokes one. Also: a host that says no, and an answer whose state is
// not ours.
import { expect, test, type Page, type Route } from "@playwright/test";

const HOST = "https://home.test";
const WORK = "https://work.test";
const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString()) as Record<string, any>;
const sha = async (s: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("base64url");
const TOKEN = "h".repeat(43);

interface Seen {
  authorize?: URLSearchParams;
  token?: { form: URLSearchParams; proof: string; origin: string | null };
  revoke?: { auth: string | null; proof: string };
}

/** A host (home.test by default): approves (or refuses) at /authorize, answers /token like nomOS. */
async function mockHost(page: Page, { host = HOST, approve = true, state }: { host?: string; approve?: boolean; state?: string } = {}) {
  const seen: Seen = {};
  let challenge = "";
  const cors = (route: Route) => ({
    "access-control-allow-origin": route.request().headers()["origin"] ?? "*",
    "access-control-allow-headers": "authorization, dpop, content-type",
    "access-control-allow-methods": "GET, POST, DELETE",
  });
  await page.route(`${host}/**`, async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    if (url.pathname === "/appos-host/authorize") {
      seen.authorize = url.searchParams;
      challenge = url.searchParams.get("code_challenge") ?? "";
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", state ?? url.searchParams.get("state")!);
      back.searchParams.set(approve ? "code" : "error", approve ? "code-1" : "access_denied");
      back.searchParams.set("iss", host);
      return route.fulfill({ status: 302, headers: { location: back.href } });
    }
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(route) });
    if (url.pathname === "/appos-host/v1/token" && r.method() === "POST") {
      const form = new URLSearchParams(r.postData() ?? "");
      seen.token = { form, proof: r.headers()["dpop"] ?? "", origin: r.headers()["origin"] ?? null };
      if ((await sha(form.get("code_verifier") ?? "")) !== challenge) return route.fulfill({ status: 400, headers: cors(route), json: { error: "invalid_grant" } });
      return route.fulfill({ status: 200, headers: cors(route), json: { access_token: TOKEN, token_type: "DPoP" } });
    }
    if (url.pathname === "/appos-host/v1/token" && r.method() === "DELETE") {
      seen.revoke = { auth: r.headers()["authorization"] ?? null, proof: r.headers()["dpop"] ?? "" };
      return route.fulfill({ status: 204, headers: cors(route) });
    }
    return route.fulfill({ status: 404, headers: cors(route), json: { error: "not-found" } });
  });
  return seen;
}

test("the protected resource metadata names the accounts issuer, so a CLI finds it from any URL here", async ({ request, baseURL }) => {
  const res = await request.get("/.well-known/oauth-protected-resource");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.resource).toBe(baseURL);
  expect(body.authorization_servers).toEqual([expect.stringMatching(/^http:\/\/(localhost|127\.0\.0\.1):10125$/)]);
});

test("the shell's client metadata document names it and where hosts send the user back", async ({ request, baseURL }) => {
  const res = await request.get("/oauth-client.json");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({
    client_id: `${baseURL}/oauth-client.json`,
    client_name: "appOS",
    client_uri: baseURL,
    redirect_uris: [`${baseURL}/settings`],
    token_endpoint_auth_method: "none",
    dpop_bound_access_tokens: true,
  });
});

test("two hosts: each authorized with PKCE and its own DPoP-bound token; one made the default; one removed", async ({ page, baseURL }) => {
  const seen = await mockHost(page);
  const work = await mockHost(page, { host: WORK });
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Actor hosts" });
  const row = (name: string) => section.getByRole("listitem", { name });
  // Only the cloud at first, and it is the default.
  await expect(row("appOS cloud")).toContainText("Default");
  await expect(row("appOS cloud").getByRole("button", { name: "Remove" })).toHaveCount(0);

  await section.getByLabel("Host URL").fill(`${HOST}/`);
  await section.getByRole("button", { name: "Add a host" }).click();
  await expect(row("home.test")).toBeVisible();
  // The code is gone from the address bar.
  expect(new URL(page.url()).search).toBe("");

  const a = seen.authorize!;
  expect(a.get("response_type")).toBe("code");
  expect(a.get("client_id")).toBe(`${baseURL}/oauth-client.json`);
  expect(a.get("redirect_uri")).toBe(`${baseURL}/settings`);
  expect(a.get("code_challenge_method")).toBe("S256");
  expect(a.get("state")).toMatch(/^[A-Za-z0-9_-]{22}$/);

  const t = seen.token!;
  expect(t.origin).toBe(baseURL);
  expect(Object.fromEntries(t.form)).toMatchObject({ grant_type: "authorization_code", code: "code-1", client_id: `${baseURL}/oauth-client.json`, redirect_uri: `${baseURL}/settings` });
  const [h, p] = t.proof.split(".");
  expect(dec(h)).toMatchObject({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256" } });
  expect(dec(p)).toMatchObject({ htm: "POST", htu: `${HOST}/appos-host/v1/token` });

  // A second host, with a key of its own.
  await section.getByLabel("Host URL").fill("work.test");
  await section.getByRole("button", { name: "Add a host" }).click();
  await expect(row("work.test")).toBeVisible();
  await expect(row("home.test")).toBeVisible();
  expect(dec(work.token!.proof.split(".")[1])).toMatchObject({ htu: `${WORK}/appos-host/v1/token` });
  expect(dec(work.token!.proof.split(".")[0]).jwk).not.toEqual(dec(h).jwk);
  // Adding a host doesn't move the default.
  await expect(row("appOS cloud")).toContainText("Default");

  await row("work.test").getByRole("button", { name: "Make default" }).click();
  await expect(row("work.test")).toContainText("Default");
  await expect(row("appOS cloud")).not.toContainText("Default");
  await expect(row("appOS cloud").getByRole("button", { name: "Make default" })).toBeVisible();

  // Kept after a reload.
  await page.reload();
  await expect(row("home.test")).toBeVisible();
  await expect(row("work.test")).toContainText("Default");

  await row("home.test").getByRole("button", { name: "Remove" }).click();
  await expect(row("home.test")).toHaveCount(0);
  await expect(row("work.test")).toContainText("Default");
  await expect.poll(() => seen.revoke?.auth).toBe(`DPoP ${TOKEN}`);
  expect(work.revoke).toBeUndefined();
  const proof = seen.revoke!.proof.split(".");
  expect(dec(proof[0]).jwk).toEqual(dec(h).jwk);
  expect(dec(proof[1])).toMatchObject({ htm: "DELETE", htu: `${HOST}/appos-host/v1/token`, ath: await sha(TOKEN) });

  // Removing the default makes the cloud the default again.
  await row("work.test").getByRole("button", { name: "Remove" }).click();
  await expect(row("work.test")).toHaveCount(0);
  await expect(row("appOS cloud")).toContainText("Default");
  await expect.poll(() => work.revoke?.auth).toBe(`DPoP ${TOKEN}`);
});

test("a host that says no, and an answer this page didn't ask for, connect nothing", async ({ page }) => {
  await mockHost(page, { approve: false });
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Actor hosts" });
  // A bare host name is https.
  await section.getByLabel("Host URL").fill("home.test");
  await section.getByRole("button", { name: "Add a host" }).click();
  await expect(section.getByRole("alert")).toHaveText("The host said no.");
  await expect(section.getByRole("button", { name: "Add a host" })).toBeVisible();

  await page.unrouteAll();
  const seen = await mockHost(page, { state: "not-ours" });
  await section.getByLabel("Host URL").fill(HOST);
  await section.getByRole("button", { name: "Add a host" }).click();
  await expect(section.getByRole("alert")).toContainText("doesn't match a request from here");
  expect(seen.token).toBeUndefined();
  await expect(section.getByRole("listitem")).toHaveCount(1);
});
