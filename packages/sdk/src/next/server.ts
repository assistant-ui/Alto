// `next/server` for route handlers built for Alto: NextRequest and
// NextResponse over the web's Request and Response, which is all they add
// for a route handler. Middleware-only parts (next(), rewrite()) throw.
import { Cookies } from "./request.ts";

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

/** Runs `task` after the response, as Next's `after()` does. */
export function after(task: Promise<unknown> | (() => unknown)): void {
  void Promise.resolve()
    .then(() => (typeof task === "function" ? task() : task))
    .catch((error) => console.error(error));
}
