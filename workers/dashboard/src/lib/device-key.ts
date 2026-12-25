// This browser's key for starting agents, and what it signs. A computer starts an agent only when a device its
// person added there signed the start, or once that person said yes to it on the computer itself (a host that `asksNew`:
// harness-sdk packages/harness-launcher/harness-launcher/src/admit.ts; one without refuses it, its
// packages/agentbase/agentbase/src/devices.ts), so what passes the start on can't make or change one. The key is the shell's own (kept.ts shellKey), one per person
// and browser, and can't be read out; no app gets it. An app has a start signed only through Alto's start sheet, and its person's words
// for a file of its own (sign-words.ts). The host knows it by its code, which the person types there.
//
// Signed (@statewire/signature, event `session.start`): the session's id, made here, the provider, the folder, the
// first message, the model and the effort, for that one host. What opens in the session, its name and later messages aren't.
// So a host that asks for this runs no start, unasked, that no browser of its person's made. That isn't proof against the cloud,
// which serves this page: one taken over could have it sign. A host that asks its person
// (`confirms`) can stop that one, unless the browser is on its list and the folder allowed: that it runs unasked. One without
// `confirms` has no question, and runs every start whose signature checks out. Nor does
// this signature cover an agent that runs: what its files say reaches it through the cloud unsigned, and so does what the
// person writes to it in an app that doesn't have their words signed. A start with no first message is signed as such, and that agent hears everything it is told that way.
import { formatCode, pairingCode, sign, signedBytes } from "@statewire/signature";
import type { HostStart } from "../../../cloud/agent-sessions";
import { randomId } from "../../../cloud/b64";
import { altoDesktop } from "./alto-desktop";
import { loadAccount } from "./cloud";
import { keepShellPasskey, shellKey, shellPasskey, type ShellPasskey } from "./kept";
import { fromBase64, toBase64Url } from "./swbn/keys";

const personNow = async (): Promise<string> => {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new Error("Sign in to Alto first.");
  return account.user.id;
};

/** The shell's own key, for the person signed in. */
export async function deviceKey(): Promise<CryptoKeyPair> {
  return shellKey(await personNow()).catch(() => {
    throw new Error("This browser can't keep the key Alto signs with. Allow Alto to store data here, or use another browser.");
  });
}

const publicKeyOf = async (pair: CryptoKeyPair) => toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));

/** This browser's code, as a host lists it (`kid`) and as people read it (`shown`), and its whole public key. */
export async function deviceCode(): Promise<{ kid: string; shown: string; key: string }> {
  const key = await publicKeyOf(await deviceKey());
  const kid = await pairingCode(key);
  return { kid, shown: formatCode(kid), key };
}

// The confirmation: each start is confirmed by its person on this device, with Face ID, Touch ID or the device's password,
// by a passkey of Alto's page that signs a hash of what this browser signed. The host checks both (harness-launcher's
// passkey.ts, which says the same two formulas). The system's sheet names neither the folder nor the words, so nothing
// else here ever asks for this passkey: whoever sees that sheet has just pressed Start.
const sha256 = async (data: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));
const hashOf = (words: readonly string[]) => sha256(new TextEncoder().encode(JSON.stringify(words)));
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The code of this browser with its passkey: 80 bits over both keys, 16 characters. The host's list names it so. */
async function passkeyCode(browserKey: string, passkey: string): Promise<string> {
  let bits = (await hashOf(["alto device 2", browserKey, passkey])).slice(0, 10).reduce((all, byte) => (all << 8n) | BigInt(byte), 0n);
  let code = "";
  for (let n = 0; n < 16; n++, bits >>= 5n) code = CROCKFORD[Number(bits & 31n)] + code;
  return code;
}

/** This browser as a host adds it: its own code (`kid`), and once it has a passkey, the code of both, which is the one to type. */
export interface ThisDevice {
  kid: string;
  shown: string;
  code?: string;
}
const deviceWith = async (browserKey: string, passkey: ShellPasskey | undefined): Promise<ThisDevice> => {
  const kid = await pairingCode(browserKey);
  const code = passkey && (await passkeyCode(browserKey, passkey.key));
  return { kid, shown: formatCode(code ?? kid), ...(code ? { code } : {}) };
};
export async function thisDevice(): Promise<ThisDevice> {
  const user = await personNow();
  return deviceWith(await publicKeyOf(await deviceKey()), await shellPasskey(user));
}

