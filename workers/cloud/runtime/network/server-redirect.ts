// A redirect of an app's server Worker, as its own page can read it (cloud-headers.ts SERVER_REDIRECT_HEADER).
import { SERVER_REDIRECT_HEADER } from "../../../../packages/protocol/src/cloud-headers";

/**
 * The server Worker's answer `res` to a request at `target`: a redirect with an address becomes a 200 that names both in
 * SERVER_REDIRECT_HEADER; any other goes on as it is. An address on `target`'s origin, which the cloud made up for the
 * Worker, is told as its path alone: on the page's side that is the page's own origin.
 */
export function readableRedirect(res: Response, target: URL): Response {
  const location = res.headers.get("location");
  if (![301, 302, 303, 307, 308].includes(res.status) || location === null) return res;
  const to = URL.parse(location, target);
  if (!to) return res;
  const headers = new Headers(res.headers);
  for (const name of ["location", "content-type", "content-length", "content-encoding"]) headers.delete(name);
  headers.set(SERVER_REDIRECT_HEADER, `${res.status} ${to.origin === target.origin ? to.pathname + to.search + to.hash : to.href}`);
  void res.body?.cancel().catch(() => {});
  return new Response(null, { status: 200, headers });
}
