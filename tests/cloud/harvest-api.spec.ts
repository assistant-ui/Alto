// Harvest (apps/harvest) on the local cloud stack: the real backend, and the `harvest` CLI as it installs (its one-file
// build, apps/harvest/cli) with the appOS CLI's sign-in: the app token appOS trades a device login for, at the file's
// CLI URL. It logs in to the file by its link, posts, lists and marks through the file's MCP server; the owner's page
// sees its marks. Nothing signed out gets in: there is no webhook URL, and the MCP server answers only a token.
import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { post, uniq } from "./agent";
import { Cli, Frame, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const CLI = join(repoRoot, "apps/harvest/cli/dist/harvest.mjs");
let dir: string;
let backend: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "harvest-api-"));
  // The real backend module, built as the app's publish builds it, and the CLI as `pnpm harvest:cli` builds it.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_VERSION: "0.0.0", APPOS_HARVEST_BUILD: "1", APPOS_HARVEST_OUT: built };
  const vite = join(repoRoot, "node_modules/vite/bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--bypass-lock", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  execFileSync(process.execPath, [vite, "build", "--bypass-lock", "-c", "apps/harvest/cli/vite.config.ts"], { cwd: repoRoot });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What Harvest's manifest declares of the platform: its MCP server, and no appos.openWeb (so no webhook URL). */
const { mcp, openWeb } = JSON.parse(readFileSync(join(repoRoot, "apps/harvest/manifest.json"), "utf8")).appos;
const appos = { mcp, openWeb };

/** A machine for the CLI: its own config folder, and, given a token, the app token its sign-in caches for `url`. */
function machine(url: string, token?: string): string {
  const home = mkdtempSync(join(dir, "machine-"));
  if (token) {
    mkdirSync(join(home, "appos"), { recursive: true });
    writeFileSync(join(home, "appos", "tokens.json"), JSON.stringify({ [url]: { token, expiresAt: Date.now() + 50 * 60_000 } }));
  }
  return home;
}

function harvest(home: string, args: string[], stdin = ""): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [CLI, ...args], { cwd: repoRoot, env: { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: home } });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => done({ code: code ?? -1, out, err }));
    p.stdin.end(stdin);
  });
}

