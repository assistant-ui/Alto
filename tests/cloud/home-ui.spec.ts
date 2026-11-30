// Home end to end (01-spec/01-app-files.md): files from two hosts in
// one list, opening one opens its app bound to that LiveWorker, and an
// appos.home app opens its home file on the default host, made there on the
// first open and reused after. Signed out of appOS: the hosts are mocked
// (home.test, work.test), connected through Settings like host-ui.spec.ts.
//
// APPOS_SHOTS=<dir> also saves screenshots of Home (desktop and phone,
// light and dark) there.
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { appsSheet, dropFile, hostAccountRow, hostMetadata, openApps, openRecentFiles, signInToCloud, startHostSignIn } from "../e2e/helpers";
import { DASHBOARD, makeApp, newSigner, probePage } from "./apps";

const TOKEN = "h".repeat(43);

interface LiveWorker {
  id: string;
  name: string;
  role: "owner" | "editor";
  home?: true;
}

/** A host that connects at once and keeps the LiveWorkers it lists; POST /actors/<Class>?home makes its home file once. */
async function mockHost(page: Page, host: string, liveWorkers: LiveWorker[], forApp?: string, titles: Record<string, string> = {}, meta: Record<string, unknown> = {}) {
  const seen: string[] = [];
  const cors = (route: Route) => ({
    "access-control-allow-origin": route.request().headers()["origin"] ?? "*",
    "access-control-allow-headers": route.request().headers()["access-control-request-headers"] ?? "authorization, dpop",
    "access-control-allow-methods": "GET, POST, PUT, DELETE",
  });
  await page.route(`${host}/**`, async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    if (url.pathname === "/.well-known/oauth-authorization-server") return route.fulfill({ headers: cors(route), json: hostMetadata(host, meta) });
    if (url.pathname === "/appos-host/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      back.searchParams.set("code", "code-1");
      back.searchParams.set("iss", host);
      return route.fulfill({ status: 302, headers: { location: back.href } });
    }
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(route) });
    const path = url.pathname.replace("/appos-host/v1", "");
    seen.push(`${r.method()} ${path}${url.search}`);
    if (path === "/token") return route.fulfill({ headers: cors(route), json: { access_token: TOKEN, token_type: "DPoP" } });
    if (path === "/actors" && r.method() === "GET") {
      const mine = !forApp || r.headers()["x-appos-app"] === forApp;
      return route.fulfill({ headers: cors(route), json: { actors: mine ? liveWorkers : [] } });
    }
    const create = /^\/actors\/([A-Z]\w*)$/.exec(path);
    if (create && r.method() === "POST") {
      const had = url.searchParams.has("home") ? liveWorkers.find((a) => a.home) : undefined;
      if (had) return route.fulfill({ headers: cors(route), json: had });
      const made: LiveWorker = { id: `${create[1]}-new${liveWorkers.length}`, name: create[1], role: "owner", ...(url.searchParams.has("home") && { home: true as const }) };
      liveWorkers.push(made);
      return route.fulfill({ status: 201, headers: cors(route), json: made });
    }
    // A LiveWorker's title() (the picker's names): the ones given, else the class has none.
    const rpc = /^\/actor\/([^/]+)\/_rpc$/.exec(path);
    if (rpc && r.method() === "POST" && (r.postDataJSON() as { method?: string }).method === "title") {
      const id = decodeURIComponent(rpc[1]);
      const title = Object.entries(titles).find(([k]) => id.endsWith(k))?.[1];
      return title ? route.fulfill({ headers: cors(route), json: { result: title } }) : route.fulfill({ status: 400, headers: cors(route), json: { error: "rpc-error", message: "No method title." } });
    }
    return route.fulfill({ status: 404, headers: cors(route), json: { error: "not-found" } });
  });
  return seen;
}

async function addHost(page: Page, host: string, makeDefault = false) {
  await startHostSignIn(page, host);
  const row = hostAccountRow(page, new URL(host).host);
  await expect(row).toBeVisible();
  if (makeDefault) {
    await row.getByRole("button", { name: "Make default" }).click();
    await expect(row).toContainText("New files go here");
  }
}

