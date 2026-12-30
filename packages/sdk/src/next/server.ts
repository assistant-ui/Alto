// `next/server` for route handlers built for Alto: NextRequest and
// NextResponse over the web's Request and Response, which is all they add
// for a route handler. Middleware-only parts (next(), rewrite()) throw.
import { Cookies, responseOver } from "./request.ts";

export class NextRequest extends Request {
  get nextUrl(): URL {
    return new URL(this.url);
  }
  #cookies?: Cookies;
  get cookies(): Cookies {
    return (this.#cookies ??= new Cookies(this.headers.get("cookie")));
  }
}

function unsupported(what: string): never {
  throw new Error(`NextResponse.${what}() is middleware-only, and Alto doesn't run middleware yet.`);
}

export class NextResponse extends Response {
  static override json(body: unknown, init?: ResponseInit): NextResponse {
    return Response.json(body, init) as NextResponse;
  }
  static override redirect(url: string | URL, init?: number | ResponseInit): NextResponse {
    const status = typeof init === "number" ? init : (init?.status ?? 307);
    return new NextResponse(null, { status, headers: { location: String(url) } });
  }
  static next(): never {
    return unsupported("next");
  }
  static rewrite(): never {
    return unsupported("rewrite");
  }
}

/** What Next asks a platform for (its `@next/request-context`). The Alto cloud gives it to an app's server; a page has none. */
const platform = (globalThis as { [key: symbol]: { get(): { waitUntil(work: Promise<unknown>): void } } | undefined })[Symbol.for("@next/request-context")];

/**
 * Runs `task` without holding up the response. In the cloud a function starts once the response is over, as in Next, or
 * once the handler has returned if the response names its Content-Length. One given to after() later than that (in the
 * handler's stream, or in other after() work) starts at once. The request is kept for the work after its response is
 * over or its handler threw, as long as the platform allows. In a page a function starts at once, and the work runs on
 * while the page is open.
 */
export function after(task: Promise<unknown> | (() => unknown)): void {
  const work = (typeof task === "function" ? (responseOver() ?? Promise.resolve()).then(task) : Promise.resolve(task)).catch((error) => console.error(error));
  platform?.get().waitUntil(work);
}
