// `next/server` for route handlers built for Alto: what Next's NextRequest
// and NextResponse add to the web's Request and Response (nextUrl, cookies,
// json(), redirect()) and the functions beside them. Each answers as Next's
// does in a route handler, or says where it doesn't. Next's own two classes
// would add 27 KB to every app's server module. userAgent() isn't here: it
// needs an 18 KB parser, so the adapter takes it from the app's own Next
// (nextShims). Middleware-only parts (next(), rewrite()) throw.
import { Cookies, pairsOf, responseOver } from "./request.ts";

/** A request's cookies. A change goes into its Cookie header too, for a handler that sends its headers on. */
class RequestCookies extends Cookies {
  readonly #headers: Headers;
  constructor(headers: Headers) {
    super(headers.get("cookie"));
    this.#headers = headers;
  }
  override set(...cookie: Parameters<Cookies["set"]>): this {
    super.set(...cookie);
    this.#headers.set("cookie", this.toString());
    return this;
  }
  /** Whether each was there. */
  override delete(names: string | string[]): boolean | boolean[] {
    const drop = (name: string) => this.has(name) && !!super.delete(name);
    const dropped = Array.isArray(names) ? names.map(drop) : drop(names);
    this.#headers.set("cookie", this.toString());
    return dropped;
  }
  clear(): this {
    this.delete([...this].map(([name]) => name));
    return this;
  }
}

/** An answer's cookie, as set() takes it and get() gives it. */
interface Cookie {
  name: string;
  value?: string;
  path?: string | null;
  expires?: Date | number;
  maxAge?: number;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: boolean | string;
  partitioned?: boolean;
  priority?: string;
}
type Named = string | { name: string };

const nameOf = (cookie: Named) => (typeof cookie === "string" ? cookie : cookie.name);

/** A Set-Cookie header's cookie, without what is empty or 0 in it, as Next reads one. */
function parse(header: string): Cookie {
  const [[name, value] = [], ...attributes] = pairsOf(header);
  const said = Object.fromEntries(attributes.map(([k, v]) => [k.toLowerCase().replace(/-/g, ""), v]));
  const oneOf = (known: string[], v = "") => known.find((k) => k === v.toLowerCase());
  const cookie = {
    name,
    value,
    path: said.path,
    expires: said.expires && new Date(said.expires),
    maxAge: Number(said.maxage),
    domain: said.domain,
    secure: !!said.secure,
    httpOnly: !!said.httponly,
    sameSite: oneOf(["strict", "lax", "none"], said.samesite),
    partitioned: !!said.partitioned,
    priority: oneOf(["low", "medium", "high"], said.priority),
  };
  return Object.fromEntries(Object.entries(cookie).filter(([, v]) => v)) as unknown as Cookie;
}

function serialize({ name, value, path, expires, maxAge, domain, secure, httpOnly, sameSite, partitioned, priority }: Cookie): string {
  return [
    `${name}=${encodeURIComponent(value ?? "")}`,
    path && `Path=${path}`,
    expires && `Expires=${(expires as Date).toUTCString()}`,
    typeof maxAge === "number" && `Max-Age=${maxAge}`,
    domain && `Domain=${domain}`,
    secure && "Secure",
    httpOnly && "HttpOnly",
    sameSite && `SameSite=${sameSite}`,
    partitioned && "Partitioned",
    priority && `Priority=${priority}`,
  ].filter(Boolean).join("; ");
}

/**
 * The cookies an answer sets, each a Set-Cookie header of it. They are kept here too: a browser takes no such header
 * from a script, and a handler must still find what it set.
 */
class ResponseCookies {
  readonly #jar = new Map<string, Cookie>();
  readonly #headers: Headers;
  constructor(headers: Headers) {
    this.#headers = headers;
    for (const cookie of headers.getSetCookie().map(parse)) if (cookie.name) this.#jar.set(cookie.name, cookie);
  }
  get(cookie: Named): Cookie | undefined {
    return this.#jar.get(nameOf(cookie));
  }
  getAll(cookie?: Named): Cookie[] {
    const all = [...this.#jar.values()];
    return cookie === undefined ? all : all.filter((c) => c.name === nameOf(cookie));
  }
  has(name: string): boolean {
    return this.#jar.has(name);
  }
  set(...[given, value, options]: [name: string, value?: string, options?: Partial<Cookie>] | [cookie: Cookie]): this {
    const cookie: Cookie = typeof given === "string" ? { name: given, value, ...options } : { ...given };
    if (typeof cookie.expires === "number") cookie.expires = new Date(cookie.expires);
    if (cookie.maxAge) cookie.expires = new Date(Date.now() + cookie.maxAge * 1000);
    cookie.path ??= "/";
    this.#jar.set(cookie.name, cookie);
    this.#headers.delete("set-cookie");
    for (const c of this.#jar.values()) this.#headers.append("set-cookie", serialize(c));
    return this;
  }
  delete(cookie: Named): this {
    return this.set({ ...(typeof cookie === "string" ? { name: cookie } : cookie), value: "", expires: new Date(0) });
  }
  toString(): string {
    return [...this.#jar.values()].map(serialize).join("; ");
  }
}

/**
 * What Next adds to a URL, as it answers in an app without a basePath and i18n. The address stays as it was given: Next's
 * makes 127.0.0.1 localhost, another origin to a page, and drops a user and the slash at a path's end.
 */
class NextURL extends URL {
  basePath = "";
  locale = "";
  clone(): NextURL {
    return new NextURL(this);
  }
}

export class NextRequest extends Request {
  readonly nextUrl = new NextURL(this.url);
  readonly cookies = new RequestCookies(this.headers);
  constructor(input: RequestInfo | URL, init?: RequestInit & { duplex?: string }) {
    // Node and Chrome refuse a streamed body without it, and Next adds it.
    if (init?.body) init.duplex ??= "half";
    super(input, init);
  }
}

function unsupported(what: string): never {
  throw new Error(`NextResponse.${what}() is middleware-only, and Alto doesn't run middleware yet.`);
}

export class NextResponse extends Response {
  readonly cookies = new ResponseCookies(this.headers);
  static override json(body: unknown, init?: ResponseInit): NextResponse {
    const response = Response.json(body, init);
    return new NextResponse(response.body, response);
  }
  static override redirect(url: string | URL, init?: number | ResponseInit): NextResponse {
    const given = typeof init === "number" ? { status: init } : init;
    const status = given?.status ?? 307;
    if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError(`NextResponse.redirect() can't answer ${status}: use 301, 302, 303, 307 or 308.`);
    if (!URL.canParse(url)) throw new TypeError(`NextResponse.redirect() needs an absolute URL, not "${url}": use new URL("${url}", request.url).`);
    const headers = new Headers(given?.headers);
    headers.set("location", new URL(url).href);
    return new NextResponse(null, { ...given, status, headers });
  }
  static next(): never {
    return unsupported("next");
  }
  static rewrite(): never {
    return unsupported("rewrite");
  }
}

/** The runtime's own, as Next's is. */
export const URLPattern = globalThis.URLPattern;

/** Resolves at once: in Alto a handler only runs for a request. */
export async function connection(): Promise<void> {}

/** Next keeps the name, to say where it went. */
export function ImageResponse(): never {
  throw new Error("ImageResponse is in next/og, not in next/server.");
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
