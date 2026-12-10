import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { defaultCredentialsFile } from "aui-auth/cli";
import { saveHostIssuer } from "./auth.js";
import { appos } from "./appos.js";
import { DEFAULT_CLOUD, cloudHost, driveCommand, findFile, type Drive } from "./drive.js";

const home = mkdtempSync(join(tmpdir(), "appos-drive-"));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.XDG_CONFIG_HOME = home;
process.env.APPOS_CONFIG_DIR = join(home, "config");
const HOST = "https://cloud.example";
const ISSUER = "https://accounts.example";
const BOARD = "did:web:assistant-ui.com:apps:board";
const DEVICE = "device-token";

const signIn = () => {
  saveHostIssuer(HOST, ISSUER);
  const file = defaultCredentialsFile(ISSUER, HOST);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ user: { sub: "u1", name: "Ada" }, tokens: { accessToken: DEVICE, refreshToken: "r", idToken: null, accessTokenExpiresAt: Date.now() + 3_600_000 } }));
};

/** The cloud's /api/cloud/cli/drive (cloud/worker.ts #drive) over one person's Drive, checking the device login's token. */
function fakeCloud() {
  const drive: Drive = {
    folders: [{ id: "f1", name: "Work", parent: "" }],
    files: [
      { id: "cloud-Workspace-abc", app: BOARD, name: "Life Board", folder: "" },
      { id: "cloud-Board-q4", app: BOARD, name: "Q4 plan", folder: "f1", named: true },
      { id: "cloud-Board-old", app: BOARD, name: "Old", folder: "", trashed: 1 },
      { id: "cloud-Board-p1", app: BOARD, name: "Plan", folder: "" },
      { id: "cloud-Board-p2", app: BOARD, name: "Plan", folder: "f1" },
    ],
  };
  const posts: Record<string, unknown>[] = [];
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname !== "/api/cloud/cli/drive") return Response.json({ error: "not-found" }, { status: 404 });
    if (new Headers(init.headers).get("authorization") !== `Bearer ${DEVICE}`) return Response.json({ error: "signed-out", message: "Sign in." }, { status: 401 });
    if ((init.method ?? "GET") === "GET") return Response.json(drive);
    const body = JSON.parse(String(init.body)) as { op: string; app: string; id: string; name: string };
    posts.push(body);
    const file = drive.files.find((f) => f.app === body.app && f.id === body.id);
    if (body.op !== "rename" || !file) return Response.json({ error: "bad-request", message: "No." }, { status: 400 });
    if (drive.files.some((f) => f !== file && f.folder === file.folder && f.trashed === undefined && f.name.toLowerCase() === body.name.toLowerCase())) {
      return Response.json({ error: "name-taken", message: `There's already "${body.name}" here.` }, { status: 409 });
    }
    Object.assign(file, { name: body.name, named: true });
    return Response.json({ file });
  }) as typeof fetch;
  return { drive, posts, fetcher };
}

const io = () => {
  const lines: string[] = [];
  const errs: string[] = [];
  return { lines, errs, io: { out: (t: string) => void lines.push(t), err: (t: string) => void errs.push(t) } };
};

test("the cloud host: --host, else APPOS_CLOUD_URL, else appOS's cloud", () => {
  assert.equal(cloudHost(undefined, {}), DEFAULT_CLOUD);
  assert.equal(cloudHost(undefined, { APPOS_CLOUD_URL: "https://other.example/" }), "https://other.example");
  assert.equal(cloudHost("cloud.example", { APPOS_CLOUD_URL: "https://other.example" }), HOST);
});

test("a file by its id, its path or a name only one file has; never one in Trash", () => {
  const { drive } = fakeCloud();
  assert.equal(findFile(drive, "cloud-Workspace-abc").name, "Life Board");
  assert.equal(findFile(drive, "work/q4 PLAN").id, "cloud-Board-q4");
  assert.equal(findFile(drive, "/Work/Plan").id, "cloud-Board-p2");
  assert.equal(findFile(drive, "Plan").id, "cloud-Board-p1", "the path at the top wins over the name elsewhere");
  assert.equal(findFile(drive, "life board").id, "cloud-Workspace-abc");
  assert.throws(() => findFile(drive, "Old"), /None of your files/);
  assert.throws(() => findFile(drive, "Nope"), /appos drive ls/);
  drive.files[3]!.folder = "f1";
  assert.throws(() => findFile(drive, "Plan"), /2 of your files are called "Plan"/);
});