const app = async (name: string, appos: Record<string, unknown> = {}) => ({ name, ...(await makeApp({ signer: await newSigner(), version: "1.0.0", name, appos })) });

async function install(page: Page, name: string, appos: Record<string, unknown> = {}, made?: Awaited<ReturnType<typeof makeApp>>) {
  const app = made ?? (await makeApp({ signer: await newSigner(), version: "1.0.0", name, appos }));
  await page.goto("/");
  await dropFile(page, `${name}.swbn`, app.swbn);
  await expect(page.getByText(`Added ${name}`)).toBeVisible();
  await openRecentFiles(page);
  return app;
}

/** The LiveWorker this device's live file for a tab binds (IndexedDB "appos", store "liveFiles"). */
const liveFileLiveWorker = (page: Page, liveFileId: string) =>
  page.evaluate(
    (id) =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction("liveFiles").objectStore("liveFiles").get(id);
          get.onsuccess = () => resolve((get.result as { actor?: string } | undefined)?.actor);
        };
      }),
    liveFileId,
  );

const files = (page: Page) => page.locator(".home .file-row");

test("Home lists files from two hosts in one list; opening one opens its app on that LiveWorker", { tag: "@e2e" }, async ({ page }) => {
  await mockHost(page, "https://home.test", [{ id: "Probe-h1", name: "Probe", role: "owner" }]);
  await mockHost(page, "https://work.test", [{ id: "Probe-w1", name: "Probe", role: "owner" }]);
  await addHost(page, "https://home.test");
  await addHost(page, "https://work.test");
  await install(page, "Notes");

  await expect(files(page)).toHaveCount(2);
  await expect(page.locator('.home .file-row[data-host="home.test"]')).toContainText("Notes");
  await expect(page.locator('.home .file-row[data-host="home.test"]')).toContainText("home.test");
  await expect(page.locator('.home .file-row[data-host="work.test"]')).toContainText("work.test");

  await page.locator('.home .file-row[data-host="work.test"] .file-row-open').click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  const liveFile = new URL(page.url()).pathname.split("/").pop()!;
  expect(await liveFileLiveWorker(page, liveFile)).toBe("work.test-Probe-w1");
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();

  // Back on Home, the opened one is first, with when it was opened.
  await page.getByRole("button", { name: "appOS", exact: true }).click();
  await expect(files(page).first()).toHaveAttribute("data-host", "work.test");
  await expect(files(page).first()).toContainText("now");
  // Opening it again opens the same file.
  await files(page).first().locator(".file-row-open").click();
  await expect(page).toHaveURL(new RegExp(`/apps/${liveFile}$`));
});

test("an appos.home app opens its home file on the default host: made on the first open, the same one after", { tag: "@e2e" }, async ({ page }) => {
  const home = await mockHost(page, "https://home.test", []);
  const work = await mockHost(page, "https://work.test", []);
  await addHost(page, "https://home.test");
  await addHost(page, "https://work.test", true);
  await install(page, "Board", { home: true, actors: { Board: { main: "backend.js" } } });
  // Installing makes no file.
  await expect(page.locator(".home-empty")).toHaveText("No files yet. Open an app.");

  const openFromApps = async () => {
    await page.goto("/");
    await (await openApps(page)).getByRole("button", { name: "Board", exact: true }).click();
    await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
    return new URL(page.url()).pathname.split("/").pop()!;
  };
  const first = await openFromApps();
  expect(await liveFileLiveWorker(page, first)).toBe("work.test-Board-new0");
  expect(work.filter((s) => s.startsWith("POST /actors/"))).toEqual(["POST /actors/Board?home"]);
  expect(home.filter((s) => s.startsWith("POST /actors"))).toEqual([]);

  expect(await openFromApps()).toBe(first);
  expect(work.filter((s) => s.startsWith("POST /actors/"))).toHaveLength(1);

  // It is a file in Recent files like any other, named after the app.
  await page.goto("/");
  await openRecentFiles(page);
  await expect(files(page)).toHaveCount(1);
  await expect(files(page).first()).toContainText("Board");
  await expect(files(page).first()).toHaveAttribute("data-host", "work.test");
});

