// The Atmosphere account in appOS's own pages (01-spec/10-atproto.md): Settings → Atmosphere connects through the PDS's
// sign-in (the fake, tests/cloud/mock-atproto.ts) and back to /settings/atmosphere; an app that declares appos.atproto
// publishes from its frame after appOS asks, saying what it publishes is public, and the frame never holds the session.
import { expect, test, type Page } from "@playwright/test";
import { clickApp, dropFile, signInToCloud } from "../e2e/helpers";
import { MOCK, makeApp, newSigner, probePage } from "./apps";
import { FAKE_ATPROTO } from "./mock-atproto";

const uniq = () => Math.random().toString(36).slice(2, 10);
const DOCS = { collections: ["site.standard.document"], blobs: ["image/*"] };

/** One appos.atproto call from inside the app's own page, as appos-client sends it. */
async function atprotoFromFrame(page: Page, id: string, request: unknown) {
  const frame = await probePage(page);
  return frame.evaluate(
    ({ id, request }) =>
      new Promise<Record<string, unknown>>((resolve) => {
        addEventListener("message", (e) => {
          const d = e.data as { type?: string; id?: string };
          if (d?.type === "appos:atproto:reply" && d.id === id) resolve(e.data as Record<string, unknown>);
        });
        parent.postMessage({ type: "appos:atproto", id, request }, "*");
      }),
    { id, request },
  );
}

const publish = (title: string) => ({
  method: "POST",
  path: "/xrpc/com.atproto.repo.createRecord",
  headers: { "content-type": "application/json", authorization: "Bearer from-the-frame" },
  body: JSON.stringify({ repo: FAKE_ATPROTO.did, collection: "site.standard.document", record: { $type: "site.standard.document", title } }),
});

