// Sign out of appOS signs out of assistant-ui too (single sign-out): the
// refresh token appOS held is revoked at accounts, accounts' session ends
// through end-session with the token's logout proof (mock-accounts.ts checks
// it like accounts does), and the next sign-in asks who you are again.
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "../e2e/helpers";

const ACCOUNTS = "http://localhost:10125";
/** aui-auth's cookies for the test client on plain-http localhost (`__Host-aui.at`/`.rt` on https). */
const AT = "aui-appos-test.at";
const RT = "aui-appos-test.rt";

async function signIn(page: Page, who: string) {
  await page.goto("/");
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".home")).toBeVisible();
  await expect((await openMenu(page)).getByTestId("account-name")).toBeVisible();
  await page.keyboard.press("Escape");
}

/** Cookies by name, on any path (cookies don't keep ports apart, so localhost's are both servers'). */
const named = async (page: Page, ...names: string[]) =>
  (await page.context().cookies()).filter((c) => names.includes(c.name) && c.value !== "");

test("Sign out ends the assistant-ui session, revokes appOS's refresh token, and the next sign-in asks again", async ({ page }) => {
  await signIn(page, `signout-${Date.now()}`);
  const before = await named(page, RT, AT, "mock_user", "mock_sid");
  const refresh = before.find((c) => c.name === RT)?.value;
  const sid = before.find((c) => c.name === "mock_sid")?.value;
  expect(refresh).toBeTruthy();
  expect(sid).toBeTruthy();
  expect(before.map((c) => c.name).sort()).toEqual([AT, RT, "mock_sid", "mock_user"].sort());

  // Sign out takes the browser through accounts (a fetch would leave its session) and back to Home, signed out.
  const endSession = page.waitForRequest((r) => r.isNavigationRequest() && r.url().startsWith(`${ACCOUNTS}/api/auth/oauth2/end-session`));
  const home = page.waitForResponse((r) => r.request().isNavigationRequest() && r.url() === "http://localhost:10071/" && Boolean(r.request().redirectedFrom()?.url().endsWith("/api/auth/logout-complete")));
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign out" }).click();
  const sent = new URL((await endSession).url());
  expect(sent.searchParams.get("client_id")).toBeTruthy();
  expect(sent.searchParams.get("logout_hint")).toBeTruthy();
  expect(sent.searchParams.get("post_logout_redirect_uri")).toBe("http://localhost:10071/api/auth/logout-complete");
  await home;
  await page.waitForLoadState();
  await expect((await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" })).toBeVisible();
  await page.keyboard.press("Escape");

  // appOS's cookies and accounts' session are both gone; accounts ended this very session.
  expect(await named(page, RT, AT, "mock_user", "mock_sid")).toEqual([]);
  expect(await (await page.request.get(`${ACCOUNTS}/__control/ended`)).json()).toContain(sid);
  // A copied refresh token no longer works.
  expect(await (await page.request.get(`${ACCOUNTS}/__control/revoked?token=${encodeURIComponent(refresh!)}`)).json()).toEqual({ revoked: true });
  expect(await (await page.request.get("/api/auth/session")).json()).toEqual({ user: null });

  // Signing in again asks who you are instead of going straight through.
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await expect(page.getByLabel("Sign in as")).toBeVisible();
});

test("logout refuses a GET and a cross-site POST, and accounts keeps the session for an end-session without its proof", async ({ page }) => {
  await signIn(page, `signout-guard-${Date.now()}`);
  // Link prefetching runs a GET.
  expect((await page.request.get("/api/auth/logout", { maxRedirects: 0 })).status()).toBe(405);
  // A form on another site.
  const cross = await page.request.post("/api/auth/logout", { headers: { origin: "https://evil.example" }, maxRedirects: 0 });
  expect(cross.status()).toBe(403);
  // accounts keeps the session for an end-session without this session's proof (another site's link).
  const forged = await page.request.get(
    `${ACCOUNTS}/api/auth/oauth2/end-session?client_id=appos-test&logout_hint=nope&post_logout_redirect_uri=${encodeURIComponent("https://evil.example/")}`,
    { maxRedirects: 0 },
  );
  expect(forged.status()).toBe(200);
  await page.reload();
  await expect((await openMenu(page)).getByTestId("account-name")).toBeVisible();
  expect((await named(page, "mock_user", "mock_sid")).length).toBe(2);
});

test("the dashboard's CSP lets Sign out's form reach this origin and accounts only", async ({ page }) => {
  const res = await page.request.get("/");
  const formAction = (res.headers()["content-security-policy"] ?? "").split(";").map((d) => d.trim()).find((d) => d.startsWith("form-action"));
  expect(formAction).toBe(`form-action 'self' ${ACCOUNTS}`);
});