test("screenshots of Home with files from two hosts", { tag: "@e2e" }, async ({ page }) => {
  const dir = process.env.APPOS_SHOTS;
  test.skip(!dir, "APPOS_SHOTS=<dir> saves them");
  mkdirSync(dir!, { recursive: true });
  const board = await app("Life Board", { home: true });
  const notes = await app("Notes");
  await mockHost(page, "https://home.simonfarshid.com", [{ id: "Board-main", name: "Board", role: "owner", home: true }], board.did);
  await mockHost(
    page,
    "https://work.test",
    [
      { id: "Probe-w1", name: "Probe", role: "owner" },
      { id: "Probe-w2", name: "Probe", role: "owner" },
    ],
    notes.did,
  );
  await addHost(page, "https://home.simonfarshid.com");
  await addHost(page, "https://work.test");
  await install(page, board.name, {}, board);
  await install(page, notes.name, {}, notes);
  await expect(files(page)).toHaveCount(3);
  for (const [name, size] of [
    ["desktop", { width: 1280, height: 800 }],
    ["phone", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(size);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await openRecentFiles(page);
      await expect(files(page)).toHaveCount(3);
      await page.screenshot({ path: join(dir!, `home-${name}-${scheme}.png`) });
      if (scheme === "light") {
        await openApps(page);
        await expect(appsSheet(page)).toBeVisible();
        await page.screenshot({ path: join(dir!, `apps-${name}-${scheme}.png`) });
      }
    }
  }
});

/** Asks the shell for its Open dialog from inside the app's own page (not its boot page), as appos.files.open() does (or New, appos.files.create()). */
async function askPicker(page: Page, multiple: boolean, kind?: string, type = "appos:files-open") {
  const frame = await probePage(page);
  return frame.evaluate(
    ({ multiple, kind, type }) =>
      new Promise<Record<string, unknown>>((resolve) => {
        addEventListener("message", (e) => {
          if ((e.data as { type?: string })?.type === `${type}:reply`) resolve(e.data as Record<string, unknown>);
        });
        parent.postMessage({ type, id: "pick-1", multiple, ...(kind ? { kind } : {}) }, "*");
      }),
    { multiple, kind, type },
  );
}

/** Where the shell's New or Open dialog is: the last of its breadcrumbs. */
const here = (dialog: Locator) => dialog.getByRole("navigation", { name: "Location" }).locator('[aria-current="location"]');

/** Goes to another host in the dialog: up to Hosts, then the host. */
async function toHost(dialog: Locator, host: string) {
  await dialog.getByRole("button", { name: "Hosts", exact: true }).click();
  await dialog.getByRole("button", { name: `Host ${host}` }).click();
  await expect(here(dialog)).toHaveText(host);
}

test("the shell's picker: one kind of the app's files, each named by the file itself, with the person's role", { tag: "@e2e" }, async ({ page }) => {
  const boards = { name: "Boards", ...(await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Boards", classes: ["Board", "Inbox"], appos: { multiple: true } })) };
  const seen = await mockHost(
    page,
    "https://home.test",
    [
      { id: "Board-b1", name: "Board", role: "owner" },
      { id: "Inbox-i1", name: "Inbox", role: "owner" },
      { id: "Board-b2", name: "Board", role: "editor" },
    ],
    boards.did,
    { "Board-b1": "Life Board" },
  );
  await addHost(page, "https://home.test", true);
  await install(page, boards.name, {}, boards);
  await (await openApps(page)).getByRole("button", { name: "Boards", exact: true }).click();
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);

  // kind Board: no Inbox; the file that names itself shows its name, the other the app's, with "Can edit".
  let reply = askPicker(page, true, "Board");
  const picker = page.getByRole("dialog", { name: "Open in Boards" });
  await expect(picker.getByRole("listitem")).toHaveCount(2);
  await expect(picker.getByRole("checkbox", { name: "Life Board on home.test" })).toBeVisible();
  await expect(picker.getByRole("listitem").filter({ hasText: "Can edit" })).toContainText("Boards");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "picker-kind-desktop-light.png") });
  // New makes a file of that kind.
  await picker.getByRole("button", { name: "New…" }).click();
  // The same dialog, now New: a name and where it goes.
  await page.getByRole("dialog", { name: "New Boards file" }).getByRole("button", { name: "Create" }).click();
  expect(((await reply) as { ids: string[] }).ids[0]).toMatch(/^home\.test-Board-new/);
  expect(seen.filter((s) => s.startsWith("POST /actors/"))).toEqual(["POST /actors/Board"]);

  // A kind the app doesn't have: refused, no sheet.
  reply = askPicker(page, false, "Nope");
  expect(await reply).toMatchObject({ error: "bad-request" });
  await expect(picker).toBeHidden();
});

