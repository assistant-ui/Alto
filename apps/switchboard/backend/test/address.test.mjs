// node --test apps/switchboard/backend/test/address.test.mjs
// A connection's address can carry its server's key (https://mcp.example.com/<token>/mcp, ?api_key=…), so only the
// file's owner, who adds and changes connections, gets it in the page's state; editors and viewers get its host. The
// file is shared with them, and the address alone would let them call the server as the owner, with none of the
// owner's switches or limits. Switchboard runs on scripts/app-stub.mjs with one connection seeded in its SQLite.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { startStub } from "../../../../scripts/app-stub.mjs";

const URL_1 = "https://mcp.example.com/PATH-TOKEN-1/mcp?api_key=QUERY-KEY-1";
const URL_2 = "https://other.example.com/PATH-TOKEN-2/mcp?api_key=QUERY-KEY-2";
const SECRETS = ["PATH-TOKEN-1", "QUERY-KEY-1", "PATH-TOKEN-2", "QUERY-KEY-2"];
const EDITOR = { "x-appos-user": "ed", "x-appos-roles": "editor" };
const VIEWER = { "x-appos-user": "vi", "x-appos-roles": "viewer" };

let stub;
before(async () => {
  stub = await startStub("switchboard");
  stub.storage.sql.exec(
    `INSERT INTO connections (slug, name, url, connection, status, tools, added_at) VALUES ('crm', 'CRM', ?, 'conn-1', 'ok', '[]', 1)`,
    URL_1,
  );
});
after(() => stub?.close());

/** The page's Statewire client on the file, as `headers` says who it is (none: the owner, as the stub's page). */
const page = (headers = {}) =>
  new StatewireClient({
    transport: StatewireHttp({
      url: `${stub.url}/__appos/actor/stub/sw`,
      fetch: (input, init = {}) => fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers } }),
    }),
  });

const leaked = (state) => SECRETS.filter((s) => JSON.stringify(state).includes(s));

test("an editor and a viewer get each connection's host, never its address; the owner gets the address", async () => {
  const [owner, editor, viewer] = [page(), page(EDITOR), page(VIEWER)];
  try {
    for (const [who, client] of [["editor", editor], ["viewer", viewer]]) {
      const s = await client.until((st) => st.connections.length === 1);
      assert.deepEqual(leaked(s), [], who);
      assert.equal(s.connections[0].url, undefined, who);
      assert.equal(s.connections[0].host, "mcp.example.com", who);
    }
    const [c] = (await owner.until((s) => s.connections.length === 1)).connections;
    assert.equal(c.url, URL_1);
    assert.equal(c.host, "mcp.example.com");
  } finally {
    for (const client of [owner, editor, viewer]) client.dispose();
  }
});

test("a new address the owner sets reaches the viewer as its host alone", async () => {
  const [owner, viewer] = [page(), page(VIEWER)];
  try {
    await viewer.until((s) => s.connections.length === 1);
    await owner.until();
    // A new address with no new appOS connection waits to be connected, so the file asks no server.
    await owner.commands.change({ slug: "crm", url: URL_2 });
    const s = await viewer.until((st) => st.connections[0]?.status === "error");
    assert.deepEqual(leaked(s), []);
    assert.equal(s.connections[0].url, undefined);
    assert.equal(s.connections[0].host, "other.example.com");
    assert.equal((await owner.until((st) => st.connections[0]?.url === URL_2)).connections[0].host, "other.example.com");
  } finally {
    owner.dispose();
    viewer.dispose();
  }
});
