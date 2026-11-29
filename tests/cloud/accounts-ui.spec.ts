// Manage accounts end to end: none at first; Add account → appOS Cloud signs in
// with (mock) accounts; Add account → Custom… types a host's address, reads
// its sign-in metadata (RFC 8414), and sends the browser to its authorization
// endpoint with this shell's client metadata URL, PKCE, a state and the login
// hint; the host sends it back with a code; the shell trades it, with a DPoP
// proof, for a token and who signed in. Several accounts at once, each host
// with its own token and key; one made the default; Sign out revokes one.
// Also: a host that says no, an answer whose state is not ours, an address
// that isn't an appOS host, and metadata that would sign in elsewhere.
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { accountList, addAccount, cloudAccount, hostAccountRow, hostMetadata, openMenu, startHostSignIn } from "../e2e/helpers";

const HOST = "https://home.test";
const WORK = "https://work.test";
const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString()) as Record<string, any>;
const sha = async (s: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("base64url");
const TOKEN = "h".repeat(43);
const shots = process.env.SCREENSHOT_DIR;

interface Seen {
  metadata: number;
  authorize?: URLSearchParams;
  token?: { form: URLSearchParams; proof: string; origin: string | null };
  revoke?: { auth: string | null; proof: string };
}

/** A host (home.test by default): serves its metadata, approves (or refuses) at /appos-host/authorize, answers /token like nomOS. */
async function mockHost(
  page: Page,
  { host = HOST, approve = true, state, metadata = hostMetadata(host), account }: { host?: string; approve?: boolean; state?: string; metadata?: object | null; account?: object } = {},
) {
  const seen: Seen = { metadata: 0 };
  let challenge = "";
  const cors = (route: Route) => ({
    "access-control-allow-origin": route.request().headers()["origin"] ?? "*",
    "access-control-allow-headers": "authorization, dpop, content-type",
    "access-control-allow-methods": "GET, POST, DELETE",
  });
  await page.route(`${host}/**`, async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      seen.metadata++;
      return metadata ? route.fulfill({ headers: cors(route), json: metadata }) : route.fulfill({ status: 404, headers: cors(route), body: "Not found" });
    }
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
      return route.fulfill({ status: 200, headers: cors(route), json: { access_token: TOKEN, token_type: "DPoP", ...(account && { account }) } });
    }
    if (url.pathname === "/appos-host/v1/token" && r.method() === "DELETE") {
      seen.revoke = { auth: r.headers()["authorization"] ?? null, proof: r.headers()["dpop"] ?? "" };
      return route.fulfill({ status: 204, headers: cors(route) });
    }
    return route.fulfill({ status: 404, headers: cors(route), json: { error: "not-found" } });
  });
  return seen;
}

/** Screenshots on a desktop and a phone, when SCREENSHOT_DIR is set. */
async function shoot(page: Page, name: string) {
  if (!shots) return;
  const size = page.viewportSize();
  for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: join(shots, `${name}-${label}.png`) });
  }
  if (size) await page.setViewportSize(size);
}

test("the shell's client metadata document names it and where hosts send the user back", { tag: "@e2e" }, async ({ request, baseURL }) => {
  const res = await request.get("/oauth-client.json");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({
    client_id: `${baseURL}/oauth-client.json`,
    client_name: "appOS",
    client_uri: baseURL,
    redirect_uris: [`${baseURL}/accounts`],
    token_endpoint_auth_method: "none",
    dpop_bound_access_tokens: true,
  });
});

test("no accounts at first; Manage accounts in appOS's menu; the appOS Cloud and Custom… to pick from", { tag: "@e2e" }, async ({ page }) => {
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByTestId("accounts-summary")).toHaveText("Not signed in");
  await expect(menu.getByRole("menuitem", { name: /Sign in with/ })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Manage accounts" }).click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByTestId("accounts-empty")).toContainText("No accounts yet");
  await expect(accountList(page)).toHaveCount(0);
  await shoot(page, "accounts-empty");
  const add = await addAccount(page);
  await expect(add.getByRole("button", { name: /^appOS Cloud/ })).toBeEnabled();
  await expect(add.getByRole("button", { name: /^Custom/ })).toBeVisible();
  await shoot(page, "accounts-add-picker");
  await add.getByRole("button", { name: /^Custom/ }).click();
  await expect(add.getByLabel("Host address")).toBeFocused();
  await add.getByLabel("Host address").fill("home.example.com");
  await shoot(page, "accounts-add-custom");
});

