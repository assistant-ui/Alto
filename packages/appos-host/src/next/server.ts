// `next/server` for route handlers built for appOS: NextRequest and
// NextResponse over the web's Request and Response, which is all they add
// for a route handler. Middleware-only parts (next(), rewrite()) throw.

export class NextRequest extends Request {
  get nextUrl(): URL {
    return new URL(this.url);
  }
  get cookies() {
    const jar = new Map<string, string>();
    for (const pair of (this.headers.get("cookie") ?? "").split(/;\s*/)) {
      const i = pair.indexOf("=");
      if (i > 0) jar.set(pair.slice(0, i), decodeURIComponent(pair.slice(i + 1)));
    }
    return {
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      has: (name: string) => jar.has(name),
    };
  }
}

function unsupported(what: string): never {
  throw new Error(`NextResponse.${what}() is middleware-only, and appOS doesn't run middleware yet.`);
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
