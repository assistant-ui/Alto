// The host kit (host/kit.ts): its hand-kept types name exactly what the
// built module exports, the built module verifies bundles the way the cloud
// does, and its client signs DPoP proofs a host can check.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { makeApp, newSigner } from "../cloud/apps";
import type { DeployResult, Deployed } from "../../cloud/deploy";
import type { HostSignIn } from "../../src/lib/live-workers/host-client";
import type { AtprotoAccountCore, AtprotoResult, AtprotoSummary } from "../../cloud/atproto-client";
import type { AtprotoPolicy } from "../../cloud/atproto";

const root = resolve(import.meta.dirname, "../..");
type Kit = typeof import("../../host/appos-host-kit");
let kit: Kit;

/** true when A and B are each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Each field either names: true where both name it with the same type, false where one lacks it or types it otherwise. */
type Fields<A, B> = { [K in keyof A | keyof B]-?: K extends keyof A ? (K extends keyof B ? Same<A[K], B[K]> : false) : false };
type AllSame<A, B> = false extends Fields<A, B>[keyof Fields<A, B>] ? false : true;
// The hand-kept types name what verifyDeploy sets (cloud/deploy.ts), field for field and type for type, so a host reads
// every field of its record (AUI-518: nomOS read record.mcp, which the types left out). A field added to one and not the
// other fails `pnpm typecheck` here; Fields<…> shows which.
const recordMatches: AllSame<Deployed, import("../../host/appos-host-kit").Deployed> = true;
const resultMatches: AllSame<DeployResult, Awaited<ReturnType<Kit["verifyDeploy"]>>> = true;
// Its HostSignIn is what discoverHost answers (src/lib/live-workers/host-client.ts), so a host reads alwaysOn (appOS#211
// added it to one and not the other).
const signInMatches: AllSame<HostSignIn, import("../../host/appos-host-kit").HostSignIn> = true;
// env.appos.atproto's account (kit 19): what a host stores, sends and gets back is typed as the code has it.
type KitTypes = typeof import("../../host/appos-host-kit");
const atprotoSummaryMatches: AllSame<AtprotoSummary, import("../../host/appos-host-kit").AtprotoSummary> = true;
const atprotoPolicyMatches: AllSame<AtprotoPolicy, import("../../host/appos-host-kit").AtprotoPolicy> = true;
const atprotoResultMatches: Same<AtprotoResult, import("../../host/appos-host-kit").AtprotoResult> = true;
const atprotoCallMatches: Same<Parameters<AtprotoAccountCore["call"]>, Parameters<InstanceType<KitTypes["AtprotoAccountCore"]>["call"]>> = true;

/** The fields the hand-kept `interface <name>` declares, read from the .d.ts's text. */
function declaredFields(dts: string, name: string): string[] {
  const body = new RegExp(`^export interface ${name} \\{\\n([\\s\\S]*?)^\\}`, "m").exec(dts)?.[1] ?? "";
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);
}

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

  it('refuses an app whose network is "public": only the cloud runs one, behind its Gateway', async () => {
    const signer = await newSigner();
    const { swbn } = await makeApp({ signer, version: "1.0.0", classes: ["Board"], backend: "export class Board {}", network: "public" });
    await expect(kit.verifyDeploy(swbn, undefined)).rejects.toMatchObject({ code: "network-public", message: expect.stringContaining("appOS's cloud") });
    // A listed host is still fine on a host, which enforces its own list.
    const listed = await makeApp({ signer, version: "1.0.1", classes: ["Board"], backend: "export class Board {}", network: ["example.com"] });
    expect((await kit.verifyDeploy(listed.swbn, undefined)).record.network).toEqual(["example.com"]);
  });

  it("its Deployed names every field verifyDeploy sets, for a bundle that declares them all", async () => {
    expect([recordMatches, resultMatches, signInMatches]).toEqual([true, true, true]);
    const signer = await newSigner();
    const { swbn } = await makeApp({
      signer,
      version: "1.2.0",
      build: 3,
      classes: ["Board"],
      backend: "export class Board {}",
      server: { routes: ["/api/x"], code: "export default { fetch() { return new Response(); } }" },
      update: "https://example.com/updates.json",
      network: ["example.com"],
      appos: { mcp: true, storage: true, openWeb: { maxBody: 2048 }, embeddable: ["/composer", "/__appos/boot.html", "//other"] },
    });
    const { record, ...result } = await kit.verifyDeploy(swbn, undefined);
    expect(record).toMatchObject({ mcp: true, storage: true, openWeb: { maxBody: 2048 }, embeddable: ["/composer"], server: { main: "server.js" }, backend: { classes: ["Board"] } });
    const fields = declaredFields(readFileSync(resolve(root, "host/appos-host-kit.d.ts"), "utf8"), "Deployed");
    expect(fields).toEqual(expect.arrayContaining(Object.keys(record)));
    expect(Object.keys(result).sort()).toEqual(["code", "serverCode", "swbn"]);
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
