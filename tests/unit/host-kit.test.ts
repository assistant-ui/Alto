// The host kit (host/kit.ts): its hand-kept types name exactly what the
// built module exports, the built module verifies bundles the way the cloud
// does, and its client signs DPoP proofs a host can check.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { makeApp, newSigner } from "../cloud/apps";

const root = resolve(import.meta.dirname, "../..");
type Kit = typeof import("../../host/appos-host-kit");
let kit: Kit;

beforeAll(async () => {
  execFileSync(process.execPath, [resolve(root, "scripts/host-kit.mjs")], { cwd: root, stdio: "ignore" });
  kit = (await import(/* @vite-ignore */ pathToFileURL(resolve(root, "dist-host/appos-host-kit.js")).href)) as Kit;
}, 60_000);

describe("host kit", () => {
  it("exports what its types declare, nothing more", () => {
    const dts = readFileSync(resolve(root, "host/appos-host-kit.d.ts"), "utf8");
    const declared = [...dts.matchAll(/^export declare (?:const|function|class) (\w+)/gm)].map((m) => m[1]).sort();
    expect(Object.keys(kit).sort()).toEqual([...new Set(declared)].sort());
  });

  it("verifies a signed bundle and reads its LiveWorker module", async () => {
    const signer = await newSigner();
    const { swbn, did, hash } = await makeApp({ signer, version: "1.2.0", classes: ["Board"], backend: "export class Board {}" });
    const { record, code } = await kit.verifyDeploy(swbn, undefined);
    expect(record).toMatchObject({ did, bundleHash: hash, version: "1.2.0", backend: { main: "backend.js", classes: ["Board"] } });
    expect(code).toBe("export class Board {}");
    // Bytes changed after signing: refused.
    const bad = swbn.slice();
    bad[bad.length - 2] ^= 1;
    await expect(kit.verifyDeploy(bad, undefined)).rejects.toThrow();
  });

  it("signs DPoP proofs a host can check: the key's public half, the request, and the token's hash", async () => {
    const key = await kit.newDpopKey();
    const proof = await kit.dpopProof(key, "post", "https://home.example/appos-host/v1/actors?x=1", "tok");
    const [h, p, sig] = proof.split(".");
    const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
    const header = dec(h);
    expect(header).toMatchObject({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256" } });
    expect(header.jwk.d).toBeUndefined();
    const body = dec(p);
    expect(body).toMatchObject({ htm: "POST", htu: "https://home.example/appos-host/v1/actors" });
    expect(body.ath).toBe(Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("tok"))).toString("base64url"));
    const pub = await crypto.subtle.importKey("jwk", header.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    // The private half can't be read out.
    await expect(crypto.subtle.exportKey("jwk", key.privateKey)).rejects.toThrow();
  });

  it("carries the cloud's LiveWorker wrapper", () => {
    const mods = kit.backendModules("export class Board {}", ["Board"]);
    expect(Object.keys(mods).sort()).toEqual(["app.js", "appos.js"]);
    expect(mods["appos.js"].js).toContain('export const Board = wrap(app["Board"], "Board");');
  });
});