test("several accounts: the appOS Cloud, then two hosts, each authorized with PKCE and its own DPoP-bound token; one made the default; one signed out", { tag: "@e2e" }, async ({ page, baseURL }) => {
  // The appOS Cloud first.
  await (await addAccount(page)).getByRole("button", { name: /^appOS Cloud/ }).click();
  await page.getByLabel("Sign in as").fill(`accounts-${Date.now()}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(cloudAccount(page)).toContainText("New files go here");
  await expect(cloudAccount(page).getByTestId("appos-id")).not.toBeEmpty();
  // One account per host: the cloud is taken.
  await expect((await addAccount(page)).getByRole("button", { name: /^appOS Cloud/ })).toBeDisabled();

  // A host, typed like an email address: its part after the @ is the host, and the whole goes along as login_hint.
  const seen = await mockHost(page, { account: { name: "Simon", email: "simon@home.test", picture: "javascript:alert(1)" } });
  const work = await mockHost(page, { host: WORK });
  await startHostSignIn(page, "simon@home.test");
  const home = hostAccountRow(page, "home.test");
  await expect(home).toBeVisible();
  await expect(home.getByTestId("account-name")).toHaveText("Simon");
  await expect(home).toContainText("simon@home.test");
  // No picture but https: the initial.
  await expect(home.getByTestId("avatar")).toHaveText("S");
  // The code is gone from the address bar.
  expect(new URL(page.url()).search).toBe("");
  // Read to sign in, then once more as the shell registers the saved host (whether it says it's always on).
  await expect.poll(() => seen.metadata).toBe(2);

  const a = seen.authorize!;
  expect(a.get("response_type")).toBe("code");
  expect(a.get("client_id")).toBe(`${baseURL}/oauth-client.json`);
  expect(a.get("redirect_uri")).toBe(`${baseURL}/accounts`);
  expect(a.get("code_challenge_method")).toBe("S256");
  expect(a.get("state")).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(a.get("login_hint")).toBe("simon@home.test");

  const t = seen.token!;
  expect(t.origin).toBe(baseURL);
  expect(Object.fromEntries(t.form)).toMatchObject({ grant_type: "authorization_code", code: "code-1", client_id: `${baseURL}/oauth-client.json`, redirect_uri: `${baseURL}/accounts` });
  const [h, p] = t.proof.split(".");
  expect(dec(h)).toMatchObject({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256" } });
  expect(dec(p)).toMatchObject({ htm: "POST", htu: `${HOST}/appos-host/v1/token` });

  // A second host, by its bare address, with a key of its own; it said nothing about who signed in.
  await startHostSignIn(page, "work.test");
  const workRow = hostAccountRow(page, "work.test");
  await expect(workRow).toBeVisible();
  await expect(workRow.getByTestId("account-name")).toHaveText("work.test");
  expect(work.authorize!.get("login_hint")).toBeNull();
  expect(dec(work.token!.proof.split(".")[1])).toMatchObject({ htu: `${WORK}/appos-host/v1/token` });
  expect(dec(work.token!.proof.split(".")[0]).jwk).not.toEqual(dec(h).jwk);
  await expect(accountList(page).getByRole("listitem")).toHaveCount(3);
  // Adding a host doesn't move the default.
  await expect(cloudAccount(page)).toContainText("New files go here");
  await shoot(page, "accounts-list");

  // appOS's menu sums them up.
  await page.goto("/");
  await expect((await openMenu(page)).getByTestId("accounts-summary")).toHaveText("3 accounts");
  await page.keyboard.press("Escape");
  await page.goto("/accounts");

  await workRow.getByRole("button", { name: "Make default" }).click();
  await expect(workRow).toContainText("New files go here");
  await expect(cloudAccount(page)).not.toContainText("New files go here");
  await expect(cloudAccount(page).getByRole("button", { name: "Make default" })).toBeVisible();

  // Kept after a reload.
  await page.reload();
  await expect(home).toBeVisible();
  await expect(workRow).toContainText("New files go here");

  await home.getByRole("button", { name: "Sign out" }).click();
  await expect(home).toHaveCount(0);
  await expect(workRow).toContainText("New files go here");
  await expect.poll(() => seen.revoke?.auth).toBe(`DPoP ${TOKEN}`);
  expect(work.revoke).toBeUndefined();
  const proof = seen.revoke!.proof.split(".");
  expect(dec(proof[0]).jwk).toEqual(dec(h).jwk);
  expect(dec(proof[1])).toMatchObject({ htm: "DELETE", htu: `${HOST}/appos-host/v1/token`, ath: await sha(TOKEN) });

  // Signing out of the default makes the cloud the default again; the cloud's account stays.
  await workRow.getByRole("button", { name: "Sign out" }).click();
  await expect(workRow).toHaveCount(0);
  await expect(cloudAccount(page)).toContainText("New files go here");
  await expect.poll(() => work.revoke?.auth).toBe(`DPoP ${TOKEN}`);
});

test("a host that says no, an answer this page didn't ask for, and addresses that aren't appOS hosts add nothing", { tag: "@e2e" }, async ({ page }) => {
  await mockHost(page, { approve: false });
  await startHostSignIn(page, "home.test");
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("The host said no.");
  await expect(page.getByRole("button", { name: "Add account" })).toBeVisible();

  await page.unrouteAll();
  let seen = await mockHost(page, { state: "not-ours" });
  await startHostSignIn(page, HOST);
  await expect(alert).toContainText("doesn't match a request from here");
  expect(seen.token).toBeUndefined();

  // No metadata: not an appOS host, and the page stays here.
  await page.unrouteAll();
  seen = await mockHost(page, { metadata: null });
  await startHostSignIn(page, "home.test");
  await expect(alert).toContainText("home.test isn't an appOS host");
  expect(seen.authorize).toBeUndefined();
  await expect(page).toHaveURL(/\/accounts$/);

  // Metadata that would sign in on another site.
  await page.unrouteAll();
  seen = await mockHost(page, { metadata: { ...hostMetadata(HOST), authorization_endpoint: "https://evil.test/authorize" } });
  await startHostSignIn(page, "home.test");
  await expect(alert).toContainText("signs in on another site");
  expect(seen.authorize).toBeUndefined();

  // Not a host at all.
  await startHostSignIn(page, "javascript:alert(1)");
  await expect(alert).toContainText("Type the host's address");
  await startHostSignIn(page, "http://home.test");
  await expect(alert).toContainText("Type the host's address");
  await expect(page.getByTestId("accounts-empty")).toBeVisible();
  await shoot(page, "accounts-error");
});
