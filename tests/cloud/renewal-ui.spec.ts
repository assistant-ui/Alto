// A browser that sends a refresh token the dashboard already exchanged stays signed in, and the token is never sent
// to accounts again (dashboard/renewal.ts, LIFE-3042). The stand-in accounts refuses a spent refresh token outright,
// so without the record each case below ends signed out.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { cloudAccount, signInToCloud } from "../e2e/helpers";
import { DASHBOARD, MOCK as ACCOUNTS } from "./apps";

const AT = "aui-appos-test.at";
const RT = "aui-appos-test.rt";

/**
 * Signed in, then off the page: the shell's own requests (Home's catalog and actors as it loads, its update scan)
 * renew the sign-in like any other, and one that renewed beside a step here and answered after the next could put an
 * access token back in the jar, so the renewal that step means to make never happens. Each step here is a request of
 * the test's own, on the context's cookies (page.request).
 */
async function signIn(page: Page, who: string) {
  await signInToCloud(page, who);
  await page.goto("about:blank");
}

const cookie = async (context: BrowserContext, name: string) => (await context.cookies()).find((c) => c.name === name && c.value !== "")?.value;
/** The browser's jar holds this refresh token and no access token: the next request renews. */
async function holdOnly(context: BrowserContext, refresh: string) {
  const all = await context.cookies();
  const rt = all.find((c) => c.name === RT)!;
  await context.clearCookies({ name: AT });
  await context.addCookies([{ ...rt, value: refresh }]);
}
const session = async (page: Page) => (await (await page.request.get("/api/auth/session")).json()) as { user: { name?: string } | null };
const revoked = async (page: Page, token: string) =>
  ((await (await page.request.get(`${ACCOUNTS}/__control/revoked?token=${encodeURIComponent(token)}`)).json()) as { revoked: boolean }).revoked;

test("an answer whose cookies never reached the browser: the spent token is answered from the record, signed in", { tag: "@e2e" }, async ({ page, context }) => {
  await signIn(page, `renewal-lost-${Date.now()}`);
  const first = (await cookie(context, RT))!;
  // A renewal: the access token is gone, so the next request spends `first`.
  await context.clearCookies({ name: AT });
  expect((await session(page)).user).not.toBeNull();
  const second = (await cookie(context, RT))!;
  expect(second).not.toBe(first);
  expect(await revoked(page, first)).toBe(true);

  // Its answer is lost: the browser still holds `first`.
  await holdOnly(context, first);
  expect((await session(page)).user).not.toBeNull();
  const third = (await cookie(context, RT))!;
  expect([first, second]).not.toContain(third);
  // The page still works signed in.
  await page.goto("/accounts");
  await expect(cloudAccount(page)).toBeVisible();
});

test("a tab that slept past a renewal sends its old cookies: nothing is spent and the browser's newer cookies stay", { tag: "@e2e" }, async ({ page, context, playwright }) => {
  await signIn(page, `renewal-stale-${Date.now()}`);
  const first = (await cookie(context, RT))!;
  await context.clearCookies({ name: AT });
  expect((await session(page)).user).not.toBeNull();
  const second = (await cookie(context, RT))!;
  await context.clearCookies({ name: AT });
  expect((await session(page)).user).not.toBeNull();
  const newest = (await cookie(context, RT))!;
  // Two renewals: `first` and then `second` were spent.
  expect([first, second]).not.toContain(newest);
  expect(await revoked(page, newest)).toBe(false);

  // The held request: the old cookies, sent now.
  const held = await playwright.request.newContext({ baseURL: DASHBOARD });
  const res = await held.get("/api/auth/session", { headers: { cookie: `${RT}=${first}` } });
  expect(res.headers()["set-cookie"] ?? "").not.toContain(RT);
  await held.dispose();
  // Nothing was spent: the browser's own token still works.
  expect(await revoked(page, newest)).toBe(false);
  expect((await session(page)).user).not.toBeNull();
});

test("two tabs renewing at once both stay signed in", { tag: "@e2e" }, async ({ page, context }) => {
  await signIn(page, `renewal-tabs-${Date.now()}`);
  await context.clearCookies({ name: AT });
  const other = await context.newPage();
  const [a, b] = await Promise.all([session(page), session(other)]);
  expect(a.user).not.toBeNull();
  expect(b.user).not.toBeNull();
  expect((await session(page)).user).not.toBeNull();
});
