// Which addresses count as the web's: https, or http on this machine (a local shell, host or provider in development).
// One rule for the relay (workers/relay), the host's DBAT routes (workers/dashboard/dbat.ts) and appos-client's DBAT.

/** A host on this machine. */
export const loopback = (host: string): boolean => host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

/** https, or http on this machine. */
export const webProtocol = (u: URL): boolean => u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname));

/** An origin a browser names (https, or http on this machine), and nothing more; undefined otherwise. */
export function webOrigin(v: unknown, max = 300): string | undefined {
  if (typeof v !== "string" || v.length > max) return undefined;
  try {
    const u = new URL(v);
    return u.origin === v && webProtocol(u) ? v : undefined;
  } catch {
    return undefined;
  }
}
