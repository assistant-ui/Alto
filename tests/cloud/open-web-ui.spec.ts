// Open to the web, from the shell (src/lib/open-web.ts): an app asks with
// appos.requestOpenWeb(); appOS, not the app, asks the file's owner; Allow
// opens the file at its address and gives its LiveWorker a webhook URL, and
// App info shows it and closes both.
import { expect, test, type Page } from "@playwright/test";
import { clickApp, dropFile, signInToCloud } from "../e2e/helpers";
import { DASHBOARD, makeApp, newSigner, probePage } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
/** A delivery to a webhook URL, signed the way the probe's onWebhook checks. */
const deliver = (url: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-test-signature": "sesame" }, body: "{}" });

/** appos.requestOpenWeb() from inside the app's own page (not its boot page, which navigates away), as appos-client sends it. */
async function askOpenWeb(page: Page, id: string) {
  const frame = await probePage(page);
  return frame.evaluate(
    (id) =>
      new Promise<Record<string, unknown>>((resolve) => {
        addEventListener("message", (e) => {
          const d = e.data as { type?: string; id?: string };
          if (d?.type === "appos:open-web:reply" && d.id === id) resolve(e.data as Record<string, unknown>);
        });
        parent.postMessage({ type: "appos:open-web", id }, "*");
      }),
    id,
  );
}

test("appOS asks the owner to open a file to the web; Don't allow keeps it closed and gives no webhook URL; App info closes it", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  const me = `simon-${uniq()}`;
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Repos", appos: { openWeb: { maxBody: 1024 * 1024 } } });
  await signInToCloud(page, me);
  await dropFile(page, "Repos.swbn", app.swbn);
  await expect(page.getByText("Added Repos")).toBeVisible();
  await clickApp(page, "Repos");
  await probePage(page);

  // The file it opened is a LiveWorker in the cloud; it runs once.
  const mine = await Frame.open(await Shell.as(me), app, "1.0.0");
  let id = "";
  await expect.poll(async () => ((id = ((await mine.json("/actors")).body.actors as { id: string }[])[0]?.id ?? ""), id)).not.toBe("");
  expect((await mine.json(`/actor/${id}/claims`)).status).toBe(200);
  // Git's first request at the file's address plus .git (the probe answers git's routes).
  const url = (u: string) => `${u}/info/refs?service=git-upload-pack`;

  // Don't allow: closed, and the app hears no.
  let reply = askOpenWeb(page, "ask-1");
  const prompt = page.getByRole("dialog", { name: "Allow connections from the open web to Repos?" });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Repos decides who gets in");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/open-web-prompt.png` });
  await prompt.getByRole("button", { name: "Don't allow" }).click();
  expect(await reply).toMatchObject({ open: false });
  expect((await mine.json(`/actor/${id}/_info`)).body.openWeb).toBeNull();
  expect((await mine.rpc(`/actor/${id}`, "hookUrl")).body.message).toMatch(/^not-allowed: the file's owner hasn't allowed connections from the open web/);

  // Allow: open at its address, which the app gets.
  reply = askOpenWeb(page, "ask-2");
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  const answer = (await reply) as { open: boolean; url: string };
  expect(answer.open).toBe(true);
  expect(answer.url).toMatch(new RegExp(`^${DASHBOARD}/${me}/[^/]+\\.git$`));
  expect((await fetch(url(answer.url))).status).toBe(200);
  // Its LiveWorker gets a webhook URL now, and deliveries reach it.
  const hook = (await mine.rpc<string>(`/actor/${id}`, "hookUrl")).result!;
  expect((await deliver(hook)).status).toBe(200);
  // Asked again while open: no prompt, the same address.
  expect(await askOpenWeb(page, "ask-3")).toMatchObject({ open: true, url: answer.url });
  await expect(prompt).toBeHidden();

  // App info says so and closes it.
  await page.goto("/");
  await clickApp(page, "Repos", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  const info = page.getByRole("dialog", { name: "Repos" });
  await expect(info.getByRole("list", { name: "Repos files" })).toContainText("Open to the web");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/open-web-app-info.png` });
  await info.getByRole("button", { name: "Close Repos to the web" }).click();
  await expect(info.getByRole("list", { name: "Repos files" })).not.toContainText("Open to the web");
  expect((await fetch(url(answer.url))).status).toBe(401);
  expect((await deliver(hook)).status).toBe(404);
  expect((await mine.json(`/actor/${id}/_info`)).body.openWeb).toBeNull();
});
