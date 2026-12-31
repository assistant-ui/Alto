// The guides' pictures of Alto (gallery/docs/screens), wide and on a phone, taken from this checkout's own Alto with
// made-up people and files, and where each place of a tour is on them (gallery/tour-boxes.json, read by the tours).
//
//   node scripts/guide-shots.ts [guest] [walk]
//
// guest: home, new-file, route, rename, library, location and notes, signed out. walk: the project folder's four, signed
// in as Lee, whose account exists only here (guest signs Lee in once too, see seed). Both without a name. It starts `pnpm dev` and `pnpm sandbox` on their ports,
// with the cloud's data in a folder of its own, and stops them. Canvas, Pages and the other apps are the published ones.
// Look at each picture before you commit it: a step that finds nothing stops the script, a changed look doesn't. The
// others in that folder (chat, desk, skill, slides, review, tally, upload) are taken by hand.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalIssuer } from "aui-auth/testing";
import { chromium, type BrowserContext, type Locator, type Page } from "playwright";

const ROOT = join(import.meta.dirname, "../../..");
const GALLERY = join(import.meta.dirname, "../gallery");
const ALTO = "http://localhost:10031";
const ISSUER = "http://localhost:10039";
const wanted = process.argv.slice(2);

type Box = [x: number, y: number, width: number, height: number];
/** Each picture's size, [width, height, the phone's height], and the places on it. */
type Boxes = Record<string, { size: readonly number[]; places: Record<string, { desktop: Box; phone: Box }> }>;
const BOXES = join(GALLERY, "tour-boxes.json");
const boxes = JSON.parse(readFileSync(BOXES, "utf8")) as Boxes;

/** What stops what this started. */
const stops: (() => void)[] = [];
/** Each on its own: one that fails, as for a server that has ended already, leaves the others. */
function stopAll() {
  for (const stop of stops.splice(0)) {
    try {
      stop();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") console.error(e);
    }
  }
}
process.once("SIGINT", () => (stopAll(), process.exit(130)));

