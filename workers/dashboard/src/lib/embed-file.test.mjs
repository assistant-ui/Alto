// node --test workers/dashboard/src/lib/embed-file.test.mjs
// appos.embedFile(slot, address): the shell reads the address, asks the cloud for the file as the person here, and opens
// it in the app the cloud names, only when that app lets its files be shown in other apps, and always read-only; a file
// they can't open is a refusal for the slot, never the file or its app.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let m;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  m = await vite.ssrLoadModule(new URL("./embed-file.ts", import.meta.url).pathname);
});
after(() => vite?.close());

const ORIGIN = "https://appos.example";
const CAL = "did:web:appos.example:apps:calendar";
const cloudError = (code) => Object.assign(new Error(code), { code });

/** A cloud that has one file, /simon/team.cal, the person's with `role`; and the apps this device can get. */
function shell({ signedIn = true, role = "viewer", apps = { [CAL]: { name: "Calendar", embeddableFiles: true } } } = {}) {
  const asked = [];
  return {
    asked,
    origin: ORIGIN,
    async resolve(path) {
      asked.push(path);
      if (!signedIn) throw cloudError("signed-out");
      if (path === "/simon/team.cal" || path === "/simon/team.cal.cal") return { app: CAL, id: "cloud:Calendar:abc", role, hash: "h1" };
      throw cloudError("not-found");
    },
    async app(did) {
      return apps[did] ?? null;
    },
  };
}

test("an address on this shell resolves to the file's own app, its LiveWorker and the person's role", async () => {
  const s = shell();
  const cal = { name: "Calendar", embeddableFiles: true };
  assert.deepEqual(await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, s), { app: cal, actor: "cloud:Calendar:abc", role: "viewer" });
  // A path names it too; the app's page after /- is not the file.
  assert.deepEqual(await m.fileToEmbed("/simon/team.cal/-/week", s), { app: cal, actor: "cloud:Calendar:abc", role: "viewer" });
  assert.deepEqual(s.asked, ["/simon/team.cal", "/simon/team.cal"]);
});

test("a shown file is read-only: its owner and an editor run it as a viewer", async () => {
  for (const role of ["owner", "editor", "viewer"]) {
    const got = await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, shell({ role }));
    assert.equal(got.role, "viewer", role);
  }
});

test("a file whose app doesn't let its files be shown in other apps is refused, its file found or not", async () => {
  for (const app of [{ name: "Calendar" }, { name: "Calendar", embeddableFiles: false }, { name: "Calendar", embeddableFiles: "yes" }]) {
    assert.deepEqual(await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, shell({ role: "owner", apps: { [CAL]: app } })), { refused: m.NOT_EMBEDDABLE });
  }
  assert.equal(m.NOT_EMBEDDABLE, "This app doesn't allow its files to be shown in other apps.");
});

test("a file the person can't open is refused with the words the slot shows, and nothing of it", async () => {
  // Not shared with them, or nothing there: one answer, as at the address itself.
  assert.deepEqual(await m.fileToEmbed(`${ORIGIN}/ed/private.cal`, shell()), { refused: m.NOT_HERE });
  assert.deepEqual(await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, shell({ signedIn: false })), { refused: m.SIGN_IN });
  // Its app can't be got here.
  assert.match((await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, shell({ apps: {} }))).refused, /couldn't be found/);
  const down = { ...shell(), resolve: async () => Promise.reject(cloudError("unavailable")) };
  assert.deepEqual(await m.fileToEmbed(`${ORIGIN}/simon/team.cal`, down), { refused: m.NOT_NOW });
});

test("only an address of this shell's is asked about: another site, a handle alone or a bad one is no file", async () => {
  const s = shell();
  for (const a of ["https://evil.example/simon/team.cal", "//evil.example/simon/team.cal", `${ORIGIN}/simon`, "/", "/%E0%A4%A/x", "javascript:alert(1)", "/no handle!/x"]) {
    assert.deepEqual(await m.fileToEmbed(a, s), { refused: m.NOT_A_FILE }, a);
  }
  assert.deepEqual(s.asked, []);
});