test("the shell's picker: this app's files on every host; the app gets only the pick; several make a workspace on Home", { tag: "@e2e" }, async ({ page }) => {
  const notes = await app("Notes", { multiple: true });
  const other = await app("Other");
  await mockHost(page, "https://home.test", [{ id: "Probe-h1", name: "Probe", role: "owner" }], notes.did);
  const work = await mockHost(page, "https://work.test", [{ id: "Probe-w1", name: "Probe", role: "owner" }], notes.did);
  await addHost(page, "https://home.test");
  await addHost(page, "https://work.test", true);
  await install(page, notes.name, {}, notes);
  await install(page, other.name, {}, other);

  // Two files, none opened here yet: the app opens straight into one.
  await (await openApps(page)).getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);

  // One file: the dialog starts on the default host with this app's files there; another host shows its own.
  let reply = askPicker(page, false);
  const picker = page.getByRole("dialog", { name: "Open in Notes" });
  await expect(picker).toBeVisible();
  await expect(here(picker)).toHaveText("work.test");
  await expect(picker.getByRole("listitem")).toHaveCount(1);
  await toHost(picker, "home.test");
  await expect(picker.getByRole("button", { name: "Notes on home.test" })).toBeVisible();
  await toHost(picker, "work.test");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "picker-desktop-light.png") });
  await picker.getByRole("button", { name: "Notes on work.test" }).click();
  // The app gets the one file the user picked, and nothing else: no other ids, names or hosts.
  const picked = await reply;
  expect(picked).toEqual({ type: "appos:files-open:reply", id: "pick-1", ids: ["work.test-Probe-w1"] });

  // Cancelled: nothing.
  reply = askPicker(page, false);
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Cancel" }).click();
  expect(await reply).toMatchObject({ error: "cancelled" });

  // New on a host the user picks.
  reply = askPicker(page, false);
  await toHost(picker, "home.test");
  await picker.getByRole("button", { name: "New…" }).click();
  await page.getByRole("dialog", { name: "New Notes file" }).getByRole("button", { name: "Create" }).click();
  const made = (await reply) as { ids: string[] };
  expect(made.ids[0]).toMatch(/^home\.test-Probe-new/);
  expect(work.filter((s) => s.startsWith("POST /actors/"))).toEqual([]);

  // appos.files.create(): the New dialog alone; the app gets only the file it made.
  reply = askPicker(page, false, undefined, "appos:files-new");
  const newDialog = page.getByRole("dialog", { name: "New Notes file" });
  await expect(newDialog.getByRole("textbox", { name: "Name" })).toHaveValue("Notes");
  await toHost(newDialog, "home.test");
  await newDialog.getByRole("button", { name: "Create" }).click();
  const created = (await reply) as { actor: string };
  expect(Object.keys(created).sort()).toEqual(["actor", "id", "type"]);
  expect(created.actor).toMatch(/^home\.test-Probe-new/);

  // Several (appos.multiple): a workspace, on Home instead of its files.
  reply = askPicker(page, true);
  // Each file by its name on Home ("Notes 2" once opened here); picks on one host stay while another shows.
  await toHost(picker, "home.test");
  await picker.getByRole("checkbox", { name: "Notes on home.test", exact: true }).check();
  await toHost(picker, "work.test");
  await picker.getByRole("checkbox", { name: /^Notes \d+ on work\.test$/ }).check();
  await picker.getByRole("button", { name: /^Open/ }).click();
  const ws = (await reply) as { ids: string[]; workspace: string };
  expect(ws.ids).toEqual(["home.test-Probe-h1", "work.test-Probe-w1"]);
  expect(typeof ws.workspace).toBe("string");
  await page.goto("/");
  await openRecentFiles(page);
  const row = page.locator(".home .file-row", { hasText: "Notes workspace" });
  await expect(row).toContainText("2 files");
  await expect(page.locator('.home .file-row[data-file="home.test-Probe-h1"]')).toHaveCount(0);
  await expect(page.locator('.home .file-row[data-file="work.test-Probe-w1"]')).toHaveCount(0);
  // The new one on home.test is no workspace's: it stays.
  await expect(page.locator(`.home .file-row[data-file="${made.ids[0]}"]`)).toHaveCount(1);
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "home-workspace-desktop-light.png") });
  // Opening it binds the app to the set.
  await row.locator(".file-row-open").click();
  await expect(page).toHaveURL(new RegExp(`/apps/${ws.workspace}$`));
});

