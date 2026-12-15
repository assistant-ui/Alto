// node --test workers/sandbox/src/floor.test.ts
// The build floor an app's DID document sets (AppOSUpdates minimumBuild): read only from the publisher's own document,
// kept in the copy's own record, and refusing a fresh copy below it as well as a running one once it rises.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asTrust, checkIdentity, didKeyFor, type VerifiedIdentity } from "../../dashboard/src/lib/swbn/identity.ts";
import { formatKey } from "../../dashboard/src/lib/swbn/keys.ts";
import { ranAfter, ranRefuses, withFloor, type RanBuilds } from "../../dashboard/src/lib/swbn/release.ts";
import { keepFloor } from "./floor.ts";

const DID = "did:web:example.com:apps:mail";
const raw = crypto.getRandomValues(new Uint8Array(32));
const KEY = formatKey({ type: "ed25519", raw });
const multikey = didKeyFor(raw).slice("did:key:".length);

/** The publisher's DID document, its updates entry with `minimumBuild` when given; `id` names whose it says it is. */
function publisher(minimumBuild?: number, id = DID) {
  const doc = {
    id,
    verificationMethod: [{ id: `${id}#appos`, type: "Multikey", controller: id, publicKeyMultibase: multikey }],
    assertionMethod: [`${id}#appos`],
    service: [{ id: `${id}#updates`, type: "AppOSUpdates", serviceEndpoint: "https://example.com/apps/mail/updates.json", ...(minimumBuild ? { minimumBuild } : {}) }],
  };
  return async () => new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } });
}

/** A copy's origin: its record of the builds it ran, raised as store.ts raiseFloor raises it. */
function copy(ran?: RanBuilds) {
  const origin = { ran };
  const raise = async (floor: number) => {
    origin.ran = withFloor(origin.ran, floor);
  };
  return { origin, raise };
}

test("the floor comes from the publisher's own document, never the parent's Trust", async () => {
  const identity = await checkIdentity(DID, [KEY], { fetcher: publisher(20) });
  assert.equal(identity.floor, 20);
  assert.equal((await checkIdentity(DID, [KEY], { fetcher: publisher() })).floor, undefined);
  // A Trust the parent hands in carries none: a parent can't lower (or raise) it.
  const trust = asTrust({ identity: { ...identity, floor: 1 } });
  assert.ok(trust?.identity);
  assert.equal((trust.identity as VerifiedIdentity).floor, undefined);
});

test("a fresh copy below the DID floor is refused, and keeps the floor", async () => {
  const identity = await checkIdentity(DID, [KEY], { fetcher: publisher(20) });
  const { origin, raise } = copy();
  await assert.rejects(keepFloor(raise, identity, { version: "0.0.17", build: 17 }), { code: "below-floor" });
  assert.equal(origin.ran?.floor, 20);
  // So a parent that sends it again without a fresh read is still refused (checkRan).
  assert.equal(ranRefuses(origin.ran, { build: 17 }, "a")?.code, "rollback");
  // One without a build counts as build 0.
  await assert.rejects(keepFloor(raise, identity, { version: "1" }), { code: "below-floor" });
  // A build at the floor opens, and the floor stays with it.
  await keepFloor(raise, identity, { build: 20 });
  assert.equal(ranRefuses(origin.ran, { build: 20 }, "b"), undefined);
  assert.equal(ranAfter(origin.ran, { build: 20 }, "b").floor, 20);
});

test("a running copy stops when the floor rises, until it updates", async () => {
  // Build 17 ran, no floor in the document.
  const { origin, raise } = copy(ranAfter(undefined, { build: 17 }, "h17"));
  await keepFloor(raise, await checkIdentity(DID, [KEY], { fetcher: publisher() }), { build: 17 });
  assert.equal(origin.ran?.floor, 17);
  // The publisher raises the floor to 18: the next read of the document (boot.ts recheck, sw.ts maybeRecheck) stops it.
  const raised = await checkIdentity(DID, [KEY], { fetcher: publisher(18) });
  await assert.rejects(keepFloor(raise, raised, { build: 17 }), { code: "below-floor" });
  assert.equal(origin.ran?.floor, 18);
  assert.ok(ranRefuses(origin.ran, { build: 17 }, "h17"));
  // Its update opens.
  await keepFloor(raise, raised, { build: 18 });
  assert.equal(ranRefuses(origin.ran, { build: 18 }, "h18"), undefined);
  // The floor only goes up: a document that lowers it again lowers nothing.
  await keepFloor(raise, await checkIdentity(DID, [KEY], { fetcher: publisher(5) }), { build: 18 });
  assert.equal(origin.ran?.floor, 18);
});

test("another document's floor doesn't count", async () => {
  // A document that says it's another DID's lists no keys for this one either: it's refused whole.
  await assert.rejects(checkIdentity(DID, [KEY], { fetcher: publisher(20, "did:web:example.com:apps:other") }));
});
