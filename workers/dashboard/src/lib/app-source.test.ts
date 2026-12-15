// node --test workers/dashboard/src/lib/app-source.test.ts
// An app's source (app-source.ts): its DID. A did:web's document names its feed, which gives the app; a
// did:key follows the feed in its bundle; an upload with no feed is "Uploaded file"; and an install from before, which
// stored its URL or file name, reads as its DID.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asDidSource, didOfBundleUrl, didSource, fromDidFeeds, sourceDid } from "./app-source.ts";
import { bundleUrl } from "./bundle-url.ts";
import { didKeyFor } from "./swbn/identity.ts";

const DID = "did:web:appos.assistant-ui.workers.dev:apps:calendar";
const DID_KEY = didKeyFor(crypto.getRandomValues(new Uint8Array(32)));
const HASH = "e0".repeat(64);
const DID_FEED = "https://example.com/apps/calendar/updates.json";
const KEY_FEED = "https://example.net/mine/updates.json";
const of = (did: string) => ({ kind: "did", value: did });

const readFeed = async () => new TextEncoder().encode(JSON.stringify({
  versions: [
    { version: "1.0.0", build: 1, src: "app-1.swbn" },
    { version: "1.1.0", build: 2, src: "app-2.swbn", hash: HASH },
  ],
}));

const MIRROR_FEED = "https://mirror.example.org/calendar/updates.json";
const publisher = async (url: string) => {
  assert.equal(url, `/__appos/did?id=${encodeURIComponent(DID)}`);
  return Response.json({ id: DID, service: [DID_FEED, MIRROR_FEED].map((serviceEndpoint, n) => ({ id: `${DID}#updates${n}`, type: "AppOSUpdates", serviceEndpoint })) });
};

test("a did:web gives its app through its document's feed", async () => {
  const got = await fromDidFeeds(DID, async (entry, feed) => ({ entry, feed }), { fetcher: publisher, readFeed });
  assert.equal(got?.feed, DID_FEED);
  assert.equal(got?.entry.build, 2);
  assert.equal(got?.entry.src, "https://example.com/apps/calendar/app-2.swbn");
  assert.equal(got?.entry.hash, HASH);
  // A did:key has no document: its feed is the one in its bundle (updates.ts withStable).
  assert.equal(await fromDidFeeds(DID_KEY, async () => assert.fail("no feed"), { fetcher: async () => assert.fail("no document"), readFeed }), undefined);
});

test("a build that can't be got from one feed falls through to the next", async () => {
  const tried: string[] = [];
  const got = await fromDidFeeds(DID, async (entry) => (tried.push(entry.src), entry.src.startsWith("https://mirror.") ? entry.src : undefined), { fetcher: publisher, readFeed });
  assert.deepEqual(tried, ["https://example.com/apps/calendar/app-2.swbn", "https://mirror.example.org/calendar/app-2.swbn"]);
  assert.equal(got, "https://mirror.example.org/calendar/app-2.swbn");
});

test("an install stores its DID as its source", () => {
  assert.deepEqual(didSource({ kind: "url", value: bundleUrl(DID, HASH) }, DID), of(DID));
  assert.deepEqual(didSource({ kind: "url", value: "https://example.net/mine/app.swbn" }, DID_KEY), of(DID_KEY));
  // An upload follows its feed like any install: a did:web always, a did:key when its bundle names one.
  const file = { kind: "file" as const, value: "calendar.swbn" };
  assert.deepEqual(didSource(file, DID), of(DID));
  assert.deepEqual(didSource(file, DID_KEY, KEY_FEED), of(DID_KEY));
  assert.deepEqual(didSource(file, DID_KEY), file);
  // A push, a dev app and a fork keep theirs.
  assert.deepEqual(didSource({ kind: "push", value: "mail" }, DID_KEY, KEY_FEED), { kind: "push", value: "mail" });
});

test("an old install that stored its bundle URL or file name reads as its DID", () => {
  const url = bundleUrl(DID, HASH);
  assert.equal(didOfBundleUrl(url), DID);
  assert.equal(didOfBundleUrl(`https://appos.assistant-ui.workers.dev/api/cloud/bundles/${encodeURIComponent(DID)}/${HASH}`), DID);
  assert.equal(didOfBundleUrl("https://example.com/app.swbn"), undefined);
  assert.deepEqual(asDidSource({ bundleId: DID, source: { kind: "url", value: url }, bundleUrl: url }), of(DID));
  assert.deepEqual(asDidSource({ bundleId: DID, source: { kind: "file", value: "calendar.swbn" } }), of(DID));
  // A file this device signed stays a file: dropping it again updates it.
  const signed = { bundleId: DID_KEY, signedHere: DID_KEY, updateUrl: KEY_FEED, source: { kind: "file" as const, value: "mine.wbn" } };
  assert.deepEqual(asDidSource(signed), signed.source);
  // Its DID comes from the stored URL when the record's own id isn't one.
  assert.equal(sourceDid({ bundleId: "", source: { kind: "url", value: url } }), DID);
  // An app from a URL (a server's) has no DID: its URL stays its source.
  const remote = { bundleId: "https://app.example.com/", source: { kind: "url" as const, value: "https://app.example.com/" }, remote: {} };
  assert.deepEqual(asDidSource(remote), remote.source);
});