test("the shell's New and Open in the cloud: a folder, a name; Open browses the folders; the app gets only its file", { tag: "@e2e" }, async ({ page }) => {
  const notes = await app("Notes");
  const who = `dia-${Math.random().toString(36).slice(2, 10)}`;
  await signInToCloud(page, who);
  const drive = (body: unknown) =>
    page.evaluate((b) => fetch("/api/cloud/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json()), body);
  const work = ((await drive({ op: "mkdir", name: "Work" })) as { folder: { id: string } }).folder;
  await install(page, notes.name, {}, notes);
  await (await openApps(page)).getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);

  // New: into Work, named Plan.
  let reply = askPicker(page, false, undefined, "appos:files-new");
  const dialog = page.getByRole("dialog", { name: "New Notes file" });
  await expect(here(dialog)).toHaveText("appOS cloud");
  await dialog.getByRole("button", { name: "Folder Work" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Plan");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "new-dialog-desktop-light.png") });
  await dialog.getByRole("button", { name: "Create" }).click();
  const made = (await reply) as { actor: string };
  expect(Object.keys(made).sort()).toEqual(["actor", "id", "type"]);
  const listed = (await page.evaluate(() => fetch("/api/cloud/actors").then((r) => r.json()))) as { files: { id: string; title?: string; folder?: string }[] };
  expect(listed.files.find((f) => f.id === made.actor)).toMatchObject({ title: "Plan", folder: work.id });

  // Open starts where Plan went: Work. The top shows Work and not Plan; in Work, Plan. Picking it hands the app that one id.
  reply = askPicker(page, false);
  const open = page.getByRole("dialog", { name: "Open in Notes" });
  await expect(here(open)).toHaveText("Work");
  await open.getByRole("navigation", { name: "Location" }).getByRole("button", { name: "appOS cloud" }).click();
  await expect(open.getByRole("button", { name: "Folder Work" })).toBeVisible();
  await expect(open.getByRole("button", { name: "Plan on appOS cloud" })).toHaveCount(0);
  await open.getByRole("button", { name: "Folder Work" }).click();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "open-dialog-desktop-light.png") });
  await open.getByRole("button", { name: "Plan on appOS cloud" }).click();
  expect(await reply).toEqual({ type: "appos:files-open:reply", id: "pick-1", ids: [made.actor] });
});

