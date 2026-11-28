/**
 * Projects linked across boards through the CLI (AUI-157): two boards on this machine in one workspace, a project on
 * each linked by name, listed, and unlinked. The links are the workspace's: neither board changes.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { BoardClient } from "./client.js";
import { startDevServer, type DevServer } from "./dev/server.js";

let life: DevServer;
let team: DevServer;
const dir = mkdtempSync(join(tmpdir(), "board-project-links-"));

async function board(...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dir;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const addProject = async (url: string, name: string, parent?: string) => {
  const r = await new BoardClient({ url, name: "x", dev: "ada" }).command<{ id: string }>("project.add", { name, ...(parent && { parent }) });
  return (r as { value: { id: string } }).value.id;
};

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  life = await startDevServer();
  team = await startDevServer();
  assert.equal((await board("attach", life.url, "--dev-user", "ada", "--name", "Life", "--prefix", "LIFE")).code, 0);
  assert.equal((await board("attach", team.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("workspace", "attach", `${life.url}/inbox`, "--dev-user", "ada")).code, 0);
  assert.equal((await board("workspace", "link", "LIFE")).code, 0);
  assert.equal((await board("workspace", "link", "TEAM")).code, 0);
});
after(() => {
  life.close();
  team.close();
});

test("link a project on each board by name, list the link, unlink it", async () => {
  const lifeApp = await addProject(life.url, "appOS");
  const teamApp = await addProject(team.url, "appOS");
  const customers = await addProject(team.url, "Customers");
  await addProject(team.url, "Athena", customers);
  await addProject(life.url, "Athena");

  assert.match((await board("project", "links")).out, /No projects are linked/);
  const linked = await board("project", "link", "life:appOS", "TEAM:appOS");
  assert.equal(linked.code, 0, linked.err);
  assert.match(linked.out, /Linked LIFE:appOS and TEAM:appOS: one project/);
  assert.match((await board("project", "link", "TEAM:appOS", "LIFE:appOS")).out, /linked already/);
  // A path names a project inside another.
  assert.match((await board("project", "link", "LIFE:Athena", "TEAM:Customers/Athena")).out, /Linked LIFE:Athena and TEAM:Customers\/Athena/);
  const listed = await board("project", "links", "--json");
  assert.deepEqual(JSON.parse(listed.out).projectLinks[0], [{ board: "LIFE", project: lifeApp }, { board: "TEAM", project: teamApp }]);
  assert.match((await board("project", "links")).out, /Linked projects \(2\):\n {2}LIFE:appOS = TEAM:appOS\n {2}LIFE:Athena = TEAM:Customers\/Athena/);

  // Two of one board's projects, an unknown project, a bad reference: refused.
  assert.match((await board("project", "link", "TEAM:Customers", "TEAM:appOS")).err, /one project per board/);
  assert.match((await board("project", "link", "LIFE:Nope", "TEAM:appOS")).err, /No project "Nope"/);
  assert.match((await board("project", "link", "appOS", "TEAM:appOS")).err, /<BOARD>:<project>/);
  assert.match((await board("project", "link", "LIFE:appOS")).err, /two projects or more/);

  assert.match((await board("project", "unlink", "TEAM:appOS")).out, /TEAM:appOS: on its own again/);
  assert.match((await board("project", "unlink", "TEAM:appOS")).out, /wasn't linked/);
  assert.match((await board("project", "links")).out, /Linked projects \(1\):\n {2}LIFE:Athena = TEAM:Customers\/Athena$/);
  // Neither board's projects changed.
  const doc = await new BoardClient({ url: team.url, name: "x", dev: "ada" }).document();
  assert.deepEqual(doc.projects.map((p) => p.name).sort(), ["Athena", "Customers", "appOS"]);
});