test("the harvest CLI logs in to a file by its link, then posts, lists and marks through its MCP server; the page sees its marks", async () => {
  test.setTimeout(90_000);
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend, appos });
  const sub = `harvest-${uniq()}`;
  const owner = await Frame.open(await Shell.as(sub), app, "1.0.0");
  const name = `Harvest ${uniq()}`;
  const id = (await owner.json(`/actors/Harvest?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const file = `/actor/${id}`;
  expect((await owner.json(`${file}/items`)).status).toBe(200);
  const url = Cli.liveWorkerUrl(app.did, file);
  const home = machine(url, (await Cli.as(sub, app.did)).token);

  // Its link, as Share copies it: the CLI checks it's a Harvest and keeps its CLI URL.
  const login = await harvest(home, ["login", `${DASHBOARD}/a/${encodeURIComponent(app.did)}/${id}`]);
  expect(login.err).toBe("");
  expect(login.out).toContain(`harvest posts to ${url}.`);

  // Post: a note with a card, and a log longer than a page's preview.
  const idea = await harvest(home, ["The step list jumps when a run ends", "--card", "AUI-392"]);
  expect(idea.code, idea.err).toBe(0);
  const ideaId = idea.out.trim();
  const text = `A long log\n${"line of the log\n".repeat(400)}`;
  const log = (await harvest(home, ["-"], text)).out.trim();

  // List: both, whole, newest first; by card and time; one by id.
  const listed = await harvest(home, ["list", "--status", "new", "--json"]);
  expect(listed.err).toBe("");
  const items = JSON.parse(listed.out) as { id: string; status: string; card?: string; text: string; size: number }[];
  expect(items.map((i) => [i.id, i.status, i.card])).toEqual([
    [log, "new", undefined],
    [ideaId, "new", "AUI-392"],
  ]);
  expect(items[0]!.text).toBe(text);
  expect(JSON.parse((await harvest(home, ["list", "--card", "AUI-392", "--since", "1h", "--json"])).out).map((i: { id: string }) => i.id)).toEqual([ideaId]);
  expect(JSON.parse((await harvest(home, ["show", log, "--json"])).out)).toMatchObject({ id: log, text, size: text.length });

  // Mark: fixed with its PR and card, invalid with a reason.
  expect((await harvest(home, ["mark", ideaId, "fixed", "--note", "Fixed in the step list.", "--link", "https://github.com/assistant-ui/board/pull/7", "--link", "AUI-392"])).out).toBe(`${ideaId} fixed\n`);
  expect((await harvest(home, ["mark", log, "invalid", "--note", "A stale build's log."])).out).toBe(`${log} invalid\n`);
  expect((await harvest(home, ["list", "--status", "new"])).err).toBe("No items.\n");
  expect((await harvest(home, ["list", "--status", "fixed"])).out).toContain("-> fixed: Fixed in the step list. (https://github.com/assistant-ui/board/pull/7, AUI-392)");

  // The owner's page: the counts, and each mark under its item, by an agent.
  const page = (await owner.json(`${file}/items`)).body as { items: { id: string; state: string; changedBy?: string; mark?: unknown }[]; counts: Record<string, number> };
  expect(page.counts).toMatchObject({ new: 0, fixed: 1, invalid: 1 });
  expect(page.items.find((i) => i.id === ideaId)).toMatchObject({ state: "fixed", changedBy: "agent", mark: { state: "fixed", note: "Fixed in the step list.", links: ["https://github.com/assistant-ui/board/pull/7", "AUI-392"] } });
});

test("nobody signed out posts, reads or triages: no webhook URL, and the MCP server and the CLI refuse without a sign-in", async () => {
  test.setTimeout(60_000);
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend, appos });
  const sub = `harvest-${uniq()}`;
  const owner = await Frame.open(await Shell.as(sub), app, "1.0.0");
  const id = (await owner.json(`/actors/Harvest?name=${encodeURIComponent(`Harvest ${uniq()}`)}`, { method: "POST" })).body.id as string;
  const file = `/actor/${id}`;
  expect((await owner.json(`${file}/items`)).status).toBe(200);
  const url = Cli.liveWorkerUrl(app.did, file);

  // No webhook URL: the build doesn't declare appos.openWeb, so the file can't be opened to the web, and has no /url.
  expect((await owner.json(`${file}/_openweb`, post({ open: true }))).status).toBe(409);
  expect((await owner.json(`${file}/url`)).status).toBe(404);

  // The MCP server, signed out or with a token appOS didn't make: its 401 before the app.
  const call = (name: string, args: Record<string, unknown>) => post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  for (const headers of [{}, { authorization: "Bearer garbage" }] as Record<string, string>[])
    for (const [name, args] of [
      ["post", { text: "From nobody" }],
      ["list", {}],
      ["mark", { id: "h_any123", status: "kill", note: "Spam." }],
    ] as const) {
      const init = call(name, args);
      const res = await fetch(`${url}/mcp`, { ...init, headers: { ...init.headers, accept: "application/json, text/event-stream", ...headers } });
      expect(res.status, `${name} ${JSON.stringify(headers).slice(0, 30)}`).toBe(401);
    }

  // The CLI on a machine with no sign-in: it says what its owner runs, and never starts a device login itself.
  const home = machine(url);
  const signInFirst = `Not signed in to Harvest at ${DASHBOARD}. Ask your owner to run this at their own terminal: harvest login ${url}\n`;
  expect(await harvest(home, ["login", url])).toEqual({ code: 1, out: "", err: signInFirst });
  mkdirSync(join(home, "harvest"), { recursive: true });
  writeFileSync(join(home, "harvest", "config.json"), JSON.stringify({ file: url }));
  for (const argv of [["Posted while signed out"], ["list"], ["mark", "h_any123", "kill", "--note", "Spam."]]) expect(await harvest(home, argv), argv.join(" ")).toEqual({ code: 1, out: "", err: signInFirst });
  expect(((await owner.json(`${file}/items`)).body as { items: unknown[] }).items).toEqual([]);
});
