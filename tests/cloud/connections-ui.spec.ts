// Connections in appOS's own pages (01-spec/10-connections.md): an app's page asks to add one, appOS's dialog takes
// the key or opens the server's sign-in, the page gets an id and never the key, and Settings lists and removes it.
import { expect, test, type Page } from "@playwright/test";
import { clickApp, dropFile, signInToCloud } from "../e2e/helpers";
import { MOCK, makeApp, newSigner, probePage } from "./apps";

const uniq = () => Math.random().toString(36).slice(2, 10);

/** One appos:connections message from inside the app's own page, as appos-client sends it. */
async function fromFrame(page: Page, id: string, message: Record<string, unknown>) {
  const frame = await probePage(page);
  return frame.evaluate(
    ({ id, message }) =>
      new Promise<Record<string, any>>((resolve) => {
        addEventListener("message", (e) => {
          const d = e.data as { type?: string; id?: string };
          if (d?.type === "appos:connections:reply" && d.id === id) resolve(e.data as Record<string, any>);
        });
        parent.postMessage({ type: "appos:connections", id, ...message }, "*");
      }),
    { id, message },
  );
}

test("an app asks for a connection; the person types the key into appOS's dialog, and removes it in Settings", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  const key = `key-${uniq()}-secret`;
  const host = `ui-${uniq()}.connections.test`;
  const url = `https://${host}/keyed`;
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Tools", appos: { connections: { custom: true } } });
  await signInToCloud(page, `simon-${uniq()}`);
  await dropFile(page, "Tools.swbn", app.swbn);
  await expect(page.getByText("Added Tools")).toBeVisible();
  await clickApp(page, "Tools");
  expect(await fromFrame(page, "c-0", { op: "list" })).toMatchObject({ connections: [] });

  // Cancel: the page hears "denied" and nothing is added.
  const prompt = page.getByTestId("connection-prompt");
  const cancelled = fromFrame(page, "c-1", { op: "add", url, label: "CRM" });
  await expect(prompt).toContainText(`Connect Tools to ${host}?`);
  await expect(prompt).toContainText("Tools never sees it");
  await prompt.getByRole("button", { name: "Cancel" }).click();
  expect(await cancelled).toMatchObject({ error: "denied" });

  // The key goes into appOS's dialog; the page gets the id.
  const adding = fromFrame(page, "c-2", { op: "add", url, label: "CRM" });
  await prompt.getByLabel(`Key for ${host}`).fill(key);
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/connection-prompt.png` });
  await prompt.getByRole("button", { name: "Connect with key" }).click();
  const added = await adding;
  const id = added.connection.id as string;
  expect(id).toMatch(/^c_/);
  const listed = await fromFrame(page, "c-3", { op: "list" });
  expect(listed.connections).toEqual([{ id, provider: "custom", label: "CRM", scopes: [], url }]);
  const answer = await fromFrame(page, "c-4", { op: "fetch", connection: id, request: { url, headers: { authorization: "Bearer from-the-frame" } } });
  expect(answer.answer.status).toBe(200);
  expect(JSON.stringify([added, listed, answer])).not.toContain(key);
  const calls = (await (await fetch(`${MOCK}/__control/connection-calls`)).json()) as { host: string; path: string; authorization: string | null }[];
  // The dialog's look at the server (does it sign people in?) carried nothing; the app's call carried the key.
  expect(calls.filter((c) => c.host === host && c.path === "/keyed").map((c) => c.authorization)).toEqual([`Bearer ${key}`]);
  expect(calls.filter((c) => c.host === host && c.path !== "/keyed").every((c) => c.authorization === null)).toBe(true);

  // Settings lists it with its server and its app; Remove ends it.
  await page.goto("/settings");
  const row = page.getByTestId("connection");
  await expect(row).toContainText("CRM");
  await expect(row).toContainText(`${host}, a key, for Tools`);
  if (process.env.APPOS_SHOTS) await page.getByRole("region", { name: "Connections" }).screenshot({ path: `${process.env.APPOS_SHOTS}/connections-settings.png` });
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/");
  await clickApp(page, "Tools");
  expect(await fromFrame(page, "c-5", { op: "fetch", connection: id, request: { url } })).toMatchObject({ error: "not-found" });
});

test("a server that signs people in: appOS's dialog opens its sign-in in a window, and the page gets the connection", { tag: "@e2e" }, async ({ page, context }) => {
  test.setTimeout(120_000);
  const url = "https://oauth.connections.test/mcp";
  // The server's sign-in page is the mock's: it signs in whoever asks and sends the window back to appOS.
  await context.route("https://auth.connections.test/**", async (route) => {
    const at = new URL(route.request().url());
    const res = await fetch(`${MOCK}/__mock/hosts/${at.host}${at.pathname}${at.search}`, { redirect: "manual" });
    await route.fulfill({ status: 302, headers: { location: res.headers.get("location")! } });
  });
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Tools", appos: { connections: { custom: true } } });
  await signInToCloud(page, `simon-${uniq()}`);
  await dropFile(page, "Tools.swbn", app.swbn);
  await expect(page.getByText("Added Tools")).toBeVisible();
  await clickApp(page, "Tools");

  const adding = fromFrame(page, "o-1", { op: "add", url });
  const prompt = page.getByTestId("connection-prompt");
  await expect(prompt).toContainText("Connect Tools to oauth.connections.test?");
  await prompt.getByRole("button", { name: "Sign in at oauth.connections.test" }).click();
  const added = await adding;
  expect(added.connection.id).toMatch(/^c_/);
  await expect(prompt).toBeHidden();
  const answer = await fromFrame(page, "o-2", { op: "fetch", connection: added.connection.id, request: { url, method: "POST", body: "{}" } });
  expect(answer.answer.status).toBe(200);
  expect(JSON.stringify([added, answer])).not.toMatch(/mcp_[ar]t_/);
});