/** Tells the person's computers of this browser and its passkey, so that the code typed there finds them. */
export async function tellHosts(): Promise<void> {
  const user = await personNow();
  const passkey = await shellPasskey(user);
  const res = await fetch("/api/cloud/agents/devices", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: await publicKeyOf(await deviceKey()), ...(passkey ? { passkey: passkey.key } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error("Alto couldn't tell your computer of this browser. Try again.");
}

const bytesOf = (text: string) => new Uint8Array(fromBase64(text));
/**
 * Whether to offer the set-up here. Not in Alto's own window on a Mac: Electron has no Touch ID there without rights the
 * app doesn't have. Everywhere else it is tried: a browser that says it has none of its own may still have a phone or a
 * password manager to do it, and an iPhone was seen to say so with Face ID on.
 */
export const maySetUp = async (): Promise<boolean> =>
  typeof PublicKeyCredential === "function" && (!altoDesktop() || (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false)));
const RAW_P256 = 65;
const CONFIRM_MS = 2 * 60_000;

/** Makes the passkey this browser confirms starts with, right at a press. Rejects when the device can't, or the person doesn't. */
export async function makePasskey(): Promise<ThisDevice> {
  const user = await personNow();
  const made = (await navigator.credentials
    .create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Alto", id: location.hostname },
        // a new one each time: one of the same person's would take the place of the one another device of theirs uses
        user: { id: crypto.getRandomValues(new Uint8Array(32)), name: "Starting agents", displayName: "Starting agents" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
        attestation: "none",
        timeout: CONFIRM_MS,
      },
    })
    .catch(() => null)) as PublicKeyCredential | null;
  // P-256 alone was asked for: its key ends in the raw point
  const spki = made && (made.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki || spki.byteLength <= RAW_P256) throw new Error("Nothing was set up. This device needs Face ID, Touch ID or a password of its own, and Safari needs iCloud Keychain. Try again, or go on without.");
  const passkey = { id: toBase64Url(new Uint8Array(made.rawId)), key: toBase64Url(new Uint8Array(spki.slice(-RAW_P256))) };
  await keepShellPasskey(user, passkey);
  return deviceWith(await publicKeyOf(await deviceKey()), passkey);
}

/** The start wasn't confirmed here, whatever the reason: nothing was sent, and the computer can ask instead (startOnHost's `asksThere`). */
export class NotConfirmed extends Error {}

async function confirmStart(browserKey: string, signed: Uint8Array<ArrayBuffer>): Promise<unknown> {
  const passkey = await shellPasskey(await personNow());
  const challenge = await hashOf(["alto start 1", browserKey, toBase64Url(await sha256(signed))]);
  const got =
    passkey &&
    ((await navigator.credentials
      .get({ publicKey: { challenge, rpId: location.hostname, allowCredentials: [{ type: "public-key", id: bytesOf(passkey.id) }], userVerification: "required", timeout: CONFIRM_MS } })
      .catch(() => null)) as PublicKeyCredential | null);
  if (!got) throw new NotConfirmed("This start wasn't confirmed, so nothing was sent.");
  const { authenticatorData, clientDataJSON, signature } = got.response as AuthenticatorAssertionResponse;
  const text = (part: ArrayBuffer) => toBase64Url(new Uint8Array(part));
  return { kind: "passkey", authenticatorData: text(authenticatorData), clientDataJSON: text(clientDataJSON), sig: text(signature) };
}

/** A start for `host`, signed, and `confirmed` by the person on this device: the new session's id, and what POST /agents takes with it. */
export async function signStart(host: string, start: HostStart, confirmed: boolean): Promise<{ id: string; signature: unknown; confirmation?: unknown }> {
  const id = `as_${randomId(16)}`;
  // `aud` is a name the host writes the same (devices.ts), whichever address Alto is open at: nothing is fetched there.
  const data = { id, ...start };
  const signature = await sign(await deviceKey(), { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: "session.start", to: { host }, data });
  return { id, signature, ...(confirmed ? { confirmation: await confirmStart(signature.key, signedBytes(signature, data)) } : {}) };
}
