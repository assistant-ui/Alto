// Signing a build through Mint from the machine that has it (mintSign, mintSignParts): `mint sign`
// and `pnpm app publish`. And a server secrets upload's payload (mintSignSecrets):
// `alto secrets` without --key. A build up to WHOLE_MAX goes in one request and comes
// back signed. A bigger one goes in parts, unsigned, 16 MB at a time; Mint checks every file against its hash, signs
// the build hash and answers the signature, which goes in the bundle here (withSignatures). Either way the answer carries the App Store upload's proof for it (5 minutes).
//
// The sign-in is the Alto CLI's device login (deviceHeaders), or MINT_TOKEN, an accounts access
// token (a CI job's).
import { AccountsRequestError } from "aui-auth";
import { deviceHeaders } from "../src/auth.ts";
import { fetchMessage, saidLine } from "../src/printable.ts";
import { ownSite } from "../src/site.ts";
import { innerBundle, toAppBundle } from "../../app-bundle/src/swbn/integrity.ts";
import { withSignatures } from "../../app-bundle/src/swbn/sections.ts";
import { fromBase64 } from "../../app-bundle/src/swbn/keys.ts";
import { readManifest } from "../../app-bundle/src/swbn/manifest.ts";

/** Alto's Mint, or another Alto's (MINT_HOST): an origin. Another that can't be one ends the command here, on a line that doesn't quote it. */
export const MINT_HOST = process.env.MINT_HOST ? originOf(process.env.MINT_HOST) : ownSite();

function originOf(address: string): string {
  const url = URL.parse(address);
  if (url && /^https?:$/.test(url.protocol) && !url.username && !url.password) return url.origin;
  console.error("MINT_HOST isn't an address Mint can be asked at. Set it to an http or https address with no user name or password in it, such as https://alto-os.com.");
  process.exit(2);
}

/** The biggest build signed in one request: the cloud's MAX_DEPLOY_BYTES. */
const WHOLE_MAX = 30 * 1024 * 1024;
/** Parts sent at once. */
const AT_ONCE = 4;

/** Mint couldn't be asked, or couldn't say: the network, a 5xx, a sign-in that couldn't be renewed, or a MINT_TOKEN that isn't a token. */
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
  /** at=&sig=: what the App Store upload takes (upload). */
  proof: string;
}

/**
 * The sign-in's headers for one request: MINT_TOKEN's as a bearer to MINT_HOST alone (whoever calls, the token goes to no
 * other host), else this machine's device login for `host` (throws SignedOut; MintUnreachable for a renewal that failed
 * with the login still good, or a MINT_TOKEN that can't be a header, which the error never quotes).
 */
export async function mintHeaders(host: string, method: string, url: string): Promise<Record<string, string>> {
  if (process.env.MINT_TOKEN && new URL(url).origin === MINT_HOST) {
    // A secret read from a file often ends in a line break.
    const token = process.env.MINT_TOKEN.trim();
    if (!/^[\x21-\x7e]+$/.test(token)) throw new MintUnreachable("MINT_TOKEN isn't a token: it's blank, or has a space, a line break or a non-ASCII character in it. The request wasn't sent.");
    return { authorization: `Bearer ${token}` };
  }
  // What the server itself answered last: a renewal's 4xx that keeps the login reaches us as a 503 (guardRefresh).
  let answered: number | undefined;
  const seen: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    answered = res.status;
    return res;
  };
  try {
    return await deviceHeaders(host, method, url, seen);
  } catch (e) {
    // The status alone, not the provider's words for it.
    let why: string;
    if (e instanceof AccountsRequestError) why = `it answered ${answered ?? e.status}`;
    else if (e instanceof TypeError && e.message === "fetch failed") why = saidLine(fetchMessage(e), 100);
    else if (e instanceof TypeError && e.message === "terminated") why = "connection closed during the reply";
    else if (e instanceof DOMException && e.name === "TimeoutError") why = "timed out";
    else throw e;
    // The caller sends its request only once it has these headers.
    throw new MintUnreachable(`Alto didn't renew your sign-in (${why}). The request wasn't sent. It's safe to run it again.`);
  }
}

async function send(host: string, path: string, init: RequestInit): Promise<Response> {
  const url = `${host}/api/cloud/cli/mint/${path}`;
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(await mintHeaders(host, init.method ?? "GET", url))) headers.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e) {
    throw new MintUnreachable(`Mint can't be reached (${fetchMessage(e)}).`);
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
 * Signs a server secrets upload's payload (the values' digest, never the values) as the app it names, with the key the Mint at `host` holds for it: base64url. `host` is the caller's to name.
 */
export async function signSecretsWithMint(payload: Uint8Array, host: string): Promise<string> {
  const res = await send(host, "sign-secrets", { method: "POST", headers: { "content-type": "application/json" }, body: payload as BodyInit });
  return ((await res.json()) as { sig: string }).sig;
}
