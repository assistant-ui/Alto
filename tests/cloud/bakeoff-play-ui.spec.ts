// Bakeoff's Play (apps/bakeoff), in the shell against the local cloud, built as its publish builds it, with this test as
// the runner (the owner's CLI sign-in, at the file's MCP server): a finished run's Play queues a convert run; the runner
// takes it, sends a signed app in parts and finishes; the convert run's Play hands the app to appOS, which asks first
// and then installs and opens it, in a sandbox of its own that reaches no other origin.
//
// The app is a small game made here, signed as the did:key of a key made for it, as the runner's sign step does.
// BAKEOFF_PLAY_APP=<file.swbn> plays another (a real convert run's app) and BAKEOFF_PLAY_SHOTS=<dir> takes screenshots
// of it, light and dark.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SIDE_FRAME, appFrame, clickApp, dropFile, newFromStart, signInToCloud } from "../e2e/helpers";
import { Cli, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const cli = (...args: string[]) => execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), ...args], { cwd: repoRoot, encoding: "utf8" });
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let bakeoff: Buffer;
let did: string;
let game: Buffer;

/** A game of one row of three cells: a move marks a cell X. */
const GAME = `<!doctype html><html><head><meta charset="utf-8"><title>Row</title><link rel="manifest" href="/manifest.json">
<style>button{width:4rem;height:4rem;font-size:2rem}</style></head><body>
<h1>Row</h1><p id="turn">Your move</p>
<div>${[0, 1, 2].map((i) => `<button aria-label="Cell ${i + 1}"></button>`).join("")}</div>
<script src="/game.js"></script></body></html>`;
const GAME_JS = `for (const b of document.querySelectorAll("button")) b.onclick = () => { b.textContent = "X"; document.getElementById("turn").textContent = "Moved"; };`;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "bakeoff-play-"));
  const key = join(dir, "key.pem");
  did = /did:key:\S+/.exec(cli("keygen", key))![0];
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_BAKEOFF_DID: did, APPOS_BAKEOFF_VERSION: "0.0.1", APPOS_BAKEOFF_BUILD: "1", APPOS_BAKEOFF_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/bakeoff/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", join(dir, "bakeoff.swbn"), "--no-build"], { cwd: repoRoot, env });
  bakeoff = readFileSync(join(dir, "bakeoff.swbn"));

  if (process.env.BAKEOFF_PLAY_APP) {
    game = readFileSync(process.env.BAKEOFF_PLAY_APP);
    return;
  }
  const app = join(dir, "game");
  mkdirSync(app);
  writeFileSync(join(app, "index.html"), GAME);
  writeFileSync(join(app, "game.js"), GAME_JS);
  writeFileSync(join(app, "manifest.json"), JSON.stringify({ name: "Row", start_url: "/", appos: { network: "none" } }));
  cli("keygen", join(dir, "game.pem"));
  cli("sign", app, "--key", join(dir, "game.pem"), "--out", join(dir, "game.swbn"), "--no-build");
  game = readFileSync(join(dir, "game.swbn"));
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };

test("Play makes a finished run an app through a convert run, and appOS asks, then installs and opens it", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(180_000);
  const sub = `simon-${uniq()}`;
  await signInToCloud(page, sub);
  await dropFile(page, "bakeoff.swbn", bakeoff);
  await expect(page.getByText("Added Bakeoff")).toBeVisible();
  await clickApp(page, "Bakeoff");
  await newFromStart(page, "Bakeoff");
  const app = appFrame(page);
  await app.getByRole("textbox", { name: "Prompt" }).fill("Build me a tic-tac-toe game where I can play against AI");
  await app.getByRole("button", { name: "Run" }).click();
  await expect(app.getByRole("heading", { name: "Run 1" })).toBeVisible();

  // The runner: the owner's CLI sign-in at the file's MCP server.
  const files = (await (await (await Shell.as(sub)).fetch("/api/cloud/actors")).json()) as { files: { id: string; app: { did: string } }[] };
  const file = files.files.find((f) => f.app.did === did)!;
  const runner = new Client({ name: "bakeoff-test-runner", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await runner.connect(new StreamableHTTPClientTransport(new URL(`${Cli.liveWorkerUrl(did, `/actor/${file.id}`)}/mcp`), { requestInit: { headers: { authorization: `Bearer ${(await Cli.as(sub, did)).token}` } } }));
  const ok = async (name: string, args: Record<string, unknown>) => {
    const r = (await runner.callTool({ name, arguments: args })) as Result;
    expect(r.isError, r.content[0]?.text).toBeFalsy();
    return r.structuredContent;
  };
  try {
    await ok("claim", { runner: "test", agents: ["claude-code"] });
    await ok("add_files", { id: 1, files: [{ path: "index.html", size: 5, lines: 1, text: "<h1>\n" }] });
    await ok("finish", { id: 1, status: "done", commits: [] });

    // Play on the finished run: its convert run, whose page follows it.
    await app.getByRole("button", { name: "Play" }).click();
    await expect(app.getByRole("heading", { name: "Run 2" })).toBeVisible();
    await expect(app.getByText("Make run 1's output an appOS app")).toBeVisible();
    const { run } = await ok("claim", { runner: "test", agents: ["claude-code"], kinds: ["build", "convert"] });
    expect(run).toMatchObject({ id: 2, from: 1 });
    const data = game.toString("base64");
    const part = 700 * 1024;
    const name = process.env.BAKEOFF_PLAY_APP ? "App" : "Row";
    for (let i = 0; i * part < data.length; i++) {
      const last = (i + 1) * part >= data.length;
      await ok("add_app", { id: 2, part: i, data: data.slice(i * part, (i + 1) * part), ...(last && { app: { name, did: /did:key:z[1-9A-HJ-NP-Za-km-z]+/.exec(game.toString("latin1"))?.[0] ?? "did:key:z6Mk" } }) });
    }
    await ok("finish", { id: 2, status: "done", commits: [] });
  } finally {
    await runner.close();
  }

  // The convert run's Play: appOS's prompt, then the app in a tab of its own.
  await expect(app.getByText(/^Makes run 1 an appOS app: /)).toBeVisible();
  await app.getByRole("button", { name: "Play" }).click();
  const prompt = page.getByTestId("install-prompt");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("from Bakeoff?");
  await expect(prompt).toContainText("can't reach the network");
  if (process.env.BAKEOFF_PLAY_SHOTS) await page.screenshot({ path: `${process.env.BAKEOFF_PLAY_SHOTS}/play-prompt.png` });
  await prompt.getByRole("button", { name: "Install and open" }).click();
  await expect(prompt).toBeHidden();
  // It opens beside Bakeoff, as an app opened from another app does.
  const played = page.locator(SIDE_FRAME).contentFrame();
  if (process.env.BAKEOFF_PLAY_APP) {
    // A real convert run's app: the proof script plays its move (BAKEOFF_PLAY_MOVE, a button's accessible name).
    await played.getByRole("button", { name: process.env.BAKEOFF_PLAY_MOVE ?? /cell/i }).first().click({ timeout: 60_000 });
  } else {
    await played.getByRole("button", { name: "Cell 2" }).click();
    await expect(played.getByText("Moved")).toBeVisible();
    await expect(played.getByRole("button", { name: "Cell 2" })).toHaveText("X");
  }
  // Its sandbox: its page reaches no other origin, and its origin is its own (its DID's).
  const frame = (await (await page.locator(SIDE_FRAME).elementHandle())!.contentFrame())!;
  expect(await frame.evaluate(() => fetch("https://example.com/").then(() => "reached", () => "blocked"))).toBe("blocked");
  expect(new URL(frame.url()).origin).not.toBe(new URL(page.url()).origin);
  // Play again hands over the very bundle installed: appOS only opens the app, and its prompt says so.
  await app.getByRole("button", { name: "Play" }).click();
  await expect(prompt).toContainText(/Open .+ from Bakeoff\?/);
  await expect(prompt).toContainText("nothing changes");
  await prompt.getByRole("button", { name: "Open", exact: true }).click();
  await expect(prompt).toBeHidden();
  await expect(app.getByText(/wasn't|not newer/)).toHaveCount(0);
  if (process.env.BAKEOFF_PLAY_SHOTS) {
    await page.waitForTimeout(1000);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${process.env.BAKEOFF_PLAY_SHOTS}/played-${scheme}.png` });
    }
  }
});