test("the shell's New: a folder or a new one, by keyboard too; the next dialog starts there; a host without folders shows its files at the top", { tag: "@e2e" }, async ({ page }) => {
  const notes = await app("Notes", { extension: "note" });
  await mockHost(page, "https://mini.test", [{ id: "Probe-m1", name: "Probe", role: "owner" }], notes.did, { "Probe-m1": "Dotfiles" });
  await signInToCloud(page, `dia-${Math.random().toString(36).slice(2, 10)}`);
  await addHost(page, "https://mini.test");
  const work = (
    (await page.evaluate(() =>
      fetch("/api/cloud/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "mkdir", name: "Work" }) }).then((r) => r.json()),
    )) as { folder: { id: string } }
  ).folder;
  await install(page, notes.name, {}, notes);
  await (await openApps(page)).getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);

  // New starts at the default host's top, the name selected, the app's extension after it (for show).
  let reply = askPicker(page, false, undefined, "appos:files-new");
  const dialog = page.getByRole("dialog", { name: "New Notes file" });
  const name = dialog.getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Notes");
  expect(await name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 5]);
  await expect(dialog.locator(".picker-ext, .picker-name-ext")).toContainText(".note");
  await expect(here(dialog)).toHaveText("appOS cloud");

  // The keyboard: into Work and back out (the folder it came from focused), Enter goes in too.
  await dialog.getByRole("button", { name: "Folder Work" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(here(dialog)).toHaveText("Work");
  await page.keyboard.press("ArrowLeft");
  await expect(here(dialog)).toHaveText("appOS cloud");
  await expect(dialog.getByRole("button", { name: "Folder Work" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(here(dialog)).toHaveText("Work");

  // New folder, named in place: Esc drops it (the dialog stays); Enter makes it in Work and goes in.
  const folderName = dialog.getByRole("textbox", { name: "New folder name" });
  await dialog.getByRole("button", { name: "New folder" }).click();
  await expect(folderName).toHaveValue("untitled folder");
  await folderName.press("Escape");
  await expect(folderName).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "New folder" }).click();
  await folderName.fill("Drafts");
  await folderName.press("Enter");
  await expect(here(dialog)).toHaveText("Drafts");
  // Back in the name: Enter makes the file there, and the app gets only it.
  await expect(name).toBeFocused();
  await name.fill("Plan");
  await name.press("Enter");
  const made = (await reply) as { actor: string };
  expect(Object.keys(made).sort()).toEqual(["actor", "id", "type"]);
  const listed = (await page.evaluate(() => fetch("/api/cloud/actors").then((r) => r.json()))) as {
    files: { id: string; title?: string; folder?: string }[];
    folders: { id: string; name: string; parent: string }[];
  };
  // Only Drafts: the row Esc dropped made nothing.
  expect(listed.folders.map((f) => f.name).sort()).toEqual(["Drafts", "Work"]);
  const drafts = listed.folders.find((f) => f.name === "Drafts");
  expect(drafts?.parent).toBe(work.id);
  expect(listed.files.find((f) => f.id === made.actor)).toMatchObject({ title: "Plan", folder: drafts!.id });

  // The next New starts there, with the app's files there to see (not to pick).
  reply = askPicker(page, false, undefined, "appos:files-new");
  await expect(here(dialog)).toHaveText("Drafts");
  await expect(dialog.getByRole("listitem")).toHaveText(["Plan.note"]);
  // A host without folders: its files at the top, no New folder, and it names files after their app.
  await toHost(dialog, "mini.test");
  await expect(dialog.getByRole("listitem")).toHaveText(["Dotfiles.note"]);
  await expect(dialog.getByRole("button", { name: "New folder" })).toHaveCount(0);
  await expect(name).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(await reply).toMatchObject({ error: "cancelled" });

  // Open starts where the last file went too; the arrow keys go into the list and Enter picks.
  reply = askPicker(page, false);
  const open = page.getByRole("dialog", { name: "Open in Notes" });
  await expect(here(open)).toHaveText("Drafts");
  await expect(open.getByRole("button", { name: "Plan on appOS cloud" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(open.getByRole("button", { name: "Plan on appOS cloud" })).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await reply).toEqual({ type: "appos:files-open:reply", id: "pick-1", ids: [made.actor] });
});

test("the shell's New warns before an app that wants a server makes a file on a device: Create on server, or here anyway", { tag: "@e2e" }, async ({ page }) => {
  const repos = await app("Repos", { placement: "server", extension: "repo" });
  // mini.test doesn't say it's always on, so it's a device; box.test says so in its sign-in metadata, so it's a server
  // like the cloud.
  await mockHost(page, "https://mini.test", []);
  await mockHost(page, "https://box.test", [], undefined, {}, { appos_always_on: true });
  await signInToCloud(page, `pla-${Math.random().toString(36).slice(2, 10)}`);
  await addHost(page, "https://mini.test");
  await addHost(page, "https://box.test");
  await install(page, repos.name, {}, repos);
  await (await openApps(page)).getByRole("button", { name: "Repos", exact: true }).click();
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);

  // On the cloud: no warning, Create.
  let reply = askPicker(page, false, undefined, "appos:files-new");
  const dialog = page.getByRole("dialog", { name: "New Repos file" });
  const note = dialog.getByRole("note");
  await expect(here(dialog)).toHaveText("appOS cloud");
  await expect(dialog.getByRole("button", { name: "Create", exact: true })).toBeVisible();
  await expect(note).toHaveCount(0);
  await toHost(dialog, "box.test");
  await expect(dialog.getByRole("button", { name: "Create", exact: true })).toBeVisible();
  await expect(note).toHaveCount(0);
  // On a device: the warning; the default is Create on server, and Create here anyway is there too.
  await toHost(dialog, "mini.test");
  await expect(note).toHaveText(
    "Repos works best on a server. Agents can only reach it while mini.test is awake, and services like ChatGPT can't reach it at all.Create here anyway",
  );
  await expect(dialog.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Create on server" })).toBeVisible();
  const dir = process.env.APPOS_SHOTS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await dialog.screenshot({ path: join(dir, "new-placement-warning-desktop-light.png") });
  }
  await note.getByRole("button", { name: "Create here anyway" }).click();
  const here1 = (await reply) as { actor: string };
  expect(here1.actor).toMatch(/^mini\.test-Probe-new/);

  // The next New starts there (where the last one went); Create on server makes it on the cloud, at its top. The
  // cloud's listing comes late: until it says the cloud is signed in, Create on server waits rather than pick box.test.
  await page.route("**/api/cloud/actors", async (route) => {
    await new Promise((r) => setTimeout(r, 1_500));
    await route.continue();
  });
  reply = askPicker(page, false, undefined, "appos:files-new");
  await expect(here(dialog)).toHaveText("mini.test");
  await dialog.getByRole("button", { name: "Create on server" }).click();
  const made = (await reply) as { actor: string };
  expect(Object.keys(made).sort()).toEqual(["actor", "id", "type"]);
  expect(made.actor).toMatch(/^cloud-Probe-/);
  const listed = (await page.evaluate(() => fetch("/api/cloud/actors").then((r) => r.json()))) as { files: { id: string; folder?: string }[] };
  expect(listed.files.find((f) => f.id === made.actor)?.folder ?? "").toBe("");
});


/** Asks the shell from the app on screen, as appos-client does: the reply, an error's code and message too. */
async function askShell(page: Page, type: string, data: Record<string, unknown> = {}) {
  const frame = (await (await page.locator(".app-pane.active:not(.side) iframe.app-frame").elementHandle())!.contentFrame())!;
  return frame.evaluate(
    ({ type, data }) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const id = `ask-${Math.random()}`;
        addEventListener("message", (e) => {
          const d = e.data as { type?: string; id?: string };
          if (d?.type === `${type}:reply` && d.id === id) resolve(e.data as Record<string, unknown>);
        });
        parent.postMessage({ type, id, ...data }, "*");
      }),
    { type, data },
  );
}

interface Listed {
  name: string;
  folder: string;
  host: string;
  openedAt?: number;
  shared: boolean;
  address: string;
}

/** Opens an app from Apps and waits for its frame. */
async function openApp(page: Page, name: string) {
  await page.goto("/");
  await (await openApps(page)).getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".app-pane.active:not(.side) iframe.app-frame")).toBeVisible();
  await expect.poll(() => page.frames().some((f) => /\.localhost:\d+/.test(f.url()))).toBe(true);
}

