// Signed URLs' rules (cloud/signed-url.ts, docs/backend.md "Signed URLs"): which paths can be signed and in what
// spelling, the lifetime, a signature that fits one deployment, one file, one path and one expiry alone, and the
// headers an answer goes out with. The edge itself: tests/cloud/signed-url.spec.ts.
import { describe, expect, it } from "vitest";
import { SIGNED_URL_DEFAULT_S, canonicalPath, checkSig, importUrlKey, parseSig, signPath, signedAnswer, signedUrlLifetime } from "../../cloud/signed-url";

const T = { origin: "https://appos.example", app: "did:web:example.com:apps:board", liveWorker: "cloud-Board-abc", path: "/pkg.tgz" };
const key = () => importUrlKey(crypto.getRandomValues(new Uint8Array(32)));

describe("canonicalPath", () => {
  it("takes one or more segments under the file, in one spelling", () => {
    for (const p of ["/pkg.tgz", "/a/b", "/Q4%20plan.txt", "/x~y", "/a:b@c+d", "/%C3%A9t%C3%A9"]) expect(canonicalPath(p), p).toBe(p);
    expect(canonicalPath("/pkg%2Etgz")).toBe("/pkg.tgz");
    expect(canonicalPath("/pkg%2etgz")).toBe("/pkg.tgz");
    expect(canonicalPath("/%70kg.tgz")).toBe("/pkg.tgz");
    expect(canonicalPath("/Q4 plan.txt")).toBe("/Q4%20plan.txt");
    expect(canonicalPath("/a%3ab")).toBe("/a:b");
    expect(canonicalPath("/%c3%a9t%c3%a9")).toBe("/%C3%A9t%C3%A9");
    expect(canonicalPath("/été")).toBe("/%C3%A9t%C3%A9");
    expect(canonicalPath("/100%25")).toBe("/100%25");
    // Case is the app's: another case is another path.
    expect(canonicalPath("/PKG.tgz")).toBe("/PKG.tgz");
  });
  it("refuses the platform's names, dot and empty segments, and anything that isn't a path", () => {
    const bad = ["/", "", "pkg.tgz", "/_info", "/%5Finfo", "/a//b", "/a/", "//a", "/a/../b", "/.", "/..", "/%2e", "/%2E%2E", "/a/%2e%2e/b"];
    bad.push("/a%2Fb", "/a%5Cb", "/a\\b", "/a%00b", "/a%0Ab", "/a?b", "/a#b", "/%zz", "/100%", `/${"a".repeat(600)}`, `/${"é".repeat(100)}`, "/\uD800");
    for (const p of [...bad, 7, null, undefined]) expect(canonicalPath(p), String(p)).toBeUndefined();
  });
  it("is its own canonical form", () => {
    for (const p of ["/pkg%2Etgz", "/Q4 plan.txt", "/a%3ab", "/été", "/a+b/c;d=e"]) expect(canonicalPath(canonicalPath(p))).toBe(canonicalPath(p));
  });
});

describe("signatures", () => {
  it("verify for the one deployment, file, path and expiry they were made for", async () => {
    const k = await key();
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 900;
    const sig = await signPath(k, T, exp);
    expect(sig).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await checkSig(k, sig, T, now)).toBe(true);
    expect(await checkSig(k, sig, { ...T, path: "/pkg.json" }, now)).toBe(false);
    expect(await checkSig(k, sig, { ...T, liveWorker: "cloud-Board-other" }, now)).toBe(false);
    expect(await checkSig(k, sig, { ...T, app: "did:web:example.com:apps:other" }, now)).toBe(false);
    expect(await checkSig(k, sig, { ...T, origin: "https://staging.appos.example" }, now)).toBe(false);
    expect(await checkSig(await key(), sig, T, now)).toBe(false);
    const [e, mac] = sig.split(".") as [string, string];
    expect(await checkSig(k, `${Number(e) + 1}.${mac}`, T, now)).toBe(false);
    expect(await checkSig(k, `${e}.${mac[0] === "A" ? "B" : "A"}${mac.slice(1)}`, T, now)).toBe(false);
  });

  it("end when they expire, and never reach further than the longest lifetime", async () => {
    const k = await key();
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 10;
    const sig = await signPath(k, T, exp);
    expect(await checkSig(k, sig, T, exp * 1000 - 1)).toBe(true);
    expect(await checkSig(k, sig, T, exp * 1000)).toBe(false);
    // Signed with the deployment's own key for two hours: the check refuses it whatever signed it.
    const far = await signPath(k, T, Math.floor(now / 1000) + 2 * 3600);
    expect(await checkSig(k, far, T, now)).toBe(false);
  });

  it("parse in one spelling only", async () => {
    const sig = await signPath(await key(), T, 2000000000);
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

describe("signedAnswer", () => {
  it("drops what would outlive the answer, act beyond it or open it to other sites, and keeps the app's own", async () => {
    const dropped = {
      "Set-Cookie": "s=1",
      "X-Appos-Leak": "1",
      "CDN-Cache-Control": "max-age=600",
      "Cloudflare-CDN-Cache-Control": "max-age=600",
      "Surrogate-Control": "max-age=600",
      Expires: "Wed, 01 Jan 2099 00:00:00 GMT",
      "Clear-Site-Data": '"cookies", "storage"',
      Refresh: "0; url=https://elsewhere.example/",
      Link: "<https://elsewhere.example/x.js>; rel=preload; as=script",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Expose-Headers": "*",
    };
    const app = new Response("pkg", {
      status: 203,
      headers: { ...dropped, "Cache-Control": "public, max-age=31536000", "Content-Security-Policy": "script-src *", "Content-Type": "application/gzip", ETag: '"v1"', "X-App": "kept" },
    });
    const out = signedAnswer(app);
    for (const name of Object.keys(dropped)) expect(out.headers.get(name), name).toBeNull();
    expect(out.headers.get("cache-control")).toBe("no-store");
    expect(out.headers.get("x-content-type-options")).toBe("nosniff");
    expect(out.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect([out.headers.get("content-type"), out.headers.get("etag"), out.headers.get("x-app")]).toEqual(["application/gzip", '"v1"', "kept"]);
    expect(out.status).toBe(203);
    expect(await out.text()).toBe("pkg");
  });
});
