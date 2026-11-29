// Harvest (apps/harvest) on the local cloud stack: the real backend, its
// webhook URL as appOS gives it, and the `harvest` CLI through that URL. An
// agent posts, lists and marks; the owner's page sees the marks. The platform's
// own webhook rules apply: POSTs only, answers cut at 2,000 characters.
import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { post } from "./agent";
import { Frame, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const CLI = join(repoRoot, "apps/harvest/cli/harvest.mjs");
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let backend: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "harvest-api-"));
  // The real backend module, built as the app's publish builds it.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_VERSION: "0.0.0", APPOS_HARVEST_BUILD: "1", APPOS_HARVEST_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Harvest's appos.openWeb: its webhook URL needs the owner's yes, which only a build that declares it may ask for. */
const { openWeb } = JSON.parse(readFileSync(join(repoRoot, "apps/harvest/manifest.json"), "utf8")).appos;

/** The file's webhook URL, once it ran and its owner opened it to the web (as Allow in appOS's prompt does). */
async function hookUrl(owner: Frame, file: string): Promise<string> {
  expect((await owner.json(`${file}/items`)).status).toBe(200);
  expect((await owner.json(`${file}/_openweb`, post({ open: true }))).status).toBe(200);
  return (await owner.json(`${file}/url`)).body.url as string;
}

/** The harvest CLI with this address, away from this machine's saved one. */
function harvest(url: string, args: string[], stdin = ""): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: repoRoot, env: { PATH: process.env.PATH ?? "", HOME: dir, XDG_CONFIG_HOME: dir, HARVEST_URL: url } });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => done({ code: code ?? -1, out, err }));
    p.stdin.end(stdin);
  });
}

test("an agent posts, lists and marks through the file's webhook URL; the page sees its marks", async () => {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend, appos: { openWeb } });
  const owner = await Frame.open(await Shell.as(`harvest-${uniq()}`), app, "1.0.0");
  const file = await owner.liveWorker("Harvest");
  const url = await hookUrl(owner, file);
  expect(url).toContain("/api/cloud/hook/");

  // Post: a note with a card, and a log longer than one webhook answer.
  const idea = await harvest(url, ["The step list jumps when a run ends", "--card", "AUI-392"]);
  expect(idea.code, idea.err).toBe(0);
  const id = idea.out.trim();
  const text = `A long log\n${"line of the log\n".repeat(400)}`;
  const log = (await harvest(url, ["-"], text)).out.trim();

  // List: both, whole, newest first.
  const listed = await harvest(url, ["list", "--status", "new", "--json"]);
  expect(listed.err).toBe("");
  const items = JSON.parse(listed.out) as { id: string; status: string; card?: string; text: string; size: number }[];
  expect(items.map((i) => [i.id, i.status, i.card])).toEqual([
    [log, "new", undefined],
    [id, "new", "AUI-392"],
  ]);
  expect(items[0]!.text).toBe(text);
  expect(items[0]!.size).toBe(text.length);
  // By card (json_extract over the item's provenance, in the platform's SQLite) and by time.
  expect(JSON.parse((await harvest(url, ["list", "--card", "AUI-392", "--since", "1h", "--json"])).out).map((i: { id: string }) => i.id)).toEqual([id]);

  // Mark: fixed with its PR and card, invalid with a reason.
  expect((await harvest(url, ["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "https://github.com/assistant-ui/board/pull/7", "--link", "AUI-392"])).out).toBe(`${id} fixed\n`);
  expect((await harvest(url, ["mark", log, "invalid", "--note", "A stale build's log."])).out).toBe(`${log} invalid\n`);
  expect((await harvest(url, ["list", "--status", "new"])).err).toBe("No items.\n");
  expect((await harvest(url, ["list", "--status", "fixed"])).out).toContain("-> fixed: Fixed in the step list. (https://github.com/assistant-ui/board/pull/7, AUI-392)");

  // The owner's page: the counts, and each mark under its item.
  const page = (await owner.json(`${file}/items`)).body as { items: { id: string; state: string; mark?: unknown }[]; counts: Record<string, number> };
  expect(page.counts).toMatchObject({ new: 0, fixed: 1, invalid: 1 });
  expect(page.items.find((i) => i.id === id)).toMatchObject({ state: "fixed", mark: { state: "fixed", note: "Fixed in the step list.", links: ["https://github.com/assistant-ui/board/pull/7", "AUI-392"] } });

  // The URL still takes POSTs only.
  expect((await fetch(url)).status).toBe(405);
});

test("at its address, the CLI reads through URLs the file signs: a long item shown again and again, past the webhook's 120 a minute", async () => {
  test.setTimeout(90_000);
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend, appos: { openWeb } });
  const sub = `harvest-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const name = `Harvest ${uniq()}`;
  const id = (await owner.json(`/actors/Harvest?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const url = await hookUrl(owner, `/actor/${id}`);
  // The owner's handle, which the file's address starts with.
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);

  // A whole read: one webhook call answers a URL of the file's address, signed for that listing.
  const address = `${DASHBOARD}/${sub}/${encodeURIComponent(name)}`;
  const signed = (await (await fetch(url, post({ op: "list", whole: true, text: "" }))).json()) as { url: string };
  expect(signed.url.startsWith(`${address}/read/`)).toBe(true);
  expect(signed.url).toMatch(/\?appos-sig=\d+\.[A-Za-z0-9_-]{43}$/);
  expect(await (await fetch(signed.url)).json()).toEqual({ items: [] });
  // Nothing else at that address without its own signature: the address's answer for nothing.
  expect((await fetch(`${address}/items?appos-sig=${new URL(signed.url).searchParams.get("appos-sig")}`)).status).toBe(401);
  expect((await fetch(signed.url.split("?")[0]!)).status).toBe(401);

  // 40,000 characters: 21 webhook calls a show 2,000 at a time, so 12 shows would be 252 and wait out the minute.
  const text = `A long log\n${"line of the log\n".repeat(2500)}`;
  const log = (await harvest(url, ["-", "--card", "AUI-504"], text)).out.trim();
  for (let i = 0; i < 12; i++) {
    const shown = await harvest(url, ["show", log, "--json"]);
    expect(shown.err, `show ${i + 1}`).toBe("");
    expect(JSON.parse(shown.out)).toMatchObject({ id: log, text, size: text.length, card: "AUI-504" });
  }
  const listed = await harvest(url, ["list"]);
  expect(listed.err).toBe("");
  expect(listed.out).toMatch(new RegExp(`^${log}  new  AUI-504  \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\n  A long log\\n  line of the log\\n`));
  expect(listed.out.endsWith("  line of the log\n\n")).toBe(true);
  expect(JSON.parse((await harvest(url, ["list", "--json"])).out)).toEqual([expect.objectContaining({ id: log, text })]);
});
