// Signing a build through Mint from the machine that has it (workers/cloud/mint.ts mintSign, mintSignParts): `mint sign`
// (cli/mint.ts) and `pnpm app publish` (scripts/app-publish.mjs). And a server secrets upload's payload (mintSignSecrets):
// `appos secrets` without --key (packages/appos-cli/dev/commands.mjs). A build up to WHOLE_MAX goes in one request and comes
// back signed. A bigger one goes in parts: its signed file list (built here, range.ts buildFileList), then the .wbn
// 16 MB at a time; Mint hashes it as a stream, signs the integrity block alone and answers it, and the .swbn is put
// together here. Either way the answer carries the App Store upload's proof for it (5 minutes).
//
// The sign-in is the appOS CLI's device login (packages/appos-cli/src/auth.ts), or MINT_TOKEN, an accounts access
// token (a CI job's).
import { deviceHeaders } from "../../../packages/appos-cli/src/auth.ts";
import { encodeCbor } from "../../../workers/dashboard/src/lib/swbn/cbor.ts";
import { sha512 } from "../../../workers/dashboard/src/lib/swbn/digest.ts";
import { innerBundle } from "../../../workers/dashboard/src/lib/swbn/integrity.ts";
import { fromBase64 } from "../../../workers/dashboard/src/lib/swbn/keys.ts";
import { readManifest } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { buildFileList } from "../../../workers/dashboard/src/lib/swbn/range.ts";

export const MINT_HOST = process.env.MINT_HOST || "https://appos.assistant-ui.workers.dev";
/** The biggest build signed in one request: the cloud's MAX_DEPLOY_BYTES (workers/cloud/mint-core.ts). */
const WHOLE_MAX = 30 * 1024 * 1024;
/** Parts sent at once. */
const AT_ONCE = 4;

/** Mint couldn't be asked: the network, or a 5xx. What `pnpm app publish` falls back to the local key for. */
export class MintUnreachable extends Error {}
/** Mint answered no: not signed in, no key for the app, a build that wouldn't run. */
export class MintRefused extends Error {
  readonly status: number;
  /** Mint's code for it ("not-held": Mint holds no key for the app you may sign with), when Mint gave one. */
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface MintSigned {
  swbn: Uint8Array;
  did: string;
  /** The .wbn's SHA-512, hex. */
  hash: string;
  /** at=&sig=: what the App Store upload takes (scripts/app-store.mjs upload). */
  proof: string;
}

/**
 * The sign-in's headers for one request: MINT_TOKEN's as a bearer to MINT_HOST alone (whoever calls, the token goes to no
 * other host), else this machine's device login for `host` (throws SignedOut).
 */
export async function mintHeaders(host: string, method: string, url: string): Promise<Record<string, string>> {
  if (process.env.MINT_TOKEN && new URL(url).origin === new URL(MINT_HOST).origin) return { authorization: `Bearer ${process.env.MINT_TOKEN}` };
  return deviceHeaders(host, method, url);
}

async function send(host: string, path: string, init: RequestInit): Promise<Response> {
  const url = `${host}/api/cloud/cli/mint/${path}`;
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(await mintHeaders(host, init.method ?? "GET", url))) headers.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e) {
    throw new MintUnreachable(`Mint can't be reached (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (res.status >= 500) throw new MintUnreachable(`Mint answered ${res.status}.`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new MintRefused(body?.message ?? `Mint answered ${res.status}.`, res.status, body?.error);
  }
  return res;
}

/** Signs `bytes` (a .wbn, or a .swbn's contents) as the app its manifest names, with the key Mint holds for it. */
export async function signWithMint(bytes: Uint8Array, host = MINT_HOST): Promise<MintSigned> {
  const wbn = innerBundle(bytes);
  if (wbn.length <= WHOLE_MAX) {
    const res = await send(host, "sign", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: wbn as BodyInit });
    const h = res.headers;
    return { swbn: new Uint8Array(await res.arrayBuffer()), did: h.get("x-appos-did")!, hash: h.get("x-appos-bundle-hash")!, proof: h.get("x-appos-upload-proof")! };
  }
  const did = readManifest(wbn).did;
  if (!did) throw new MintRefused("The bundle's manifest names no app (appos.did): Mint signs as the app its manifest names.", 400);
  const list = await buildFileList(wbn, await sha512(wbn));
  const q = `did=${encodeURIComponent(did)}`;
  const begun = (await (await send(host, `sign-parts?${q}&size=${wbn.length}`, { method: "POST", body: encodeCbor(list) as BodyInit })).json()) as { id: string; partBytes: number; parts: number };
  const etags: string[] = [];
  for (let i = 0; i < begun.parts; i += AT_ONCE) {
    const batch = Array.from({ length: Math.min(AT_ONCE, begun.parts - i) }, (_, j) => i + j);
    etags.push(
      ...(await Promise.all(
        batch.map(async (n) => {
          const part = wbn.subarray(n * begun.partBytes, Math.min(wbn.length, (n + 1) * begun.partBytes));
          const res = await send(host, `sign-parts?${q}&id=${begun.id}&part=${n + 1}`, { method: "PUT", body: part as BodyInit });
          return ((await res.json()) as { etag: string }).etag;
        }),
      )),
    );
  }
  const end = (await (await send(host, `sign-parts?${q}&id=${begun.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ etags }) })).json()) as {
    did: string;
    block: string;
    hash: string;
    proof: string;
  };
  const block = fromBase64(end.block);
  const swbn = new Uint8Array(block.length + wbn.length);
  swbn.set(block);
  swbn.set(wbn, block.length);
  return { swbn, did: end.did, hash: end.hash, proof: end.proof };
}

/**
 * Signs a server secrets upload's payload (workers/cloud/secrets.ts: the values' digest, never the values) as the app it names, with the key the Mint at `host` holds for it: base64url. `host` is the caller's to name.
 */
export async function signSecretsWithMint(payload: Uint8Array, host: string): Promise<string> {
  const res = await send(host, "sign-secrets", { method: "POST", headers: { "content-type": "application/json" }, body: payload as BodyInit });
  return ((await res.json()) as { sig: string }).sig;
}
