/**
 * The Cookie header's pairs, names as the browser stored them. A browser trims only spaces and tabs from a name and
 * checks the __Host- prefix on what is left, so a cookie's name may start or end with other whitespace (a vertical tab,
 * a form feed, a 0xA0 byte): not __Host- to the browser, but a trim() makes it one. Such a name is no cookie of ours: it
 * is left out, never trimmed. The one parser of a Cookie header on this host (altod's too).
 */
export function cookiePairs(header: string | null): [string, string][] {
  const out: [string, string][] = [];
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const name = part.slice(0, i).replace(/^[ \t]+|[ \t]+$/g, "");
    if (!name || /\s/.test(name)) continue;
    out.push([name, part.slice(i + 1).trim()]);
  }
  return out;
}

/** The first cookie named exactly `name` (cookiePairs). */
export const cookieOf = (header: string | null, name: string): string | undefined => cookiePairs(header).find(([n]) => n === name)?.[1];

/**
 * An answer app code wrote, without the cookies it set. Apps answer at Alto's own origin (the shell's page relays
 * their backends, a file's address reaches them), and a cookie set there is the shell's: one named like the sign-in's
 * would sign the person out, into another account, or into the renewal record (workers/dashboard/renewal.ts). A
 * WebSocket's 101 too: the browser stores the cookies of a handshake's answer. The socket goes along, which
 * `new Response(body, res)` would lose.
 */
export function withoutCookies(res: Response): Response {
  if (!res.headers.has("set-cookie") && !res.headers.has("set-cookie2")) return res;
  const headers = new Headers(res.headers);
  headers.delete("set-cookie");
  headers.delete("set-cookie2");
  if (res.status === 101) return new Response(null, { status: 101, headers, webSocket: res.webSocket });
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
