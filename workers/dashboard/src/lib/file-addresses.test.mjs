// node --test workers/dashboard/src/lib/file-addresses.test.mjs
// A cloud file's address round-trips through the URL: the shell writes the cloud's address as it is (encoding it again
// made a reload of a name with a space or a "·" open nothing), finds the tab from the URL however the browser encoded
// it, and the cloud's /path reads the same names back.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let m;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  const load = (p) => vite.ssrLoadModule(new URL(p, import.meta.url).pathname);
  m = { ...(await load("./address.ts")), ...(await load("./file-addresses.ts")), ...(await load("./app-url.ts")) };
});
after(() => vite?.close());

for (const name of ["Shiplog · assistant-ui-appOS", "plans q3", "naïve – 東京 🚀", "50% & more?#"])
  test(`the address of a file named ${JSON.stringify(name)} goes in the URL encoded once, and names its tab`, () => {
    const path = m.addressPath("simon", ["work", name]);
    m.setFileAddress("tab1", { path, shown: `${path}.shiplog` });
    const url = m.appUrl("tab1", "/");
    assert.equal(url, `${path}.shiplog`);
    // The cloud's /path decodes each segment once (workers/cloud/shell-entry.ts #resolvePath): the names as they are.
    assert.deepEqual(url.split("/").filter(Boolean).map(decodeURIComponent), ["simon", "work", `${name}.shiplog`]);
    assert.deepEqual(m.tabAt(url), { id: "tab1", page: undefined });
    assert.deepEqual(m.tabAt(`${url}/-/runs/3`), { id: "tab1", page: "/runs/3" });
    // A browser that shows some characters unencoded (a "·", a space) still names the tab.
    if (!name.includes("%")) assert.deepEqual(m.tabAt(decodeURI(url)), { id: "tab1", page: undefined });
    m.setFileAddress("tab1", undefined);
  });
