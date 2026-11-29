// A file's address in the browser (docs/backend.md, "File paths"): /<owner's handle>/<folders>/<name>[.<ext>]
// opens the file in its app for a member; anyone else sees that nothing is there; a path that can't be an
// address goes Home, as unknown paths did before.
import { expect, test } from "@playwright/test";
import { activeTab, signInToCloud } from "../e2e/helpers";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);

test("opening a file's address opens it for a member, and for nobody else", { tag: "@e2e" }, async ({ page }) => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Pathy" });
  const tag = uniq();
  const [o, m] = [`pown-${tag}`, `pmem-${tag}`];
  const owner = await Shell.as(o);
  const f = await Frame.open(owner, app, "1.0.0");
  const id = (await f.json("/actors/Probe?name=Plan", { method: "POST" })).body.id as string;
  await owner.fetch("/api/cloud/actors");

  // Not shared yet: nothing there for them.
  await signInToCloud(page, m);
  await page.goto(`/${o}/Plan.pathy`);
  await expect(page.getByRole("alert")).toContainText("Nothing is at this address, or it isn't shared with you.");

  await f.json(`/actor/${id}/_members`, { method: "POST", body: JSON.stringify({ user: m, role: "editor" }) });
  await page.goto(`/${o}/Plan.pathy`);
  await expect(activeTab(page)).toContainText("Pathy");
  await expect(page).toHaveURL(/\/apps\//);

  // Not an address: Home, as before.
  await page.goto("/docs/old-page");
  await expect(page).toHaveURL(/\/$/);
});
