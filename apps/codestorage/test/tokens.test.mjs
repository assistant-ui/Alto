// node --test apps/codestorage/test/tokens.test.mjs
// A git access token works only in the repository that made it (backend/index.ts). A duplicate of the file gets every
// row of its tokens table (workers/cloud/fork-copy.ts), so the copy has to refuse them: there they're another file's,
// and revoking one in the original wouldn't reach the copy. CodeStorage runs on scripts/app-stub.mjs, its second file
// ("kept") standing in for the duplicate.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { startStub } from "../../../scripts/app-stub.mjs";

let stub;
before(async () => (stub = await startStub("codestorage")));
after(() => stub?.close());

const at = (file, path) => `${stub.url}/__appos/actor/${file}${path}`;
/** A clone's first request, from the open web, with `token` as git's password. */
const infoRefs = (file, token) =>
  fetch(at(file, "/info/refs?service=git-upload-pack"), {
    // Any x-appos-* header keeps the stub from signing the request in as the owner; with no x-appos-user, it's nobody.
    headers: { authorization: `Basic ${Buffer.from(`git:${token}`).toString("base64")}`, "x-appos-roles": "" },
  });
const tokensOn = async (file) => (await (await fetch(at(file, "/api/tokens"))).json()).map((t) => t.name);

/** What a duplicate does to the tokens table: every row, every column, as it is. */
function duplicateTokens(from, to) {
  for (const row of from.sql.exec(`SELECT * FROM tokens`).toArray()) {
    const cols = Object.keys(row);
    to.sql.exec(`INSERT INTO tokens (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, ...cols.map((c) => row[c]));
  }
}

test("a token made here works here, and not in a duplicate of the file, where it isn't listed either", async () => {
  const made = await fetch(at("stub", "/api/tokens"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "ci" }) });
  assert.equal(made.status, 201);
  const { token } = await made.json();
  assert.equal((await infoRefs("stub", token)).status, 200);

  // The duplicate's LiveWorker made its own tokens table on its first request; then the original's rows come in.
  assert.deepEqual(await tokensOn("kept"), []);
  duplicateTokens(stub.storage, stub.kept());
  assert.equal(stub.kept().sql.exec(`SELECT COUNT(*) AS n FROM tokens`).one().n, 1);

  const copied = await infoRefs("kept", token);
  assert.equal(copied.status, 401);
  assert.match(copied.headers.get("www-authenticate") ?? "", /^Basic /);
  assert.deepEqual(await tokensOn("kept"), []);
  assert.deepEqual(await tokensOn("stub"), ["ci"]);
});

test("a token from before tokens were tied to their file works nowhere, so a duplicate's copy of one can't either", async () => {
  const token = "csg_made-before-tokens-had-a-file";
  const hash = createHash("sha256").update(token).digest("hex");
  stub.storage.sql.exec(`INSERT INTO tokens (id, hash, user, name, created) VALUES ('old', ?, 'simon', 'old', ?)`, hash, Date.now());
  assert.equal((await infoRefs("stub", token)).status, 401);
  assert.ok(!(await tokensOn("stub")).includes("old"));
});