test("signed out: says to sign in, and asks the cloud for nothing", async () => {
  const cloud = fakeCloud();
  let asked = 0;
  const out = io();
  saveHostIssuer("https://nobody.example", ISSUER);
  const fetcher = (async (...a: Parameters<typeof fetch>) => (asked++, cloud.fetcher(...a))) as typeof fetch;
  await assert.rejects(driveCommand(["ls", "--host", "https://nobody.example"], out.io, { fetch: fetcher }), /Not signed in to https:\/\/nobody.example\. Run: appos login https:\/\/nobody.example/);
  assert.equal(asked, 0);
});

test("ls lists folders and files by path and id, Trash only with --all", async () => {
  signIn();
  const cloud = fakeCloud();
  const out = io();
  assert.equal(await driveCommand(["--host", HOST], out.io, { fetch: cloud.fetcher }), 0);
  assert.deepEqual(out.lines[0]!.split("\n"), ["Life Board  cloud-Workspace-abc", "Plan  cloud-Board-p1", "Work/", "Work/Plan  cloud-Board-p2", "Work/Q4 plan  cloud-Board-q4"]);
  const all = io();
  await driveCommand(["ls", "--all", `--host=${HOST}`], all.io, { fetch: cloud.fetcher });
  assert.match(all.lines[0]!, /Old {2}cloud-Board-old {2}\(in Trash\)/);
  const json = io();
  await driveCommand(["ls", "--json", "--host", HOST], json.io, { fetch: cloud.fetcher });
  const parsed = JSON.parse(json.lines[0]!) as { host: string; files: { id: string; path: string }[] };
  assert.equal(parsed.host, HOST);
  assert.deepEqual(parsed.files.find((f) => f.id === "cloud-Board-q4")?.path, "Work/Q4 plan");
  assert.ok(!json.lines.join("").includes(DEVICE), "never prints the token");
});

test("rename sends the file's app and id with the new name, on the device login", async () => {
  signIn();
  const cloud = fakeCloud();
  const out = io();
  assert.equal(await driveCommand(["rename", "cloud-Workspace-abc", "Workspace", "--host", HOST], out.io, { fetch: cloud.fetcher }), 0);
  assert.deepEqual(cloud.posts, [{ op: "rename", app: BOARD, id: "cloud-Workspace-abc", name: "Workspace" }]);
  assert.deepEqual(out.lines, ['Renamed "Life Board" to "Workspace" (cloud-Workspace-abc).']);
  assert.equal(cloud.drive.files[0]!.name, "Workspace");
  // By its path, the new name in several words.
  const again = io();
  await driveCommand(["rename", "Work/Q4 plan", "Q4", "plan", "final", "--host", HOST], again.io, { fetch: cloud.fetcher });
  assert.equal(cloud.drive.files[1]!.name, "Q4 plan final");
  assert.deepEqual(again.lines, ['Renamed "Q4 plan" to "Q4 plan final" (cloud-Board-q4).']);
});

test("rename onto a taken name is refused with the cloud's words, through appos itself", async () => {
  signIn();
  const cloud = fakeCloud();
  const realFetch = globalThis.fetch;
  globalThis.fetch = cloud.fetcher;
  try {
    const out = io();
    assert.equal(await appos(["drive", "rename", "cloud-Board-p1", "life board", "--host", HOST], out.io), 2);
    assert.deepEqual(out.errs, [`There's already "life board" here.`]);
    assert.equal(cloud.drive.files[3]!.name, "Plan");
    const usage = io();
    assert.equal(await appos(["drive", "rename", "cloud-Board-p1"], usage.io), 2);
    assert.match(usage.errs[0]!, /Usage: appos drive rename <file> <new name>/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