/** The LiveWorkers this device has live files for (IndexedDB "appos", store "liveFiles"). */
const openedLiveWorkers = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction("liveFiles").objectStore("liveFiles").getAll();
          all.onsuccess = () => resolve((all.result as { actor?: string }[]).flatMap((g) => (g.actor ? [g.actor] : [])).sort());
        };
      }),
  );

test("appos.files.list(), recent() and open(address): only the app's own files the person can reach, what they are, never another app's", { tag: "@e2e" }, async ({ page }) => {
  const notes = await app("Notes", { extension: "md" });
  // No LiveWorkers: its files are on this device.
  const other = await app("Other", { actors: {} });
  await mockHost(page, "https://home.test", [{ id: "Probe-h1", name: "Probe", role: "owner" }, { id: "Probe-h2", name: "Probe", role: "editor" }], notes.did);
  await addHost(page, "https://home.test", true);
  await install(page, notes.name, {}, notes);
  await install(page, other.name, {}, other);

  // Other's own file: on this device, opened here.
  await openApp(page, "Other");
  const theirs = (await askShell(page, "appos:files-list")).files as Listed[];
  expect(theirs).toEqual([{ name: "Other", folder: "", host: "This device", openedAt: expect.any(Number), shared: false, address: expect.stringMatching(/^appos:file:/) }]);

  // Notes: its two files on home.test (no addresses there: stand-ins), never Other's; no ids, no data.
  await openApp(page, "Notes");
  const listed = await askShell(page, "appos:files-list");
  const mine = listed.files as Listed[];
  expect(mine.map((f) => [f.name, f.host, f.folder])).toEqual([
    ["Notes", "home.test", ""],
    ["Notes", "home.test", ""],
  ]);
  // The one shared with them (they're its editor), and their own.
  expect(mine.map((f) => f.shared).sort()).toEqual([false, true]);
  for (const f of mine) expect(Object.keys(f).every((k) => ["name", "folder", "host", "updatedAt", "openedAt", "shared", "address"].includes(k))).toBe(true);
  expect(JSON.stringify(listed)).not.toMatch(/Probe-h|Other|probe/);
  // One of them opened here, as the app opened on it.
  const recent = (await askShell(page, "appos:files-recent")).files as Listed[];
  expect(recent).toHaveLength(1);
  expect(mine.map((f) => f.address)).toContain(recent[0].address);

  // Another app's file, by the address that app was given; an address that names nothing; an id: all no-file, nothing opens.
  for (const address of [theirs[0].address, `${DASHBOARD}/ada/Secret.md`, "home.test-Probe-h2", "appos:file:AAAAAAAAAAAAAAAAAAAAAA"]) {
    expect(await askShell(page, "appos:files-open-address", { address })).toMatchObject({ error: "no-file" });
  }
  expect(await askShell(page, "appos:files-open-address", {})).toMatchObject({ error: "no-file" });
  expect(await openedLiveWorkers(page)).toHaveLength(1);

  // Its own other file: opens in its own tab.
  const unopened = mine.find((f) => f.address !== recent[0].address)!;
  expect(await askShell(page, "appos:files-open-address", { address: unopened.address })).not.toHaveProperty("error");
  await expect.poll(() => openedLiveWorkers(page)).toEqual(["home.test-Probe-h1", "home.test-Probe-h2"]);
  expect(((await askShell(page, "appos:files-recent", { limit: 5 })).files as Listed[]).map((f) => f.address)).toEqual(expect.arrayContaining([unopened.address, recent[0].address]));
});
