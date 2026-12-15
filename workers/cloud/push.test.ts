// node --test workers/cloud/push.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromBase64, toBase64Url } from "../dashboard/src/lib/swbn/keys.ts";
import { declares, parseApis } from "../dashboard/src/lib/swbn/manifest.ts";
import { storageNoticeKey } from "./storage-warning.ts";
import { PUSH_MAX_BYTES, appNoticeKey, pushGone, decidePush, encryptPush, noticeRecipient, parseDevice, pushEndpoint, pushPayload, pushRequest, vapidKey } from "./push.ts";

const b = (s: string) => new Uint8Array(fromBase64(s.replace(/\s+/g, "")));

// RFC 8291 Section 5 and Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  header: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  ciphertext: "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

async function ecdhPair(pub: string, priv: string): Promise<CryptoKeyPair> {
  const p = b(pub);
  const jwk = { kty: "EC", crv: "P-256", x: toBase64Url(p.slice(1, 33)), y: toBase64Url(p.slice(33)), d: priv };
  return {
    publicKey: await crypto.subtle.importKey("raw", p, { name: "ECDH", namedCurve: "P-256" }, true, []),
    privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
  };
}

/** The receiving browser's side of RFC 8291, to read what encryptPush sealed. */
async function decrypt(body: Uint8Array, ua: CryptoKeyPair, auth: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
  const as = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: as }, ua.privateKey, 256));
  const hkdf = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const e = new TextEncoder();
  const ikm = await hkdf(auth, ecdh, new Uint8Array([...e.encode("WebPush: info\0"), ...uaPublic, ...asPublic]), 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, e.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const nonce = await hkdf(salt, ikm, e.encode("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cek, body.slice(21 + idlen)));
  assert.equal(plain.at(-1), 2, "the last record's delimiter");
  return new TextDecoder().decode(plain.slice(0, -1));
}

test("encrypts RFC 8291's example byte for byte (Appendix A)", async () => {
  const keys = await ecdhPair(RFC.asPublic, RFC.asPrivate);
  const body = await encryptPush(new TextEncoder().encode(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: b(RFC.salt), keys });
  assert.deepEqual(body, new Uint8Array([...b(RFC.header), ...b(RFC.ciphertext)]));
  // Section 5's body, as the RFC prints it.
  assert.equal(toBase64Url(body), RFC.body);
  assert.equal(body.length, 86 + 41 + 1 + 16);
  assert.equal(await decrypt(body, await ecdhPair(RFC.uaPublic, RFC.uaPrivate), b(RFC.auth)), RFC.plaintext);
});

test("a fresh push decrypts on its device, and a full one is one 4096-byte record", async () => {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const device = { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey))), auth: toBase64Url(auth) };
  assert.equal(await decrypt(await encryptPush(new TextEncoder().encode("hi"), device), ua, auth), "hi");
  assert.equal((await encryptPush(new Uint8Array(PUSH_MAX_BYTES), device)).length, 4096);
  await assert.rejects(encryptPush(new Uint8Array(PUSH_MAX_BYTES + 1), device));
});

test("pushes go only to browsers' push services, over https on the default port", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
    "https://web.push.apple.com/abc",
  ])
    assert.equal(pushEndpoint(ok), ok);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pw@fcm.googleapis.com/x",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evilfcm.googleapis.com.example/x",
    "https://notpush.apple.com/x",
    "https://169.254.169.254/latest",
    "https://localhost/x",
    "javascript:alert(1)",
    `https://fcm.googleapis.com/${"a".repeat(2048)}`,
    42,
  ])
    assert.equal(pushEndpoint(bad), undefined, String(bad));
});

test("a subscription is taken only with a P-256 key and a 16-byte secret", () => {
  const keys = { p256dh: RFC.uaPublic, auth: RFC.auth };
  assert.deepEqual(parseDevice({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys }, 7), { endpoint: "https://fcm.googleapis.com/fcm/send/x", ...keys, at: 7 });
  assert.equal(parseDevice({ endpoint: "https://example.com/x", keys }, 7), undefined);
  assert.equal(parseDevice({ endpoint: "https://fcm.googleapis.com/x", keys: { ...keys, auth: "AAAA" } }, 7), undefined);
  assert.equal(parseDevice({ endpoint: "https://fcm.googleapis.com/x", keys: { ...keys, p256dh: RFC.auth } }, 7), undefined);
});

