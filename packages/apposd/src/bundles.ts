// The builds apposd keeps: a signed bundle (.swbn) the shell sends, checked as the cloud checks a deploy (the kit's
// verifyDeploy: signatures, the DID's keys, no downgrade, the actor module), with its LiveWorker module kept beside it.
// apposd runs only code a kept build carries.
import { randomBytes } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedGet, systemLookup, type Lookup } from "./egress.ts";
import { DeployError, fetchDidDocument, releaseLess, releaseOf, verifyDeploy } from "./kit.ts";
import { codePath } from "./files.ts";
import type { BuildRow, Store } from "./store.ts";

export const bundlePath = (dataDir: string, hash: string) => join(dataDir, "builds", `${hash}.swbn`);

/** The newest of an app's kept builds, by release. */
export function newest(builds: BuildRow[]): BuildRow | undefined {
  let best: BuildRow | undefined;
  for (const b of builds) if (!best || releaseLess(releaseOf(best.record), releaseOf(b.record))) best = b;
  return best;
}

export async function keepBundle(
  o: { store: Store; dataDir: string; now: number; lookup?: Lookup },
  did: string,
  hash: string,
  bytes: Uint8Array,
): Promise<BuildRow> {
  const kept = o.store.build(hash);
  if (kept) {
    if (kept.did !== did) throw new DeployError("That bundle is another app's.", "wrong-app", 422);
    return kept;
  }
  const lookup = o.lookup ?? systemLookup;
  const { record, code, swbn } = await verifyDeploy(bytes, newest(o.store.builds(did))?.record, {
    now: o.now,
    // A did:web app's DID document (asked as /__appos/did?id=<did>), fetched from its publisher at a public address only.
    fetcher: (url) =>
      fetchDidDocument(new URL(url, "https://did.invalid"), (href, init) =>
        checkedGet(new URL(href), lookup, { signal: init?.signal ?? null, headers: init?.headers ?? {} }),
      ),
  });
  if (record.bundleHash !== hash) throw new DeployError(`That bundle's hash is ${record.bundleHash}, not the ${hash} it was sent as.`, "hash-mismatch", 422);
  if (record.did !== did) throw new DeployError(`That bundle is ${record.did}, not ${did}, the app this request is for.`, "wrong-app", 422);
  if (!record.backend) throw new DeployError("That app has no LiveWorkers (appos.actors), so it has nothing to run here.", "no-backend", 422);
  await mkdir(join(o.dataDir, "builds"), { recursive: true });
  await writeAtomic(bundlePath(o.dataDir, hash), swbn);
  await writeAtomic(codePath(o.dataDir, hash), code);
  const row = { hash, did, record, kept: o.now };
  o.store.keepBuild(row);
  return row;
}

async function writeAtomic(path: string, data: Uint8Array | string) {
  // A name of its own: two shells sending the same build at once each write their own copy, and either rename wins.
  const tmp = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, path);
}
