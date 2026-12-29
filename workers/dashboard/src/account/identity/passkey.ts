// Passkeys of Alto's own page (WebAuthn), which sign with the person there and checked by their device: Face ID, Touch ID
// or its password. One confirms starts of agents (device-key.ts), one what an admin changes for others (pages/admin-share.tsx).
// Each has its own name on the system's sheet, and asks only right at the press it is for.
import { altoDesktop } from "../../lib/alto-desktop";
import { fromBase64, toBase64Url } from "../../../../../packages/app-bundle/src/swbn/keys";

/**
 * Whether to offer one here. Not in Alto's own window on a Mac: Electron has no Touch ID there without rights the
 * app doesn't have. Everywhere else it is tried: a browser that says it has none of its own may still have a phone or a
 * password manager to do it, and an iPhone was seen to say so with Face ID on.
 */
export const maySetUp = async (): Promise<boolean> =>
  typeof PublicKeyCredential === "function" && (!altoDesktop() || (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false)));
const RAW_P256 = 65;
const CONFIRM_MS = 2 * 60_000;

/** A new passkey called `name`: its id, and its public key (P-256, the raw point), base64url. Undefined when the device can't, or the person doesn't. */
export async function newPasskey(name: string): Promise<{ id: string; key: string } | undefined> {
  const made = (await navigator.credentials
    .create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Alto", id: location.hostname },
        // a new one each time: one of the same person's would take the place of the one another device of theirs uses
        user: { id: crypto.getRandomValues(new Uint8Array(32)), name, displayName: name },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
        attestation: "none",
        timeout: CONFIRM_MS,
      },
    })
    .catch(() => null)) as PublicKeyCredential | null;
  // P-256 alone was asked for: its key ends in the raw point
  const spki = made && (made.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki || spki.byteLength <= RAW_P256) return undefined;
  return { id: toBase64Url(new Uint8Array(made.rawId)), key: toBase64Url(new Uint8Array(spki.slice(-RAW_P256))) };
}

/** `challenge` signed by one of the passkeys `ids` name, all in base64url. Undefined when there is none here, or the person doesn't. */
export async function passkeySign(ids: string[], challenge: Uint8Array<ArrayBuffer>): Promise<{ id: string; authenticatorData: string; clientDataJSON: string; signature: string } | undefined> {
  const got = (await navigator.credentials
    .get({ publicKey: { challenge, rpId: location.hostname, allowCredentials: ids.map((id) => ({ type: "public-key", id: new Uint8Array(fromBase64(id)) })), userVerification: "required", timeout: CONFIRM_MS } })
    .catch(() => null)) as PublicKeyCredential | null;
  if (!got) return undefined;
  const { authenticatorData, clientDataJSON, signature } = got.response as AuthenticatorAssertionResponse;
  const text = (part: ArrayBuffer) => toBase64Url(new Uint8Array(part));
  return { id: text(got.rawId), authenticatorData: text(authenticatorData), clientDataJSON: text(clientDataJSON), signature: text(signature) };
}
