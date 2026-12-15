// node --test workers/dashboard/src/lib/swbn/followed-feed.test.ts
// The feed a copy follows (identity.ts followedFeed): the DID document's AppOSUpdates entry beats the bundle's
// appos.update; a did:key app, or a document with no entry, follows the bundle's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asTrust, checkIdentity, didKeyFor, followedFeed } from "./identity.ts";
import { formatKey } from "./keys.ts";

const DID = "did:web:example.com:apps:mail";
const raw = crypto.getRandomValues(new Uint8Array(32));
const KEY = formatKey({ type: "ed25519", raw });
const DID_KEY = didKeyFor(raw);
const DID_FEED = "https://example.com/apps/mail/updates.json";
const BUNDLE_FEED = "https://old.example.net/mail/updates.json";

function publisher(feed?: string) {
  const doc = {
    id: DID,
    verificationMethod: [{ id: `${DID}#appos`, type: "Multikey", controller: DID, publicKeyMultibase: DID_KEY.slice("did:key:".length) }],
    assertionMethod: [`${DID}#appos`],
    ...(feed ? { service: [{ id: `${DID}#updates`, type: "AppOSUpdates", serviceEndpoint: feed }] } : {}),
  };
  return async () => new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } });
}

test("the DID document's feed beats the bundle's", async () => {
  const identity = await checkIdentity(DID, [KEY], { fetcher: publisher(DID_FEED) });
  assert.deepEqual(identity.feeds, [DID_FEED]);
  assert.equal(followedFeed(DID, identity, BUNDLE_FEED), DID_FEED);
  // Another app's identity names nothing for this one.
  assert.equal(followedFeed("did:web:example.com:apps:other", identity, BUNDLE_FEED), BUNDLE_FEED);
});

test("a did:key app follows its bundle's feed", async () => {
  const identity = await checkIdentity(DID_KEY, [KEY]);
  assert.equal(identity.feeds, undefined);
  assert.equal(followedFeed(DID_KEY, identity, BUNDLE_FEED), BUNDLE_FEED);
});

test("a document with no AppOSUpdates entry falls back to the bundle's", async () => {
  const identity = await checkIdentity(DID, [KEY], { fetcher: publisher() });
  assert.equal(followedFeed(DID, identity, BUNDLE_FEED), BUNDLE_FEED);
  assert.equal(followedFeed(DID, undefined, BUNDLE_FEED), BUNDLE_FEED);
});

test("a page's Trust carries no feed", async () => {
  const identity = await checkIdentity(DID, [KEY], { fetcher: publisher(DID_FEED) });
  const trust = asTrust({ identity: { ...identity, feeds: ["https://evil.example/updates.json"] } });
  assert.equal(followedFeed(DID, trust?.identity, BUNDLE_FEED), BUNDLE_FEED);
});
