// appos.onAccess end to end (01-spec/08-live-workers.md, "Share"): Bob has a file Alice shares open in the shell,
// and the app's page holds a stream to it, dialing again whenever it ends, as Statewire does. Each change Alice makes
// to Bob's role reaches the page as the new role: raised, lowered, removed (null) and granted again. The cloud ends
// Bob's stream on each change, the redial's answer says his role (x-appos-role), and the shell tells the page.
import { expect, test, type Page } from "@playwright/test";
import { dropFile, openRecentFiles, signInToCloud } from "../e2e/helpers";
import { makeApp, newSigner, probePage } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Adds the app on this page and lists the cloud file in Recent files. */
async function addFile(page: Page, app: { swbn: Uint8Array }, actor: string) {
  await page.goto("/");
  await dropFile(page, "Probe.swbn", app.swbn);
  await expect(page.getByText("Added Probe")).toBeVisible();
  await page.evaluate(
    ({ actor }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onsuccess = () => {
          const db = open.result;
          const apps = db.transaction("apps").objectStore("apps").getAll();
          apps.onsuccess = () => {
            const a = (apps.result as { id: string; name: string; bundleId: string }[]).find((x) => x.name === "Probe")!;
            const put = db.transaction("liveFiles", "readwrite").objectStore("liveFiles").put({ id: "g-shared", app: a.id, did: a.bundleId, from: "home", createdAt: Date.now(), kind: "cloud", actor, title: "Shared" });
            put.onsuccess = () => resolve();
            put.onerror = () => reject(put.error);
          };
        };
      }),
    { actor },
  );
}

test("the app's page hears each new role: raised, lowered, removed and granted again", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(90_000);
  const [alice, bob] = [`alice-${uniq()}`, `bob-${uniq()}`];
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0" });
  const owner = await Frame.open(await Shell.as(alice), app, "1.0.0");
  const liveWorker = (await owner.json("/actors/Probe", { method: "POST" })).body.id as string;
  const base = `/actor/${liveWorker}`;
  const setRole = async (role: "editor" | "viewer" | null) => {
    const res = role ? await owner.json(`${base}/_members`, post({ user: bob, role })) : await owner.json(`${base}/_members`, { ...post({ user: bob }), method: "DELETE" });
    expect(res.status).toBe(200);
  };
  await setRole("viewer");

  await signInToCloud(page, bob);
  await addFile(page, app, liveWorker);
  await openRecentFiles(page);
  await page.locator(`.home .file-row[data-file="${liveWorker}"] .file-row-open`).click();
  const frame = await probePage(page);

  // The page's stream: through the backend handle, as appos-client's backend.fetch sends it, dialed again at once
  // when it ends and after 300 ms when refused. `answers` counts the answers it got.
  await frame.evaluate(async (base) => {
    const w = window as unknown as { heard: (string | null)[]; answers: number };
    w.heard = [];
    w.answers = 0;
    addEventListener("message", (e) => {
      if ((e.data as { type?: string })?.type === "appos:access") w.heard.push((e.data as { role: string | null }).role);
    });
    const ch = new MessageChannel();
    await new Promise<void>((resolve) => {
      addEventListener("message", (e) => (e.data as { type?: string })?.type === "appos:backend:reply" && resolve());
      parent.postMessage({ type: "appos:backend", id: "b1" }, "*", [ch.port2]);
    });
    let next = 0;
    let status = 0;
    const dial = () => {
      const id = ++next;
      ch.port1.onmessage = (e) => {
        const m = e.data as { op: string; id: number; status?: number };
        if (m.id !== id) return;
        if (m.op === "head") {
          status = m.status!;
          w.answers++;
        }
        if (m.op === "end" || m.op === "error") setTimeout(dial, status === 200 ? 0 : 300);
      };
      ch.port1.postMessage({ op: "fetch", id, method: "GET", path: `${base}/events`, headers: [] });
    };
    dial();
  }, base);
  const heard = () => frame.evaluate(() => (window as unknown as { heard: (string | null)[] }).heard);
  const answers = () => frame.evaluate(() => (window as unknown as { answers: number }).answers);

  // The first role the frame sees is no change.
  await expect.poll(answers).toBeGreaterThan(0);
  expect(await heard()).toEqual([]);

  await setRole("editor");
  await expect.poll(heard).toEqual(["editor"]);
  await setRole("viewer");
  await expect.poll(heard).toEqual(["editor", "viewer"]);
  // Removed: null, and the shell says so over the frame.
  await setRole(null);
  await expect.poll(heard).toEqual(["editor", "viewer", null]);
  await expect(page.locator('.app-access[data-access="not-member"]')).toBeVisible();
  // Granted again: the next redial gets through, with the role.
  await setRole("editor");
  await expect.poll(heard).toEqual(["editor", "viewer", null, "editor"]);
  await expect(page.locator(".app-access")).toHaveCount(0);
});
