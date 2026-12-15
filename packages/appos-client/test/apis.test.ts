// The build's appos.apis (src/apis.ts): what the app's code calls is listed, so appOS asks for it.
// Run: node --test packages/appos-client/test/apis.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiUses } from "../src/apis.ts";
import { APIS, type Api } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";

/** A call that uses each API, as an app writes it. */
const CALLS: Record<Api, string> = {
  ai: "const model = new appos.LanguageModel();",
  microphone: "await appos.voice.transcribe(stream);",
  notifications: "await env.appos.notify({ title: 'Card moved', key: 'card-7' });",
  files: "await appos.files.open();",
  install: "await appos.install(url);",
  "sign-in": "await liveWorker.oauth('github');",
};

function built(manifest: object, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "appos-apis-"));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);
  return { dir, read: () => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).appos.apis as string[], done: () => rmSync(dir, { recursive: true }) };
}

test("every API appOS asks about is found in the code that calls it", () => {
  for (const api of Object.keys(APIS) as Api[]) {
    const uses = new ApiUses("/app");
    uses.scan(CALLS[api], "/app/src/main.ts");
    assert.deepEqual(uses.missing([]), [api], api);
  }
});

test("a LiveWorker that calls notify() lists notifications, read from its built module", () => {
  const b = built({ appos: { apis: ["files"], actors: { Board: { main: "backend.js" } } } }, { "backend.js": 'class Board{async m(e){await e.appos.notify({title:"x"})}}' });
  try {
    const said = new ApiUses(b.dir).declare(join(b.dir, "manifest.json"), b.dir);
    assert.deepEqual(b.read(), ["files", "notifications"]);
    assert.match(said!, /"notifications".*env\.appos\.notify in its LiveWorker in backend\.js/);
  } finally {
    b.done();
  }
});

test("a LiveWorker that never notifies lists nothing for it", () => {
  const b = built({ appos: { apis: [], actors: { Board: { main: "backend.js" } } } }, { "backend.js": "class Board{notify(){}}" });
  try {
    assert.equal(new ApiUses(b.dir).declare(join(b.dir, "manifest.json"), b.dir), undefined);
    assert.deepEqual(b.read(), []);
  } finally {
    b.done();
  }
});
