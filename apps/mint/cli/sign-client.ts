// Signing a build through Mint from the machine that has it (workers/cloud/apps/publishing/mint.ts mintSign, mintSignParts): `mint sign`
// (cli/mint.ts) and `pnpm app publish` (scripts/app-publish.mjs). And a server secrets upload's payload (mintSignSecrets):
// `alto secrets` without --key (packages/cli/dev/commands.mjs). A build up to WHOLE_MAX goes in one request and comes
// back signed. A bigger one goes in parts, unsigned, 16 MB at a time; Mint checks every file against its hash, signs
// the build hash and answers the signature, which goes in the bundle here (sections.ts withSignatures). Either way the answer carries the App Store upload's proof for it (5 minutes).
//
// The sign-in is the Alto CLI's device login (packages/cli/src/auth.ts), or MINT_TOKEN, an accounts access
// token (a CI job's).
import { deviceHeaders } from "../../../packages/cli/src/auth.ts";
import { innerBundle, toAppBundle } from "../../../packages/app-bundle/src/swbn/integrity.ts";
import { withSignatures } from "../../../packages/app-bundle/src/swbn/sections.ts";
import { fromBase64 } from "../../../packages/app-bundle/src/swbn/keys.ts";
import { readManifest } from "../../../packages/app-bundle/src/swbn/manifest.ts";

export const MINT_HOST = process.env.MINT_HOST || "https://appos.assistant-ui.workers.dev";
/** The biggest build signed in one request: the cloud's MAX_DEPLOY_BYTES (workers/cloud/apps/publishing/mint-core.ts). */
const WHOLE_MAX = 30 * 1024 * 1024;
/** Parts sent at once. */
const AT_ONCE = 4;

/** Mint couldn't be asked, or couldn't say: the network, or a 5xx. */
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
  bundle: Uint8Array;
  did: string;
  /** The build hash, hex. */
  hash: string;
  /** at=&sig=: what the App Store upload takes (scripts/release/app-store.mjs upload). */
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
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    if (res.status >= 500) throw new MintUnreachable(body?.message ?? `Mint answered ${res.status}.`);
    throw new MintRefused(body?.message ?? `Mint answered ${res.status}.`, res.status, body?.error);
  }
  return res;
}

/** Signs `bytes` (a .wbn, signed or not) as the app its manifest names, with the key Mint holds for it. */
export async function signWithMint(bytes: Uint8Array, host = MINT_HOST): Promise<MintSigned> {
  if (bytes.length <= WHOLE_MAX) {
    const res = await send(host, "sign", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: innerBundle(bytes) as BodyInit });
    const h = res.headers;
    return { bundle: new Uint8Array(await res.arrayBuffer()), did: h.get("x-alto-did")!, hash: h.get("x-alto-bundle-hash")!, proof: h.get("x-alto-upload-proof")! };
  }
  // In parts: the unsigned Alto bundle Mint signs, named in its manifest (Mint can't write it in parts).
  const unsigned = toAppBundle(bytes);
  const did = readManifest(unsigned).did;
  if (!did) throw new MintRefused("The bundle's manifest names no app (alto.did): Mint signs as the app its manifest names.", 400);
  const q = `did=${encodeURIComponent(did)}`;
  const begun = (await (await send(host, `sign-parts?${q}&size=${unsigned.length}`, { method: "POST" })).json()) as { id: string; partBytes: number; parts: number };
  const etags: string[] = [];
  for (let i = 0; i < begun.parts; i += AT_ONCE) {
    const batch = Array.from({ length: Math.min(AT_ONCE, begun.parts - i) }, (_, j) => i + j);
    etags.push(
      ...(await Promise.all(
        batch.map(async (n) => {
          const part = unsigned.subarray(n * begun.partBytes, Math.min(unsigned.length, (n + 1) * begun.partBytes));
          const res = await send(host, `sign-parts?${q}&id=${begun.id}&part=${n + 1}`, { method: "PUT", body: part as BodyInit });
          return ((await res.json()) as { etag: string }).etag;
        }),
      )),
    );
  }
  const end = (await (await send(host, `sign-parts?${q}&id=${begun.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ etags }) })).json()) as {
    did: string;
    signature: [string, string];
    hash: string;
    proof: string;
  };
  const bundle = withSignatures(unsigned, [[end.signature[0], fromBase64(end.signature[1])]]);
  return { bundle, did: end.did, hash: end.hash, proof: end.proof };
}

/**
 * Signs a server secrets upload's payload (workers/cloud/apps/deployment/secrets.ts: the values' digest, never the values) as the app it names, with the key the Mint at `host` holds for it: base64url. `host` is the caller's to name.
 */
export async function signSecretsWithMint(payload: Uint8Array, host: string): Promise<string> {
  const res = await send(host, "sign-secrets", { method: "POST", headers: { "content-type": "application/json" }, body: payload as BodyInit });
  return ((await res.json()) as { sig: string }).sig;
}
