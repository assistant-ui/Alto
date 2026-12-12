/**
 * An answer app code wrote, without the cookies it set. Apps answer at appOS's own origin (the shell's page relays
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
