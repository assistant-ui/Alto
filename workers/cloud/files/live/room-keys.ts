// The capability keys of live files (workers/dashboard/src/files/livefile/protocol.ts): random base64url tokens whose
// SHA-256 the cloud keeps, offered on a WebSocket in a subprotocol.
import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys.ts";

export const randomToken = (n: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(n)));

export async function hashKey(key: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/** The key a WebSocket request offers in its subprotocols, after `prefix` (browsers can't set headers on WebSockets). */
export function keyFromProtocols(header: string | null, prefix: string): string | undefined {
  for (const p of (header ?? "").split(",").map((s) => s.trim())) {
    if (p.startsWith(prefix)) return p.slice(prefix.length);
  }
  return undefined;
}
