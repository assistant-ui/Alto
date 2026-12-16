// node --test workers/dashboard/src/lib/open-web-close.test.ts
// The Files app's Close to the web (open-web-close.ts, files-app.ts closeOpenWebOf) makes its one cloud call for the
// file it names and no other: that file's own app DID and LiveWorker, only for a cloud file, only while it is open.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openWebTarget } from "./open-web-close.ts";

const file = (key: string, o: { host?: string; liveWorker?: string; openWeb?: true; did?: string } = {}) => ({
  key,
  host: o.host ?? "cloud",
  ...(o.liveWorker !== undefined ? { liveWorker: o.liveWorker } : { liveWorker: `lw-${key}` }),
  ...(o.openWeb && { openWeb: true as const }),
  app: { bundleId: o.did ?? `did:web:${key}.example` },
});

const files = [
  file("mine", { openWeb: true }),
  file("other", { openWeb: true, did: "did:web:other-app.example" }),
  file("shut"),
  file("device", { host: "device", openWeb: true }),
  file("mac", { host: "mac-mini", openWeb: true }),
];

test("closes only the file the key names, by its own app's DID and LiveWorker", () => {
  assert.deepEqual(openWebTarget(files as never, "mine"), { did: "did:web:mine.example", liveWorker: "lw-mine" });
  assert.deepEqual(openWebTarget(files as never, "other"), { did: "did:web:other-app.example", liveWorker: "lw-other" });
});

test("a key no file has, or a file not in the cloud, reaches nothing", () => {
  for (const key of ["", "nope", "lw-mine", "did:web:mine.example", "device", "mac"]) assert.equal(openWebTarget(files as never, key), null, key);
});

test("a cloud file that isn't open to the web needs no call", () => {
  assert.equal(openWebTarget(files as never, "shut"), "closed");
});