/** Accounts for one person, Lee: whoever asks to sign in is them. */
async function accounts() {
  const issuer = await createLocalIssuer({ issuer: ISSUER, accessTokenSeconds: 7200 });
  const body = async (q: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const part of q) parts.push(part as Buffer);
    return Buffer.concat(parts);
  };
  const server = createServer(async (q, r) => {
    const url = new URL(q.url!, ISSUER);
    if (url.pathname.endsWith("/oauth2/authorize")) {
      const lee = { sub: "user_lee", claims: { email: "lee@example.com", email_verified: true, name: "Lee", sid: "sid_lee" } };
      return r.writeHead(302, { location: issuer.authorize(url.href, lee) }).end();
    }
    if (url.pathname === "/api/auth/origin-client") return r.writeHead(200, { "content-type": "application/json" }).end('{"valid_until":"2099-01-01T00:00:00Z"}');
    const sent = await body(q);
    const answer = await issuer.fetch(url.href, { method: q.method, headers: q.headers as Record<string, string>, ...(sent.length ? { body: sent } : {}) });
    r.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((ready, no) => server.once("error", no).listen(10039, "localhost", ready));
  stops.push(() => server.close());
}

async function serve() {
  const state = mkdtempSync(join(tmpdir(), "guide-shots-"));
  stops.push(() => rmSync(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const env = { ...process.env, AUI_ISSUER: ISSUER, ALTO_DEV_STATE: join(state, "cloud"), WRANGLER_REGISTRY_PATH: join(state, "registry"), WRANGLER_SEND_METRICS: "false" };
  /** A server that ended, or said why it can't start: with its last words. */
  let failed: string | undefined;
  const said: Record<string, string> = {};
  for (const script of ["dev", "sandbox"]) {
    // A group of its own, so that what pnpm starts stops with it.
    const child: ChildProcess = spawn("pnpm", [script], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    for (const out of [child.stdout!, child.stderr!]) out.on("data", (text) => (said[script] = ((said[script] ?? "") + text).slice(-3000)));
    child.once("exit", (code) => (failed ??= `pnpm ${script} ended (${code})`));
    stops.unshift(() => process.kill(-child.pid!, "SIGTERM"));
  }
  const waits = ["http://localhost:10032/", `${ALTO}/api/auth/session`];
  for (const until = Date.now() + 120_000; waits.length; await new Promise((r) => setTimeout(r, 1000))) {
    if (await fetch(waits[0]!).then((r) => r.status < 500, () => false)) waits.shift();
    else if (failed || Date.now() > until) throw new Error(`${failed ?? `${waits[0]} doesn't answer`}. The servers' last words:\n${Object.entries(said).map(([script, words]) => `--- pnpm ${script}\n${words}`).join("\n")}`);
  }
}

const SIZE = { home: [1056, 558, 568], "new-file": [1056, 558, 568], route: [1056, 558, 568], rename: [1056, 558, 568], notes: [1056, 558, 568], library: [1028, 1020, 840], location: [1028, 1020, 568], walk: [1056, 520, 600], "walk-folder": [1056, 520, 600], "walk-files": [1056, 520, 600], "walk-invite": [1056, 520, 600] } as const;
type Picture = keyof typeof SIZE;

const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });

/** One browser at Alto, wide or a phone's, and what its pictures are taken with. */
async function at(phone: boolean) {
  const context: BrowserContext = await browser.newContext({ viewport: { width: phone ? 390 : 1056, height: phone ? 600 : 558 }, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", ...(phone && { isMobile: true, hasTouch: true }) });
  const page: Page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const button = (name: string | RegExp, exact = true) => page.getByRole("button", { name, exact });
  const item = (name: string | RegExp) => page.getByRole("menuitem", { name });
  const rest = (ms = 1200) => page.waitForTimeout(ms);
  /** The app in front, once it has `inside`. */
  const app = async (inside: string) => {
    for (let i = 0; i < 80; i++) {
      for (const frame of page.frames()) if (frame !== page.mainFrame() && (await frame.locator(inside).first().isVisible().catch(() => false))) return frame;
      await rest(250);
    }
    throw new Error(`No app shows ${inside} at ${page.url()}`);
  };
  /** The menu of something: a right press, or on a phone a touch held on it. */
  const menuOf = async (thing: Locator) => {
    await thing.scrollIntoViewIfNeeded();
    await rest(600);
    if (!phone) await thing.click({ button: "right" });
    else {
      const { x, y, width, height } = (await thing.boundingBox())!;
      const touch = await context.newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
      await rest(900);
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await rest();
  };
  /** A page of Alto's, from the sidebar or the phone's menu. */
  const go = async (name: string) => {
    if (phone) await button("Open menu").click();
    await page.getByRole(phone ? "dialog" : "complementary", phone ? { name: "Menu" } : {}).first().getByText(name, { exact: true }).first().click();
    await rest(2500);
  };
  const size = async (picture: Picture) => {
    const [width, height, tall] = SIZE[picture];
    await page.setViewportSize({ width: phone ? 390 : width, height: phone ? tall : height });
    await rest(1500);
  };
  /** Takes the picture, and notes where each of `places` is on it, 2 px around. */
  const take = async (picture: Picture, places: Record<string, Locator> = {}) => {
    const on = (boxes[picture] = { size: SIZE[picture], places: boxes[picture]?.places ?? {} });
    for (const [name, place] of Object.entries(places)) {
      const b = await place.first().boundingBox();
      if (!b) throw new Error(`${picture}: ${name} isn't on it`);
      const now: Box = [Math.round(b.x) - 2, Math.round(b.y) - 2, Math.round(b.width) + 4, Math.round(b.height) + 4];
      const of = (on.places[name] ??= { desktop: now, phone: now });
      of[phone ? "phone" : "desktop"] = now;
    }
    if (!phone) await page.mouse.move(1, 300);
    await page.screenshot({ path: join(GALLERY, "docs/screens", `${picture}${phone ? "-phone" : ""}.png`) });
    console.log(`${picture}${phone ? " (phone)" : ""}`);
  };
  await page.goto(ALTO);
  await page.getByRole("main").waitFor();
  await rest(3000);
  if (await button("Continue as guest").count()) await button("Continue as guest").click();
  return { context, page, phone, button, item, rest, app, menuOf, go, size, take };
}
type Alto = Awaited<ReturnType<typeof at>>;

/** Opens an app of Apps, which puts it on Home, and answers once it shows. */
async function add({ page, rest }: Alto, name: string) {
  await page.goto(`${ALTO}/apps`);
  await page.getByRole("main").getByText(name, { exact: true }).first().click();
  await rest(6000);
}

/** Two stops and an arrow from one to the other, on the board in front. */
async function draw({ page, phone, app, rest }: Alto) {
  const board = await app('button[aria-label="Sticky note"]');
  const tool = (name: string) => board.getByRole("button", { name, exact: true }).click();
  const [from, to] = phone ? [[100, 170], [284, 412]] : [[440, 210], [830, 330]];
  const top = async () => (await (await board.frameElement()).boundingBox())!.y;
  const before = await top();
  /** How far the line a guest's draft puts above the page has moved the board down. */
  let down = 0;
  for (const [text, [x, y]] of [["Station, 10:00", from], ["Lake, 11:00", to]] as const) {
    await tool("Sticky note");
    if (phone) await page.touchscreen.tap(x!, y! + down);
    else await page.mouse.click(x!, y! + down);
    await rest(700);
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
    await rest(2000);
    // The first note makes a guest's draft. Its long line closes to a short one, which leaves a phone's board room for both.
    const close = page.locator('[data-guest-draft="lasts"]').getByRole("button", { name: "Close" });
    if (await close.count()) await close.click();
    await rest(500);
    down = (await top()) - before;
  }
  await tool("Arrow");
  await page.mouse.move(from![0]!, from![1]! + 20 + down);
  await page.mouse.down();
  await page.mouse.move(to![0]!, to![1]! + down, { steps: 12 });
  await page.mouse.up();
  await rest(600);
  await page.keyboard.press("Escape");
  await tool("Select");
  if (phone) await page.touchscreen.tap(60, 420);
  else await page.mouse.click(700, 440);
  await rest(1500);
  return board;
}

/** Puts Canvas's build in this local cloud, by one board of Lee's: a guest's draft needs it there, and a guest can't send it. */
async function seed() {
  const alto = await lee(false);
  const { page, item, rest, menuOf, context } = alto;
  await add(alto, "Canvas");
  await alto.button("Close Canvas").first().click();
  await page.goto(ALTO);
  await rest(3000);
  await menuOf(page.getByRole("main").getByRole("button", { name: "Canvas", exact: true }).first());
  await item("New file").click();
  await rest(10_000);
  await context.close();
}

/** Signed out: Home, a first board, and Library with it. */
async function guest(phone: boolean) {
  const alto = await at(phone);
  const { page, button, item, rest, app, menuOf, go, size, take, context } = alto;
  await size("home");
  await add(alto, "Canvas");
  await add(alto, "Stickies");
  for (const name of ["Stickies", "Canvas"]) await button(`Close ${name}`).first().click();
  await page.goto(ALTO);
  await rest(3000);
  const main = page.getByRole("main");
  const row = (name: string) => (phone ? button("Open menu") : page.getByRole("link", { name, exact: true }));
  const icon = main.getByRole("button", { name: "Canvas", exact: true }).first();
  await take("home", { Explore: row("Explore"), Canvas: icon, Library: row("Library"), "Ask Alto": button("Ask Alto") });

  await menuOf(icon);
  await take("new-file", { "New file": item("New file") });
  await item("New file").click();
  await rest(6000);
  /** The board's menu, from the sidebar or the phone's menu. */
  const more = async (name: string) => {
    if (phone) {
      await button("Open menu").click();
      await rest();
      await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Files", exact: true }).click();
      await rest();
    } else await page.getByRole("complementary").getByRole("button", { name: `${name}.canvas` }).first().hover();
    await button(`More for ${name}`).first().click();
    await rest();
  };
  const closeMenu = async () => {
    if (phone && (await button("Close menu").count())) await button("Close menu").click();
  };
  // Named before the first change: the cloud refuses a guest's Rename of a draft, and a board still in its page keeps the name.
  await more("Canvas");
  await item("Rename").click();
  await rest();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Saturday route");
  await page.keyboard.press("Enter");
  await rest(2500);
  await closeMenu();
  const board = await draw(alto);
  const tool = (name: string) => board.getByRole("button", { name, exact: true });
  await take("route", { "Sticky note": tool("Sticky note"), Arrow: tool("Arrow"), Select: tool("Select"), Share: tool("Share") });

  await more("Saturday route");
  await take("rename", { Rename: item("Rename") });
  await page.keyboard.press("Escape");
  await rest();
  await closeMenu();

  await size("library");
  await go("Library");
  const library = await app("text=This device");
  await rest(9000);
  const card = (name: string) => library.getByRole("option").filter({ hasText: name }).first();
  await take("library", { "Your board": card("Saturday route"), Reopen: card("Saturday route"), "The app": card("Canvas"), "This device": card("This device"), "Alto cloud": card("Alto cloud") });

  await size("location");
  await menuOf(card("Saturday route"));
  await library.getByRole("menuitem", { name: "Get info" }).click();
  await rest(7000);
  await take("location", { "Check a file": library.getByText(/By you · Alto cloud/).first() });

  if (!phone) {
    await size("notes");
    await go("Stickies");
    // Library's small picture of the board goes first.
    await rest(6000);
    const stickies = await app('button[aria-label="New sticky"]');
    for (const text of ["Pack the blue mug", "Train tickets"]) {
      await stickies.getByRole("button", { name: "New sticky" }).last().click();
      await rest(800);
      await page.keyboard.type(text);
      await rest(1200);
    }
    const last = stickies.getByRole("listitem").last();
    await last.hover();
    await last.getByRole("button", { name: "Color" }).click();
    await stickies.getByRole("menuitem", { name: "Blue" }).or(stickies.getByRole("menuitemradio", { name: "Blue" })).or(stickies.getByRole("menuitemcheckbox", { name: "Blue" })).click();
    await rest();
    await last.getByRole("textbox").click();
    await rest();
    await take("notes");
  }
  await context.close();
}

/** Signed in as Lee: the project folder, with a board, a page and a PDF in it. */
async function lee(phone: boolean) {
  const alto = await at(phone);
  const { page, button, item, rest, size } = alto;
  await size("walk");
  await button("Sign in: Alto menu").last().click();
  await rest(600);
  await item(/^Sign in/).click();
  await page.getByText("Lee", { exact: true }).first().waitFor();
  await rest(3000);
  return alto;
}

/** Library at a place, by the cards on the way there, once `inside` shows. */
async function library({ app, go, rest, phone }: Alto, ...way: string[]) {
  await go("Library");
  const frame = await app('button:has-text("New")');
  await rest(5000);
  const card = (name: string) => frame.getByRole("option").filter({ hasText: name }).first();
  for (const name of way) {
    if (phone) await card(name).tap();
    else await card(name).dblclick();
    await rest(3000);
  }
  return { frame, card, make: async (what: string) => { await frame.getByRole("button", { name: "New", exact: true }).click(); await rest(700); await frame.getByRole("menuitem", { name: what, exact: true }).click(); await rest(); } };
}

/** The project folder and what is in it, made as the guide says; and the folder's menu as it is before anything is in it. */
async function project(alto: Alto) {
  const { page, rest, app, menuOf, take } = alto;
  for (const name of ["Canvas", "Pages"]) await add(alto, name);
  for (const name of ["Canvas", "Pages"]) await alto.button(`Close ${name}`).first().click();
  const cloud = await library(alto, "Alto cloud");
  await cloud.make("Folder");
  await cloud.frame.getByRole("textbox", { name: "Name" }).fill("Saturday walk");
  await cloud.frame.getByRole("radio", { name: "Travel" }).click();
  await cloud.frame.getByRole("button", { name: "Create" }).click();
  await rest(3000);
  await menuOf(cloud.card("Saturday walk"));
  await take("walk-folder", { Folder: cloud.frame.getByRole("menuitem", { name: "Add to Home" }) });
  await page.keyboard.press("Escape");
  await rest();
  await cloud.card("Saturday walk").dblclick();
  await rest(2500);

  const chosen = page.waitForEvent("filechooser");
  await cloud.make("Upload files");
  await (await chosen).setFiles({ name: "Timetable.pdf", mimeType: "application/pdf", buffer: readFileSync(join(GALLERY, "docs/timetable.pdf")) });
  await cloud.card("Timetable.pdf").waitFor({ timeout: 60_000 });
  await rest(4000);
  for (const [kind, name] of [["Canvas", "Saturday route"], ["Pages", "Packing list"]] as const) {
    await library(alto);
    await cloud.make("File");
    const dialog = page.getByRole("dialog").last();
    await dialog.getByRole("button", { name: /^App/ }).click();
    await rest(600);
    await page.locator('[role^="menuitem"]', { hasText: kind }).first().click();
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    await rest(5000);
    // It opens beside Library.
    await page.getByText("Open here").first().click();
    await rest(5000);
    if (kind === "Canvas") await draw(alto);
    else {
      const doc = await app('[contenteditable="true"]');
      await doc.locator('[contenteditable="true"]').last().click();
      await page.keyboard.type("/to-do");
      await rest();
      await page.keyboard.press("Enter");
      await page.keyboard.type("Pack the blue mug");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Bring sandwiches");
    }
    await rest(4000);
    await alto.button(/^Close (Saturday|Packing|Canvas|Pages)/, false).first().click();
    await rest();
  }
}

/** The folder in Library, and Share on its list. */
async function folder(alto: Alto) {
  const { page, rest, menuOf, take } = alto;
  const at = await library(alto);
  await rest(9000);
  await take("walk-files", { Files: at.card("Packing list") });
  await menuOf(at.card("Packing list"));
  await at.frame.getByRole("menuitem", { name: "Share…" }).click();
  await rest(3000);
  const share = page.getByRole("dialog").last();
  await share.getByRole("textbox").or(share.getByRole("combobox")).first().fill("@jules");
  await rest();
  await take("walk-invite", { Editor: share.getByRole("button", { name: /Editor/ }).or(share.getByRole("combobox", { name: /role/i })), "Link access": share.getByRole("button", { name: /Only people added/ }).or(share.getByText("Only people added")) });
  await page.keyboard.press("Escape");
  await rest();
}

try {
  for (const port of [10031, 10032]) if (await fetch(`http://localhost:${port}/`).then(() => true, () => false)) throw new Error(`Something runs on port ${port} already: stop it first`);
  await accounts();
  await serve();
  if (!wanted.length || wanted.includes("walk")) {
    const wide = await lee(false);
    await project(wide);
    await folder(wide);
    const small = await lee(true);
    const cloud = await library(small, "Alto cloud");
    await small.menuOf(cloud.card("Saturday walk"));
    await small.take("walk-folder", { Folder: cloud.frame.getByRole("menuitem", { name: "Add to Home" }) });
    await small.page.keyboard.press("Escape");
    await cloud.card("Saturday walk").tap();
    await folder(small);
    // On Home last: the folder's menu says so from then.
    const { frame, card } = await library(wide);
    await frame.getByRole("button", { name: "Alto cloud" }).last().click();
    await wide.rest(2500);
    await wide.menuOf(card("Saturday walk"));
    await frame.getByRole("menuitem", { name: "Add to Home" }).click();
    await wide.rest(6000);
    for (const alto of [wide, small]) {
      await alto.button("Close Library").first().click();
      await alto.page.goto(ALTO);
      await alto.rest(6000);
      await alto.take("walk", { "On Home": alto.page.getByRole("main").getByRole("button", { name: "Saturday walk", exact: true }) });
      await alto.context.close();
    }
  }
  if (!wanted.length || wanted.includes("guest")) {
    await seed();
    for (const phone of [false, true]) await guest(phone);
  }
} finally {
  writeFileSync(BOXES, JSON.stringify(boxes, null, 2).replace(/\[[^\]]+\]/g, (box) => box.replace(/\s+/g, " ")) + "\n");
  await browser.close();
  stopAll();
}
