// examples/draw.swbn, the signed Draw example (pnpm draw:sign): signed as
// its did:web by the key its did.json lists, version 0.0.1 (build 7), with its Board LiveWorker.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyDeploy } from "../../cloud/deploy";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { formatKey, parseMultikey } from "../../src/lib/swbn/keys";

const DID = "did:web:simonfarshid.com:apps:draw";
/** The publicKeyMultibase of https://simonfarshid.com/apps/draw/did.json. */
const MULTIKEY = "z6Mkp89Vvse6ffVX2zNGgqDomRxnPMDGoEQV64WcEDHqxZAt";

describe("examples/draw.swbn", () => {
  const bytes = new Uint8Array(readFileSync(resolve(import.meta.dirname, "../../examples/draw.swbn")));

  it("is signed as the Draw DID by its key", async () => {
    const signed = parseSignedBundle(bytes);
    expect(signed.webBundleId).toBe(DID);
    expect(await verifySignatures(signed)).toEqual([formatKey(parseMultikey(MULTIKEY)!)]);
  });

  it("passes the cloud's deploy checks once the DID document lists that key", async () => {
    const doc = {
      id: DID,
      verificationMethod: [{ id: `${DID}#appos`, type: "Multikey", controller: DID, publicKeyMultibase: MULTIKEY }],
      assertionMethod: [`${DID}#appos`],
    };
    const { record, code } = await verifyDeploy(bytes, undefined, { fetcher: async () => Response.json(doc) });
    // Build 7: appos.actors, the LiveWorkers SDK and Boards (appos.files.list()), with its feed on the demo.
    expect(record).toMatchObject({
      did: DID,
      version: "0.0.1",
      build: 7,
      update: "https://appos.assistant-ui.workers.dev/apps/draw/updates.json",
      network: "none",
      backend: { main: "backend.js", classes: ["Board"] },
    });
    expect(code).toContain("Board");
  });
});
