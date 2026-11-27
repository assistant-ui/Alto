// Signed URLs' rules (cloud/signed-url.ts, docs/backend.md "Signed URLs"): which paths can be signed, the lifetime,
// and a signature that fits one file, one path and one expiry alone. The edge itself: tests/cloud/signed-url.spec.ts.
import { describe, expect, it } from "vitest";
import { SIGNED_URL_DEFAULT_S, checkSig, cleanSignedPath, importUrlKey, parseSig, signPath, signedUrlLifetime } from "../../cloud/signed-url";

const APP = "did:web:example.com:apps:board";
const LW = "cloud-Board-abc";
const key = () => importUrlKey(crypto.getRandomValues(new Uint8Array(32)));

describe("cleanSignedPath", () => {
  it("takes one or more URL segments under the file", () => {
    for (const p of ["/cli.tgz", "/a/b", "/Q4%20plan.txt", "/x~y"]) expect(cleanSignedPath(p), p).toBe(p);
  });
  it("refuses the platform's names, dot and empty segments, and anything that isn't a path", () => {
    for (const p of ["/", "", "cli.tgz", "/_info", "/%5Finfo", "/a//b", "/a/../b", "/.", "/%2e%2e", "/a%2Fb", "/a?b", "/a#b", "/a b", "/%zz", `/${"a".repeat(600)}`, 7, null]) {
      expect(cleanSignedPath(p), String(p)).toBeUndefined();
    }
  });
});

describe("signatures", () => {
  it("verify for the one file, path and expiry they were made for", async () => {
    const k = await key();
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 900;
    const sig = await signPath(k, APP, LW, "/cli.tgz", exp);
    expect(sig).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await checkSig(k, sig, APP, LW, "/cli.tgz", now)).toBe(true);
    expect(await checkSig(k, sig, APP, LW, "/cli.json", now)).toBe(false);
    expect(await checkSig(k, sig, APP, "cloud-Board-other", "/cli.tgz", now)).toBe(false);
    expect(await checkSig(k, sig, "did:web:example.com:apps:other", LW, "/cli.tgz", now)).toBe(false);
    expect(await checkSig(await key(), sig, APP, LW, "/cli.tgz", now)).toBe(false);
    const [e, mac] = sig.split(".") as [string, string];
    expect(await checkSig(k, `${Number(e) + 1}.${mac}`, APP, LW, "/cli.tgz", now)).toBe(false);
    expect(await checkSig(k, `${e}.${mac[0] === "A" ? "B" : "A"}${mac.slice(1)}`, APP, LW, "/cli.tgz", now)).toBe(false);
  });

  it("end when they expire, and never reach further than the longest lifetime", async () => {
    const k = await key();
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 10;
    const sig = await signPath(k, APP, LW, "/cli.tgz", exp);
    expect(await checkSig(k, sig, APP, LW, "/cli.tgz", exp * 1000 - 1)).toBe(true);
    expect(await checkSig(k, sig, APP, LW, "/cli.tgz", exp * 1000)).toBe(false);
    const far = await signPath(k, APP, LW, "/cli.tgz", Math.floor(now / 1000) + 2 * 3600);
    expect(await checkSig(k, far, APP, LW, "/cli.tgz", now)).toBe(false);
  });

  it("parse in one spelling only", async () => {
    const sig = await signPath(await key(), APP, LW, "/cli.tgz", 2000000000);
    expect(parseSig(sig)?.exp).toBe(2000000000);
    const [e, mac] = sig.split(".") as [string, string];
    // The last character's two unused bits set: the same bytes, another spelling.
    const last = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const other = last[last.indexOf(mac.at(-1)!) ^ 1]!;
    expect(parseSig(`${e}.${mac.slice(0, -1)}${other}`)).toBeUndefined();
    for (const bad of ["", "1.", ".abc", "01.x", `${e}.${mac}=`, `${e}.${mac}A`, `-1.${mac}`, `${e}:${mac}`]) expect(parseSig(bad), bad).toBeUndefined();
  });
});

describe("signedUrlLifetime", () => {
  it("is 15 minutes unless asked, and 1 second to an hour when asked", () => {
    expect(signedUrlLifetime(undefined)).toBe(SIGNED_URL_DEFAULT_S);
    expect(signedUrlLifetime(null)).toBe(SIGNED_URL_DEFAULT_S);
    expect(signedUrlLifetime({})).toBe(900);
    expect(signedUrlLifetime({ ttlSeconds: 60 })).toBe(60);
    expect(signedUrlLifetime({ ttlSeconds: 3600 })).toBe(3600);
    for (const ttlSeconds of [0, -1, 3601, 1.5, "60", Number.NaN]) expect(signedUrlLifetime({ ttlSeconds }), String(ttlSeconds)).toBeUndefined();
  });
});
