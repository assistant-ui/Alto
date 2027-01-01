// This browser's key for starting agents, and what it signs. A computer starts an agent only when a device its
// person added there signed the start, or once that person said yes to it on the computer itself (harness-sdk's
// harness-launcher), so what passes the start on can't make or change one. The key is the shell's own (shellKey), one per person
// and browser, and can't be read out; no app gets it. An app has a start signed only through Alto's start sheet, and its person's words
// for a file of its own. The host knows it by its code, which the person types there.
//
// Signed (@statewire/signature, event `session.start`): the session's id, made here, the provider, the folder, the
// first message, the model and the effort, for that one host. The session's name isn't. What the person sends the agent later
// is signed too, each word by itself (agents/sessions/agent-commands.ts).
// So a host runs no start, unasked, that no browser of its person's made. That isn't proof against the cloud,
// which serves this page: one taken over could have it sign. A host asks its person, unless the browser is on its list
// and the folder allowed: that it runs unasked. Nor does this signature cover what the files an agent opens say: that reaches it through the cloud.
import { limited } from "../../platform/cloud/answer-limit";
import { formatCode, pairingCode, sign, signedBytes } from "@statewire/signature";
import type { HostResume, HostStart } from "../../../../cloud/agents/sessions/protocol";
import { randomId } from "../../../../cloud/b64";
import { loadAccount } from "../session";
import { keepShellPasskey, shellKey, shellPasskey, type ShellPasskey } from "../../platform/storage/kept";
import { newPasskey, passkeySign } from "./passkey";
import { toBase64Url } from "../../../../../packages/app-bundle/src/swbn/keys";
import { cloudWord } from "../../runtime/live-workers/hosts";
import { ShellError } from "../../platform/telemetry/shell-error";

const personNow = async (): Promise<string> => {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new Error(`Sign in to ${cloudWord()} first.`);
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
// passkey check, which says the same two formulas). The system's sheet names neither the folder nor the words, so nothing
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
  const body = JSON.stringify({ key: await publicKeyOf(await deviceKey()), ...(passkey ? { passkey: passkey.key } : {}) });
  const res = await limited("closing", () => new Error("No answer."), () => fetch("/api/cloud/agents/devices", { method: "POST", headers: { "content-type": "application/json" }, body })).catch(() => undefined);
  if (!res?.ok) throw new Error("Alto couldn't tell the host of this browser. Try again.");
}

/** Makes the passkey this browser confirms starts with, right at a press. Rejects when the device can't, or the person doesn't. */
export async function makePasskey(): Promise<ThisDevice> {
  const user = await personNow();
  const passkey = await newPasskey("Starting agents");
  if (!passkey) throw new Error("Nothing was set up. This device needs Face ID, Touch ID or a password of its own, and Safari needs iCloud Keychain. Try again, or go on without.");
  await keepShellPasskey(user, passkey);
  return deviceWith(await publicKeyOf(await deviceKey()), passkey);
}

/** The start wasn't confirmed here, whatever the reason: nothing was sent, and the computer can ask instead (startOnHost's `asksThere`). */
export class NotConfirmed extends ShellError {}

async function confirmStart(browserKey: string, signed: Uint8Array<ArrayBuffer>): Promise<unknown> {
  const passkey = await shellPasskey(await personNow());
  const challenge = await hashOf(["alto start 1", browserKey, toBase64Url(await sha256(signed))]);
  const got = passkey && (await passkeySign([passkey.id], challenge));
  if (!got) throw new NotConfirmed("This start wasn't confirmed, so nothing was sent.");
  return { kind: "passkey", authenticatorData: got.authenticatorData, clientDataJSON: got.clientDataJSON, sig: got.signature };
}

/** A start for `host`, signed, and `confirmed` by the person on this device: the new session's id, and what POST /agents takes with it. */
export async function signStart(host: string, start: HostStart, confirmed: boolean): Promise<{ id: string; signature: unknown; confirmation?: unknown }> {
  const id = `as_${randomId(16)}`;
  // `aud` is a name the host writes the same, whichever address Alto is open at: nothing is fetched there.
  const data = { id, ...start };
  const signature = await sign(await deviceKey(), { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: "session.start", to: { host }, data });
  return { id, signature, ...(confirmed ? { confirmation: await confirmStart(signature.key, signedBytes(signature, data)) } : {}) };
}

/**
 * The same for an agent that goes on in a conversation that ended on `host`: what the person wrote and picked, in which
 * conversation, and when that ended as they were shown it. Signed as they press for it in Alto's own sheet. `session`: the one
 * it goes on in; none: a new one.
 */
export async function signResume(host: string, resume: HostResume, confirmed: boolean, session?: string): Promise<{ id: string; signature: unknown; confirmation?: unknown }> {
  const id = session ?? `as_${randomId(16)}`;
  const data = { id, ...resume };
  const signature = await sign(await deviceKey(), { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: "session.resume", to: { host }, data });
  return { id, signature, ...(confirmed ? { confirmation: await confirmStart(signature.key, signedBytes(signature, data)) } : {}) };
}

/** The person's word that `conversation`, which has ended, leaves what a chat app reads on `host`: signed as they press for it. */
export const signHide = async (host: string, conversation: string): Promise<unknown> =>
  sign(await deviceKey(), { aud: `https://alto-os.com/agentbase/hosts/${host}`, event: "conversation.hide", to: { host, conversation }, data: {} });
