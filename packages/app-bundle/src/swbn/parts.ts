// Sending a bundle over 32 MB to the cloud in parts (workers/cloud/shell-entry.ts, "A bundle over 32 MB"): its first bytes start the upload, each part goes up on its own, and the parts' etags end it.
// The sender never holds the bundle whole: `read` answers one part at a time, from a file or by range from a URL.
// The same in Node (scripts/release/app-store.mjs) and the shell (workers/dashboard/src/apps/install/cloud-bundles.ts).
import { HEAD_READ, MAX_HEAD } from "./range.ts";

/** One request to the store's parts route, with this query: answers its JSON, or throws an error with the answer's `code`. */
type PartsSend = (method: "POST" | "PUT", query: string, body: Uint8Array | string) => Promise<any>;

/**
 * What the publisher signs to upload into the App Store, where no sign-in stands behind it: the app, the bundle's size,
 * its build hash (hex: what the store answers as `hash`) and the time (ms), with a key
 * the DID lists. Sent as `at` and `sig` (base64url) with a bundle sent whole, and with the first bytes and the end of
 * one sent in parts; the store takes one made within PROOF_MS, for that bundle only.
 */
export const partsProof = (did: string, size: number, hash: string, at: number) => `appos-parts:${did}:${size}:${hash}:${at}`;
export const PROOF_MS = 5 * 60_000;

/**
 * Deprecated: the proof before it named the bundle's hash (any bundle of that size, for PROOF_MS). The store takes it
 * until PARTS_PROOF_V1_UNTIL, a release's time for senders to update, and refuses it after; the release after that
 * date removes it and partsProofs' fallback.
 */
export const partsProofV1 = (did: string, size: number, at: number) => `appos-parts:${did}:${size}:${at}`;
export const PARTS_PROOF_V1_UNTIL = Date.UTC(2027, 0, 1);

/** The texts the store takes a proof over, the current first. */
export const partsProofs = (did: string, size: number, hash: string, at: number, now = Date.now()): string[] => [
  partsProof(did, size, hash, at),
  ...(now < PARTS_PROOF_V1_UNTIL ? [partsProofV1(did, size, at)] : []),
];

/** What the publisher signs to take its app out of the App Store (AppStore.remove), with the time (ms). */
export const removalProof = (did: string, at: number) => `appos-remove:${did}:${at}`;

/** Parts sent at once. */
const AT_ONCE = 4;

/**
 * Uploads the `size` bytes `read` answers ([start, end)) and resolves with the store's answer to the finished upload.
 * `proof`: the query that proves the sender holds the app's key (`at=&sig=`, partsProof), for the App Store.
 */
export async function uploadParts<T>(send: PartsSend, read: (start: number, end: number) => Promise<Uint8Array>, size: number, proof = ""): Promise<T> {
  // The head, whole: more of the bundle's start until the store can read it.
  let begun: { hash: string; upload?: string; partBytes: number };
  for (let want = Math.min(HEAD_READ, size); ; want = Math.min(want * 4, size, MAX_HEAD)) {
    try {
      begun = await send("POST", `size=${size}${proof && `&${proof}`}`, await read(0, want));
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== "short-head" || want >= Math.min(size, MAX_HEAD)) throw e;
    }
  }
  const { hash, upload, partBytes } = begun;
  // No upload: the store holds this bundle already, and ending the upload only lists it.
  const query = `hash=${hash}${upload ? `&upload=${encodeURIComponent(upload)}` : ""}`;
  const etags: string[] = [];
  const count = upload ? Math.ceil(size / partBytes) : 0;
  for (let i = 0; i < count; i += AT_ONCE) {
    const batch = Array.from({ length: Math.min(AT_ONCE, count - i) }, (_, j) => i + j);
    etags.push(...(await Promise.all(batch.map(async (n) => (await send("PUT", `${query}&part=${n + 1}`, await read(n * partBytes, Math.min(size, (n + 1) * partBytes)))).etag as string))));
  }
  // The proof again: a build the store holds already is listed by its publisher only.
  return send("POST", `${query}&size=${size}${proof && `&${proof}`}`, JSON.stringify(etags));
}
