// Talking to the local cloud stack the way the dashboard and app frames do.
import { appOrigin, DASHBOARD, MOCK } from "./apps";

export async function auiToken(sub: string, extra: Record<string, string> = {}): Promise<string> {
  return (await fetch(`${MOCK}/__control/token?${new URLSearchParams({ sub, ...extra })}`)).text();
}

/**
 * A CLI signed in by device login: it holds an accounts access token, trades
 * it for an app token at /api/cloud/cli/token, and calls the LiveWorker's routes
 * with it. Never an Origin header, never a cookie, no bundle.
 */
export class Cli {
  constructor(readonly token: string) {}
  static async tokenResponse(accessToken: string, did: string, headers: Record<string, string> = {}) {
    return fetch(`${DASHBOARD}/api/cloud/cli/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ app: did }),
    });
  }
  static async as(sub: string, did: string, extra: Record<string, string> = {}) {
    const res = await Cli.tokenResponse(await auiToken(sub, extra), did);
    if (!res.ok) throw new Error(`cli token: ${res.status} ${await res.text()}`);
    return new Cli(((await res.json()) as { token: string }).token);
  }
  fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.token}`);
    return fetch(`${DASHBOARD}/api/cloud/app/v1${path}`, { ...init, headers });
  }
  async json(path: string, init: RequestInit = {}) {
    const res = await this.fetch(path, init);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }
  /** A LiveWorker's CLI URL: one URL that names the app and the LiveWorker; its routes sit under it. */
  static liveWorkerUrl(did: string, liveWorker: string) {
    return `${DASHBOARD}/api/cloud/cli/app/${encodeURIComponent(did)}${liveWorker}`;
  }
}

/** The dashboard, signed in as `sub` (aui-auth's localhost cookie). */
export class Shell {
  constructor(private readonly cookie: string | null) {}
  static async as(sub: string, extra: Record<string, string> = {}) {
    return new Shell(`aui-appos-test.at=${await auiToken(sub, extra)}`);
  }
  static anonymous() {
    return new Shell(null);
  }
  fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set("cookie", this.cookie);
    headers.set("origin", DASHBOARD);
    return fetch(`${DASHBOARD}${path}`, { ...init, headers });
  }
  async upload(did: string, swbn: Uint8Array) {
    return this.fetch(`/api/cloud/bundles/${encodeURIComponent(did)}`, { method: "POST", body: swbn as BodyInit });
  }
  async appToken(did: string): Promise<string> {
    const res = await this.fetch("/api/cloud/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app: did }),
    });
    if (!res.ok) throw new Error(`token: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { token: string }).token;
  }
}

/**
 * An app's backend handle as the shell relays it: /api/cloud/app/v1/* on the
 * dashboard, with the app's token and the build it runs. `from` sends
 * another Origin header (an app frame, another site).
 */
export class Frame {
  constructor(
    readonly origin: string,
    readonly token: string,
    readonly version: string,
    readonly hash: string,
    readonly build?: number,
  ) {}

  static async open(shell: Shell, app: { did: string; swbn: Uint8Array; hash: string }, version: string, build?: number) {
    const up = await shell.upload(app.did, app.swbn);
    if (!up.ok) throw new Error(`upload: ${up.status} ${await up.text()}`);
    return new Frame(await appOrigin(app.did), await shell.appToken(app.did), version, app.hash, build);
  }

  fetch(path: string, init: RequestInit & { from?: string; token?: string } = {}) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${init.token ?? this.token}`);
    headers.set("origin", init.from ?? DASHBOARD);
    headers.set("x-appos-client-version", encodeURIComponent(this.version));
    if (this.build !== undefined) headers.set("x-appos-client-build", String(this.build));
    headers.set("x-appos-client-hash", this.hash);
    return fetch(`${DASHBOARD}/api/cloud/app/v1${path}`, { ...init, headers });
  }

  async rpc<T = unknown>(base: string, method: string, ...args: unknown[]): Promise<{ status: number; result?: T; error?: string; body: any }> {
    const res = await this.fetch(`${base}/_rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args }),
    });
    const body = (await res.json()) as any;
    return { status: res.status, result: body.result, error: body.error, body };
  }

  async json(path: string, init: RequestInit = {}) {
    const res = await this.fetch(path, init);
    return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as any };
  }

  /** A new LiveWorker of `name` owned by this frame's user, in the cloud: its handle path, /actor/<id>. */
  async liveWorker(name = "Probe"): Promise<string> {
    const r = await this.json(`/actors/${name}`, { method: "POST" });
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.body)}`);
    return `/actor/${r.body.id as string}`;
  }

  withBuild(version: string, hash: string, build?: number) {
    return new Frame(this.origin, this.token, version, hash, build);
  }
}

export async function mockRoute(url: string, body: unknown, contentType = "application/json") {
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body));
  await fetch(`${MOCK}/__control/route`, {
    method: "POST",
    body: JSON.stringify({ url, contentType, body: Buffer.from(bytes).toString("base64") }),
  });
}

export async function mockHits(): Promise<Record<string, number>> {
  return (await fetch(`${MOCK}/__control/hits`)).json() as Promise<Record<string, number>>;
}
