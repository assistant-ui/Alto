// apposd's own fetches (a shell's client document, a did:web document) and a box's: the address rule, before any
// connection is made.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boxOutbound, checkedGet } from "../src/egress.ts";

const never = async (): Promise<string[]> => {
  throw new Error("looked up a name it shouldn't have");
};

test("apposd's own fetch: https on 443 to a name whose every address is public", async () => {
  await assert.rejects(
    checkedGet(new URL("https://example.com/"), async () => ["93.184.215.14", "10.0.0.1"]),
    /resolves to a private address/,
  );
  await assert.rejects(
    checkedGet(new URL("https://example.com/"), async () => ["::ffff:127.0.0.1"]),
    /resolves to a private address/,
  );
  await assert.rejects(
    checkedGet(new URL("https://example.com/"), async () => ["100.100.1.1"]),
    /resolves to a private address/,
    "Tailscale's range",
  );
  await assert.rejects(
    checkedGet(new URL("https://example.com/"), async () => []),
    /couldn't look up/,
  );
  await assert.rejects(checkedGet(new URL("https://10.0.0.1/"), never), /names, not addresses/);
  await assert.rejects(checkedGet(new URL("https://[::1]/"), never), /names, not addresses/);
  await assert.rejects(checkedGet(new URL("http://example.com/"), never), /https on port 443 only/);
  await assert.rejects(checkedGet(new URL("https://example.com:8443/"), never), /https on port 443 only/);
});

test("a box's fetch: the app's listed hosts, never appOS's own", async () => {
  const out = boxOutbound(["example.com", "appos.assistant-ui.workers.dev"], async () => ["93.184.215.14"]);
  const refused = async (url: string, status: number, why: RegExp) => {
    const res = await out(new Request(url));
    assert.equal(res.status, status, url);
    assert.match(await res.text(), why);
  };
  await refused("https://example.org/", 403, /not in this app's appos\.network/);
  await refused("https://appos.assistant-ui.workers.dev/", 403, /appOS or private host/);
  await refused("http://example.com/", 403, /https on port 443 only/);
  const priv = boxOutbound(["example.com"], async () => ["192.168.1.10"]);
  const res = await priv(new Request("https://example.com/"));
  assert.equal(res.status, 403);
  assert.match(await res.text(), /private address/);
});
