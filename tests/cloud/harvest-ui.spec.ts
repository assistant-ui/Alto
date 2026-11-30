// Harvest's page in the shell, against the local cloud: an agent posts through the file's MCP server, signed in, the
// posts show on the open page at once, and the owner triages. No open-web prompt: Harvest has no webhook URL. Park, Kill and putting an item back in New ask why first, and the reason shows under the item.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { appFrame, clickApp, dropFile, signInToCloud } from "../e2e/helpers";
import { Cli, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let bundle: Buffer;
let did: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "harvest-ui-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: other suites build the app at the same time.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_DID: did, APPOS_HARVEST_VERSION: "0.0.4", APPOS_HARVEST_BUILD: "4", APPOS_HARVEST_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "harvest.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("Park and Kill ask for a reason first and show it under the item", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  const sub = `simon-${uniq()}`;
  await signInToCloud(page, sub);
  await dropFile(page, "harvest.swbn", bundle);
  await expect(page.getByText("Added Harvest")).toBeVisible();
  await clickApp(page, "Harvest");
  const app = appFrame(page);
  await expect(app.getByText("Nothing new.")).toBeVisible();

  // No prompt to open the file to the web, and the page says how agents post.
  await expect(app.getByText(/^Agents post with the harvest CLI, signed in: harvest login/)).toBeVisible();
  await expect(page.getByRole("dialog", { name: /^Allow connections from the open web to / })).toHaveCount(0);
  // An agent posts through the file's MCP server, with the owner's CLI sign-in (its app token).
  const files = (await (await (await Shell.as(sub)).fetch("/api/cloud/actors")).json()) as { files: { id: string; app: { did: string } }[] };
  const file = files.files.find((f) => f.app.did === did)!;
  const token = (await Cli.as(sub, did)).token;
  for (const text of ["Search is slow\nOn a board with 5k cards.", "Add dark mode"]) {
    const res = await fetch(`${Cli.liveWorkerUrl(did, `/actor/${file.id}`)}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "post" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "post", arguments: { text }, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.text()).toMatch(/"id":"h_[A-Za-z0-9_-]{12}"/);
  }
  const filter = (name: string) => app.getByRole("navigation", { name: "Show" }).getByRole("button", { name: new RegExp(`^${name}`) });
  const item = (title: string) => app.getByRole("article").filter({ hasText: title });
  // Live: the agent's posts show without a reload (the file's head over Statewire).
  await expect(item("Search is slow")).toBeVisible();
  await expect(item("Add dark mode")).toBeVisible();

  // Park: the reason field, its button off until it says something; Escape closes it and nothing changes.
  await item("Search is slow").getByRole("button", { name: "Park", exact: true }).click();
  const reason = item("Search is slow").getByRole("textbox", { name: "Why park it?" });
  await expect(reason).toBeFocused();
  const go = item("Search is slow").getByRole("form").getByRole("button", { name: "Park" });
  await expect(go).toBeDisabled();
  await reason.press("Escape");
  await expect(reason).toBeHidden();
  await item("Search is slow").getByRole("button", { name: "Park", exact: true }).click();
  await reason.fill("   ");
  await expect(go).toBeDisabled();
  await reason.fill("Not this month: the board ships first.");
  await expect(go).toBeEnabled();
  await reason.press("Enter");
  await expect(item("Search is slow")).toBeHidden();

  // Parked, with its reason under it.
  await filter("Parked").click();
  await expect(item("Search is slow").getByText("Park: Not this month: the board ships first.")).toBeVisible();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/harvest-parked.png` });

  // Kill asks too.
  await filter("New").click();
  await item("Add dark mode").getByRole("button", { name: "Kill", exact: true }).click();
  await expect(item("Add dark mode").getByRole("textbox", { name: "Why kill it?" })).toBeVisible();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/harvest-reason.png` });
  await item("Add dark mode").getByRole("textbox", { name: "Why kill it?" }).fill("We have it already.");
  await item("Add dark mode").getByRole("form").getByRole("button", { name: "Kill" }).click();
  await expect(app.getByText("Nothing new.")).toBeVisible();

  // No Keep: only Park and Kill, and no Kept list.
  await filter("Parked").click();
  await expect(item("Search is slow").getByRole("button")).toHaveText(["Search is slow", "Park", "Kill"].map((t) => new RegExp(t)));
  await expect(app.getByRole("navigation", { name: "Show" }).getByRole("button")).toHaveText([/^New/, /^Parked/, /^Killed/]);
  // Pressing Park again puts it back in New, and asks why.
  await item("Search is slow").getByRole("button", { name: "Park", exact: true }).click();
  await expect(item("Search is slow").getByRole("textbox", { name: "Why put it back in New?" })).toBeVisible();
});