test("Settings connects an Atmosphere account by handle; an app's page publishes after the person allows it", { tag: "@e2e" }, async ({ page, context }) => {
  test.setTimeout(120_000);
  // The PDS's sign-in page is the fake's, on the mock; it approves at once and sends the browser back to Settings.
  await context.route("https://*.atproto.test/**", async (route) => {
    const url = new URL(route.request().url());
    const res = await fetch(`${MOCK}/__mock/atproto/${url.host}${url.pathname}${url.search}`, { redirect: "manual" });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Notes", appos: { atproto: DOCS } });
  await signInToCloud(page, `simon-${uniq()}`);

  // Not connected: whoami says none without asking, a write gets not-connected, and appOS offers Connect.
  await dropFile(page, "Notes.swbn", app.swbn);
  await expect(page.getByText("Added Notes")).toBeVisible();
  await clickApp(page, "Notes");
  expect(await atprotoFromFrame(page, "at-0", { whoami: true })).toMatchObject({ whoami: null });
  expect(await atprotoFromFrame(page, "at-1", publish("x"))).toMatchObject({ error: "not-connected" });
  const setup = page.getByTestId("ai-setup-prompt");
  await expect(setup).toContainText("Notes wants to use your Atmosphere account");
  await expect(setup).toContainText("isn't connected yet");
  await setup.getByRole("button", { name: "Connect" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // Connect by handle: the PDS's sign-in, and back to Settings showing the account.
  const section = page.getByRole("region", { name: "Atmosphere" });
  await section.getByLabel("Atmosphere handle").fill(FAKE_ATPROTO.handle);
  await section.getByRole("button", { name: "Connect" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(section.getByTestId("atproto-account")).toHaveText(`@${FAKE_ATPROTO.handle}`);
  if (process.env.APPOS_SHOTS) await section.screenshot({ path: `${process.env.APPOS_SHOTS}/atproto-settings.png` });

  // The app asks; appOS prompts, says what it publishes is public, and the record lands in the person's repo.
  await page.goto("/");
  await clickApp(page, "Notes");
  const reply = atprotoFromFrame(page, "at-2", { whoami: true });
  const prompt = page.getByTestId("permission-prompt");
  await expect(prompt).toContainText("Notes wants to publish to your Atmosphere account");
  await expect(prompt).toContainText("Anyone can see what it publishes");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/atproto-prompt.png` });
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  expect(await reply).toMatchObject({ whoami: { did: FAKE_ATPROTO.did, handle: FAKE_ATPROTO.handle } });

  // Allowed after the sign-in, which doesn't cover documents yet: appOS offers to connect again, which signs in at
  // once asking for what the allowed app needs, and the page then publishes, without the session.
  expect(await atprotoFromFrame(page, "at-3", publish("Hello"))).toMatchObject({ error: "more-scope" });
  await expect(setup).toContainText("needs to allow more");
  await setup.getByRole("button", { name: "Connect again" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(section.getByTestId("atproto-account")).toHaveText(`@${FAKE_ATPROTO.handle}`);
  await page.goto("/");
  await clickApp(page, "Notes");
  const made = (await atprotoFromFrame(page, "at-4", publish("Hello"))) as { answer: { status: number; body: string } };
  expect(made.answer.status).toBe(200);
  expect(JSON.parse(made.answer.body).uri).toMatch(new RegExp(`^at://${FAKE_ATPROTO.did}/site.standard.document/`));
  expect(JSON.stringify(made)).not.toMatch(/"(at|rt)_/);

  // Disconnect in Settings: the account is gone, and Connect is back.
  await page.goto("/settings");
  await section.getByRole("button", { name: "Disconnect" }).click();
  await expect(section.getByRole("button", { name: "Connect" })).toBeVisible();
});

test("a newer build that declares more asks the person again before it can use it", { tag: "@e2e" }, async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.route("https://*.atproto.test/**", async (route) => {
    const url = new URL(route.request().url());
    const res = await fetch(`${MOCK}/__mock/atproto/${url.host}${url.pathname}${url.search}`, { redirect: "manual" });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  const signer = await newSigner();
  const v1 = await makeApp({ signer, version: "1.0.0", name: "Notes", appos: { atproto: DOCS } });
  await signInToCloud(page, `simon-${uniq()}`);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Atmosphere" });
  await section.getByLabel("Atmosphere handle").fill(FAKE_ATPROTO.handle);
  await section.getByRole("button", { name: "Connect" }).click();
  await expect(section.getByTestId("atproto-account")).toHaveText(`@${FAKE_ATPROTO.handle}`);

  await page.goto("/");
  await dropFile(page, "Notes.swbn", v1.swbn);
  await expect(page.getByText("Added Notes")).toBeVisible();
  await clickApp(page, "Notes");
  const prompt = page.getByTestId("permission-prompt");
  const first = atprotoFromFrame(page, "v1", { whoami: true });
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  expect(await first).toMatchObject({ whoami: { did: FAKE_ATPROTO.did } });

  // 1.0.1 also declares posts. Using them asks again; the person says no, and nothing is written.
  const v2 = await makeApp({ signer, version: "1.0.1", name: "Notes", appos: { atproto: { ...DOCS, collections: [...DOCS.collections, "app.bsky.feed.post"] } } });
  await page.goto("/");
  await dropFile(page, "Notes.swbn", v2.swbn);
  await expect(page.getByText("Added Notes")).toBeVisible();
  await clickApp(page, "Notes");
  const post = { ...publish("x"), body: JSON.stringify({ repo: FAKE_ATPROTO.did, collection: "app.bsky.feed.post", record: { $type: "app.bsky.feed.post", text: "x" } }) };
  const asked = atprotoFromFrame(page, "v2", post);
  await expect(prompt).toContainText("Notes wants to publish to your Atmosphere account");
  await prompt.getByRole("button", { name: "Don't allow" }).click();
  expect(await asked).toMatchObject({ error: "denied" });
  // The account now holds the no, with the wider ceiling the person saw.
  await expect.poll(async () => ((await (await page.request.get("/api/cloud/atproto")).json()) as { apps: Record<string, { allowed: boolean; collections: string[] }> }).apps[v2.did]).toMatchObject({
    allowed: false,
    collections: ["site.standard.document", "app.bsky.feed.post"],
  });
});
