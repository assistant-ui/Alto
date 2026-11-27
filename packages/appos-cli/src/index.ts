// appos-cli: an app's own CLI, served by the app's fetch handler at its files' addresses (docs/cli.md). Not a platform
// feature: a library the app imports. Its LiveWorker answers three routes, reached at `<file address>/<route>`:
//
//   GET  /cli.tgz   the client (client.mjs) as an npm package named for the app's command, the address baked in
//   GET  /cli.json  { name, version, bin, address, tarball }: what the client checks for its hourly update
//   POST /cli       { argv, cwd } → application/x-ndjson: {"out": line} | {"err": line} … then {"exit": n}
//
// The first install needs no sign-in: the app mints a signed URL for /cli.tgz (env.appos.signUrl, docs/backend.md,
// "Signed URLs") and shows `npm i -g '<it>'`. Everything after goes with the client's own file token (docs/oauth.md).
import { npmPackage } from "./tarball";

export { npmPackage, tar, type TarFile } from "./tarball";

export interface CliOptions {
  /** The command's name, the package's bin ("board"): 1 to 32 lowercase letters, digits or dashes. */
  name: string;
  /** The file's address (env.appos.address()), baked into the package. */
  address: string;
  /** The client's source (client.mjs), as the app bundles it (with Vite: `import client from "…/client.mjs?raw"`). */
  client: string;
  /** The npm package's name. Default `@assistant-ui/appos-cli-<name>`: a scope nobody else publishes to, so an
   * `npm update -g` never swaps it for a stranger's package of the same name. */
  packageName?: string;
}

/** What a command gets: its lines out, and a signal that aborts when the caller goes away. */
export interface CliIo {
  out(line: string): void;
  err(line: string): void;
  signal: AbortSignal;
}

/** Runs one command: its arguments, its io, the caller's working directory (for show). Returns the exit code. */
export type CliRun = (argv: string[], io: CliIo, context: { cwd?: string }) => Promise<number | void> | number | void;

const NAME = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const MAX_ARGS = 256;
const MAX_ARG_CHARS = 64 * 1024;

/** The client's version: the `const VERSION = "…"` in its source. */
export function clientVersion(client: string): string {
  const v = /^const VERSION = "(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)";$/m.exec(client)?.[1];
  if (!v) throw new Error("appos-cli: the client's source has no VERSION.");
  return v;
}

function check(o: CliOptions) {
  if (!NAME.test(o.name)) throw new Error(`appos-cli: "${o.name}" can't be a command's name.`);
  const url = new URL(o.address);
  if (url.search || url.hash || url.pathname.split("/").filter(Boolean).length < 2) throw new Error(`appos-cli: ${o.address} is not a file's address.`);
}

const packageName = (o: CliOptions) => o.packageName ?? `@assistant-ui/appos-cli-${o.name}`;
const address = (o: CliOptions) => o.address.replace(/\/+$/, "");

/** GET /cli.json's body. */
export function cliInfo(o: CliOptions) {
  check(o);
  return { name: packageName(o), version: clientVersion(o.client), bin: [o.name], address: address(o), tarball: `${address(o)}/cli.tgz` };
}

/** GET /cli.tgz's body: package.json, the client as the command, and appos-file.json with the address. */
export function cliPackage(o: CliOptions): Promise<Uint8Array> {
  check(o);
  const enc = (s: string) => new TextEncoder().encode(s);
  const pkg = { name: packageName(o), version: clientVersion(o.client), description: `${o.name}: the CLI of ${address(o)}`, type: "module", bin: { [o.name]: "cli.mjs" }, engines: { node: ">=20" } };
  return npmPackage([
    { path: "package.json", content: enc(`${JSON.stringify(pkg, null, 2)}\n`) },
    { path: "cli.mjs", content: enc(o.client), mode: 0o755 },
    { path: "appos-file.json", content: enc(`${JSON.stringify({ address: address(o), name: o.name }, null, 2)}\n`) },
  ]);
}

/** Its arguments from POST /cli's body, or why not. */
function parseBody(body: unknown): { argv: string[]; cwd?: string } | string {
  const b = body as { argv?: unknown; cwd?: unknown } | null;
  if (!b || !Array.isArray(b.argv) || b.argv.length > MAX_ARGS || !b.argv.every((a) => typeof a === "string" && a.length <= MAX_ARG_CHARS)) {
    return `Send { "argv": [strings] }: at most ${MAX_ARGS}, each at most ${MAX_ARG_CHARS} characters.`;
  }
  return { argv: b.argv as string[], ...(typeof b.cwd === "string" && b.cwd.length <= 4096 ? { cwd: b.cwd } : {}) };
}

/**
 * POST /cli's answer: runs the command and streams its lines as they come, then its exit code. A command that throws
 * says why on err and exits 1. A command that never returns (a stream) keeps the answer open; when the caller goes
 * away, io.signal aborts.
 */
export async function cliResponse(request: Request, run: CliRun): Promise<Response> {
  const parsed = parseBody(await request.json().catch(() => null));
  if (typeof parsed === "string") return Response.json({ error: "bad-request", message: parsed }, { status: 400 });
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const abort = new AbortController();
  request.signal?.addEventListener("abort", () => abort.abort(), { once: true });
  let open = true;
  const send = (line: object) => {
    if (!open) return;
    writer.write(enc.encode(`${JSON.stringify(line)}\n`)).catch(() => {
      open = false;
      abort.abort();
    });
  };
  const io: CliIo = { out: (line) => send({ out: String(line) }), err: (line) => send({ err: String(line) }), signal: abort.signal };
  void (async () => {
    let exit = 0;
    try {
      const code = await run(parsed.argv, io, { ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}) });
      exit = typeof code === "number" && Number.isInteger(code) ? Math.min(Math.max(code, 0), 255) : 0;
    } catch (e) {
      io.err(e instanceof Error ? e.message : String(e));
      exit = 1;
    }
    send({ exit });
    open = false;
    await writer.close().catch(() => {});
  })();
  return new Response(readable, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

/**
 * The three routes in one call, for the app's fetch handler: the answer for GET /cli.tgz, GET /cli.json or POST /cli,
 * undefined for any other request. `path` is the request's path inside the file.
 */
export async function cliFetch(request: Request, path: string, o: CliOptions & { run: CliRun }): Promise<Response | undefined> {
  const get = request.method === "GET" || request.method === "HEAD";
  const body = (r: Response) => (request.method === "HEAD" ? new Response(null, r) : r);
  if (path === "/cli.json" && get) return body(Response.json(cliInfo(o), { headers: { "cache-control": "no-store" } }));
  if (path === "/cli.tgz" && get) {
    const bytes = await cliPackage(o);
    return body(new Response(bytes as BodyInit, { headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${o.name}-cli.tgz"`, "cache-control": "no-store" } }));
  }
  if (path === "/cli" && request.method === "POST") return cliResponse(request, o.run);
  if (["/cli", "/cli.json", "/cli.tgz"].includes(path)) return Response.json({ error: "method" }, { status: 405 });
  return undefined;
}
