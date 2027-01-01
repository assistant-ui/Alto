// The capability keys of live files (workers/dashboard/src/files/livefile/protocol.ts): random base64url tokens whose
// SHA-256 the cloud keeps, offered on a WebSocket in a subprotocol.
import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys.ts";

export async function hashKey(key: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/**
 * What a WebSocket request offers in its subprotocols: the key, after `prefix` (browsers can't set headers on WebSockets),
 * and the protocol beside it, which the answer names, as a browser drops a socket that answers with one its page didn't offer.
 */
export function offeredIn(header: string | null, prefix: string): { key?: string; protocol?: string } {
  const offered = (header ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return { key: offered.find((p) => p.startsWith(prefix))?.slice(prefix.length), protocol: offered.find((p) => !p.startsWith(prefix)) };
}