test("a push request follows no redirect, and is signed for its push service's origin", async () => {
  const { privateKey, publicKey } = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", privateKey);
  const key = (await vapidKey(JSON.stringify(jwk)))!;
  const device = { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: RFC.uaPublic, auth: RFC.auth, at: 0 };
  const req = await pushRequest(device, new Uint8Array([1]), key, "https://appos.example", 1_000_000);
  assert.equal(req.redirect, "manual");
  assert.equal(req.headers.get("content-encoding"), "aes128gcm");
  assert.equal(req.headers.get("ttl"), "86400");
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.get("authorization")!)!;
  assert.equal(k, key.publicKey);
  const [h, p, s] = t!.split(".");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(fromBase64(p!))), { aud: "https://fcm.googleapis.com", exp: 1000 + 12 * 3600, sub: "https://appos.example" });
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, b(s!), new TextEncoder().encode(`${h}.${p}`)));
  await assert.rejects(pushRequest({ ...device, endpoint: "https://example.com/x" }, new Uint8Array([1]), key, "https://appos.example"));
});

test("the later decision wins, wherever it was made", () => {
  const empty = { apps: {}, decided: {} };
  const yes = { allowed: true, name: "Board" };
  let { next, stands } = decidePush(empty, { app: yes }, 200);
  assert.deepEqual(stands, { app: yes });
  // A no made earlier (an offline device's) doesn't undo it, and the answer says what stands.
  ({ next, stands } = decidePush(next, { app: { allowed: false } }, 100));
  assert.deepEqual(stands, { app: yes });
  // A later no does.
  ({ next, stands } = decidePush(next, { app: { allowed: false } }, 300));
  assert.deepEqual(stands, { app: { allowed: false } });
  // A later reset forgets it: the app is asked again.
  ({ next, stands } = decidePush(next, { app: null }, 400));
  assert.deepEqual(stands, { app: null });
  assert.equal("app" in next.apps, false);
  // A grant stored without a decision time counts as the earliest.
  assert.deepEqual(decidePush({ apps: { app: yes }, decided: {} }, { app: { allowed: false } }, 1).stands, { app: { allowed: false } });
});

test("a notice goes only to the file's owner or a member", () => {
  const file = { owner: "u-owner", members: { "u-member": "editor" } };
  assert.equal(noticeRecipient(file, undefined), "u-owner");
  assert.equal(noticeRecipient(file, "u-member"), "u-member");
  assert.throws(() => noticeRecipient(file, "u-stranger"), /not in this live file/);
  assert.throws(() => noticeRecipient(file, "toString"), /not in this live file/);
});

test("a push's payload fits one record, cutting the body by whole characters", () => {
  const n = { title: "Card moved", key: "k", path: "/a/did%3Aweb%3Ax/f", at: 1 };
  assert.deepEqual(JSON.parse(new TextDecoder().decode(pushPayload({ ...n, body: "short" }, "Board"))), { name: "Board", title: "Card moved", key: "k", path: n.path, at: 1, body: "short" });
  for (const ch of ["a", "é", "😀", "\u0001"]) {
    const out = pushPayload({ ...n, body: ch.repeat(5000) }, "Board");
    assert.ok(out.length <= PUSH_MAX_BYTES);
    const body = (JSON.parse(new TextDecoder().decode(out)) as { body: string }).body;
    assert.ok(body.endsWith("…"));
    assert.ok(!/[\uD800-\uDBFF]…$/.test(body), "no half a surrogate pair");
  }
});

test("an app's key replaces only its own notice from that file", () => {
  const k = appNoticeKey("did:a", "f1", "card-7", "notify");
  assert.equal(appNoticeKey("did:a", "f1", "card-7", "notify"), k);
  assert.notEqual(appNoticeKey("did:b", "f1", "card-7", "notify"), k);
  assert.notEqual(appNoticeKey("did:a", "f2", "card-7", "notify"), k);
  // Never appOS's own storage notice for the file.
  assert.notEqual(appNoticeKey("did:a", "f1", "x", "notify")!.split(" ")[0], storageNoticeKey("did:a", "f1").split(" ")[0]);
  assert.equal(appNoticeKey("did:a", "f1", undefined, "notify"), undefined);
  for (const bad of ["", "a".repeat(65), "tab\t", "é", 7, null]) assert.throws(() => appNoticeKey("did:a", "f1", bad, "removeNotification"), /removeNotification\(\): a key is/);
});

test("pushes are asked about only for an app that lists notifications", () => {
  assert.equal(declares(parseApis(["notifications"]), "notifications"), true);
  assert.equal(declares(parseApis(["ai"]), "notifications"), false);
  // A manifest from before appos.apis may use every other API, but not this one.
  assert.equal(declares(undefined, "notifications"), false);
  assert.equal(declares(undefined, "ai"), true);
});

test("a device is dropped when its push service says it's gone, but not in its first minutes", () => {
  const now = 100 * 60_000;
  assert.equal(pushGone(410, { at: now - 60 * 60_000 }, now), true);
  assert.equal(pushGone(404, { at: now - 60 * 60_000 }, now), true);
  assert.equal(pushGone(410, { at: now - 5_000 }, now), false);
  assert.equal(pushGone(500, { at: 0 }, now), false);
  assert.equal(pushGone(201, { at: 0 }, now), false);
});
