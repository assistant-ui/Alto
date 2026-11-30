// The baseline app (apps/baseline) in the shell, against the local cloud, built as its publish builds it: the page adds
// a note through the file's Statewire host, and an agent signed in with the owner's CLI sign-in adds one through the
// file's MCP server and lists both. The page shows the agent's note without a reload, and removes it.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { appFrame, clickApp, dropFile, signInToCloud } from "../e2e/helpers";
import { Cli, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let bundle: Buffer;
let did: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "baseline-ui-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: other suites build apps at the same time.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_BASELINE_DID: did, APPOS_BASELINE_VERSION: "0.0.1", APPOS_BASELINE_BUILD: "1", APPOS_BASELINE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/baseline/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "baseline.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };

test("a note from the page reaches an agent, and an agent's note shows on the page at once", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  const sub = `simon-${uniq()}`;
  await signInToCloud(page, sub);
  await dropFile(page, "baseline.swbn", bundle);
  await expect(page.getByText("Added Baseline")).toBeVisible();
  await clickApp(page, "Baseline");
  const app = appFrame(page);
  await expect(app.getByText("No notes yet.")).toBeVisible();
  await expect(app.getByText(/^Agents reach this file with the appOS CLI: appos attach/)).toBeVisible();

  // The page: a note through the host's add command.
  await app.getByRole("textbox", { name: "Note" }).fill("From the page");
  await app.getByRole("button", { name: "Add" }).click();
  const note = (text: string) => app.getByRole("article").filter({ hasText: text });
  await expect(note("From the page")).toBeVisible();
  await expect(app.getByRole("textbox", { name: "Note" })).toHaveValue("");

  // An agent, with the owner's CLI sign-in (its app token), at the file's MCP server.
  const files = (await (await (await Shell.as(sub)).fetch("/api/cloud/actors")).json()) as { files: { id: string; app: { did: string } }[] };
  const file = files.files.find((f) => f.app.did === did)!;
  const token = (await Cli.as(sub, did)).token;
  const agent = new Client({ name: "baseline-test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await agent.connect(new StreamableHTTPClientTransport(new URL(`${Cli.liveWorkerUrl(did, `/actor/${file.id}`)}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  try {
    const added = (await agent.callTool({ name: "add", arguments: { text: "From an agent" } })) as Result;
    expect(added.isError, added.content[0]?.text).toBeFalsy();
    const listed = (await agent.callTool({ name: "list", arguments: {} })) as Result;
    expect(listed.structuredContent.notes.map((n: { text: string }) => n.text)).toEqual(["From the page", "From an agent"]);
  } finally {
    await agent.close();
  }

  // Live: no reload.
  await expect(note("From an agent")).toBeVisible();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/baseline.png` });
  await note("From an agent").getByRole("button", { name: "Remove" }).click();
  await expect(note("From an agent")).toBeHidden();
  await expect(app.getByRole("article")).toHaveCount(1);
});
