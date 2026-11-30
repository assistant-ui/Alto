// By hand: an app's MCP tools on the local cloud stack, called as an agent signed in to one new file of it (the
// file's address + /mcp, appOS's OAuth with the person's consent given through the consent page's API).
//   pnpm cloud:mcp harvest post '{"text":"An idea"}' list      (scripts/cloud-mcp.mjs)
// Skipped unless APPOS_TRY_MCP is set: { app, calls: [{ tool, args? }] }, app a folder in apps/ with a backend.
// It builds the app as its publish does, signs it with a new did:key, makes the file as a new person, and prints
// the address, the bearer token and each call's answer.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { connect, uniq } from "./agent";

const repoRoot = resolve(import.meta.dirname, "../..");
const ask = process.env.APPOS_TRY_MCP ? (JSON.parse(process.env.APPOS_TRY_MCP) as { app: string; calls: { tool: string; args?: Record<string, unknown> }[] }) : undefined;

test.skip(!ask, "By hand: pnpm cloud:mcp <app> <tool> [<json>]");

test("calls an app's MCP tools by hand", async () => {
  test.setTimeout(180_000);
  const { app: name, calls } = ask!;
  const folder = join(repoRoot, "apps", name);
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !existsSync(join(folder, "vite.config.ts"))) throw new Error(`No app apps/${name} with a vite.config.ts.`);
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")) as { name: string; appos: Record<string, unknown> & { actors?: Record<string, unknown> } };
  const classes = Object.keys(manifest.appos.actors ?? {});
  if (!classes.length) throw new Error(`apps/${name} has no LiveWorker (appos.actors).`);

  // Its backend, built as its publish builds it, in a bundle of its own (signed by a new key, so its own DID).
  const dir = mkdtempSync(join(tmpdir(), "try-mcp-"));
  let backend: string;
  try {
    const env = { ...process.env, INIT_CWD: repoRoot, [`APPOS_${name.toUpperCase()}_VERSION`]: "0.0.0", [`APPOS_${name.toUpperCase()}_BUILD`]: "1", [`APPOS_${name.toUpperCase()}_OUT`]: dir };
    execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", `apps/${name}/vite.config.ts`, "--logLevel", "warn"], { cwd: repoRoot, env });
    backend = readFileSync(join(dir, "backend.js"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // What else its manifest asks of the platform (network, openWeb, …); not its DID, feeds or build.
  const { did: _did, update: _update, channels: _channels, build: _build, home: _home, actors: _actors, ...appos } = manifest.appos;
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: manifest.name, classes, backend, appos });

  // A file of it, owned by a new person, at its address.
  const sub = `try-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const fileName = `${manifest.name} ${uniq()}`;
  const made = await owner.json(`/actors/${classes[0]}?name=${encodeURIComponent(fileName)}`, { method: "POST" });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  // A file runs once from appOS before an agent can reach it: any call into it starts it, whatever it answers.
  await (await owner.fetch(`/actor/${made.body.id as string}/`)).body?.cancel();
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  const server = new URL(`${DASHBOARD}/${sub}/${encodeURIComponent(fileName)}/mcp`);

  const { access } = await connect(shell, server.href);
  console.log(`MCP server: ${server.href}\nAuthorization: Bearer ${access}\n(both live as long as this stack: pin it with APPOS_TEST_PORT_BASE to keep it)`);
  const client = new Client({ name: "cloud-mcp", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(server, { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    console.log(`Tools: ${tools.join(", ")}`);
    const unknown = calls.find((c) => !tools.includes(c.tool));
    if (unknown) throw new Error(`${manifest.name} has no tool ${unknown.tool} (it has ${tools.join(", ")}); nothing was called.`);
    for (const { tool, args = {} } of calls) {
      const result = (await client.callTool({ name: tool, arguments: args })) as { content: unknown; isError?: boolean; structuredContent?: unknown };
      console.log(`\n${tool} ${JSON.stringify(args)}${result.isError ? " (error)" : ""}:\n${JSON.stringify(result.structuredContent ?? result.content, null, 2)}`);
    }
  } finally {
    await client.close();
  }
});
