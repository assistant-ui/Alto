/**
 * A CLI signed in to one file: the device grant (RFC 8628) at the host's OAuth
 * server, for a resource at the file's address (or under it, `…/<name>/api`), as Alto's own CLI client (`appos-cli`).
 * The person approves on Alto's page, from any device, and nothing else of theirs is reached: no other file, and in
 * this file only what is under the resource, with at most their role there. So an agent with no terminal and no
 * browser can ask: it prints the link, its owner approves it, and it goes on.
 *
 * - `fileHost(url)`: whether the host of a URL signs CLIs in this way (its RFC 8414 metadata names a device
 *   authorization endpoint, every endpoint on its own origin). The Alto cloud does; a personal host doesn't yet.
 * - `signInToFile(resource, …)`: the device grant, start to end. `say` gets the line to show the person:
 *   "Open <link> and confirm the code <code>. Waiting…".
 * - `fileFetch(resource)`: a fetch for paths under the resource, with its token, renewed when due. A 401 on a token
 *   that was good means the grant ended (revoked, the file renamed or moved, the person's access gone): `FileSignedOut`.
 *
 * Kept in `<config>/files/<hash of the resource>.json` (0600, its folder 0700): the token endpoint, the refresh token
 * and the access token with its expiry. A refresh token rotates on every use, and one used twice ends the grant, so
 * renewing runs under a lock (`<file>.lock`, an exclusive create holding the pid) and reads the file again inside it:
 * two imports at once renew once.
 *
 * Tracelake's CLI is its one user, so it lives beside it (the Alto CLI doesn't ship it). The git credential helper in
 * alto git-credential keeps its own tokens the same way, for git.
 */
import { createHash } from "node:crypto";
import { mkdirSync, openSync, closeSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { guardSignIn, unstoppable } from "../../../packages/cli/src/auth.ts";
import { configDir, readJson, writeJson } from "../../../packages/cli/src/config.ts";

/** Alto's own client for CLIs (workers/cloud/identity/oauth/oauth.ts ALTO_CLIENTS). */
const CLI_CLIENT = "appos-cli";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const RENEW_BEFORE_MS = 5 * 60_000;
const BLANK_LOCK_MS = 10_000;

/** The file's grant ended, or there is none here: sign in again. */
export class FileSignedOut extends Error {}

interface Metadata {
  issuer: string;
  token_endpoint: string;
  device_authorization_endpoint: string;
}

interface Kept {
  resource: string;
  tokenEndpoint: string;
  refresh: string;
  access?: string;
  /** ms */
  expiresAt?: number;
}

const fileOf = (resource: string) => join(configDir(), "files", `${createHash("sha256").update(resource).digest("hex").slice(0, 32)}.json`);
const kept = (resource: string): Kept | undefined => {
  const k = readJson<Kept | null>(fileOf(resource), null);
  return k?.resource === resource ? k : undefined;
};

/**
 * Whether the host of `url` signs a CLI in to one file (its OAuth metadata names a device authorization endpoint), and
 * its endpoints. Undefined for a host that doesn't, or doesn't answer as one: its own CLI sign-in is the way there.
 */
export async function fileHost(url: string): Promise<Metadata | undefined> {
  const origin = new URL(url).origin;
  try {
    const res = await fetch(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
    if (!res.ok) return undefined;
    const m = (await res.json()) as Partial<Metadata>;
    const on = (u: unknown) => typeof u === "string" && URL.canParse(u) && new URL(u).origin === origin;
    if (m.issuer !== origin || !on(m.token_endpoint) || !on(m.device_authorization_endpoint)) return undefined;
    return { issuer: origin, token_endpoint: m.token_endpoint!, device_authorization_endpoint: m.device_authorization_endpoint! };
  } catch {
    return undefined;
  }
}

const form = (fields: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(fields).toString() });
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The device grant for `resource`, start to end: asks the host, tells the person (`say`) where to approve, and waits
 * until they do (or deny, or the code expires: an Error saying so). `name` is the program, shown with this machine's
 * name as the CLI's own words on Alto's page ("tracelake on mac-mini").
 */
export async function signInToFile(
  resource: string,
  options: { name: string; say: (line: string) => void },
): Promise<void> {
  const meta = await fileHost(resource);
  if (!meta) throw new Error(`${new URL(resource).origin} doesn't sign a CLI in to one file.`);
  const device = `${options.name} on ${hostname().split(".")[0]}`;
  const res = await fetch(meta.device_authorization_endpoint, form({ client_id: CLI_CLIENT, resource, device_name: device }));
  const started = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof started.device_code !== "string") throw new Error(`${meta.issuer} didn't start the sign-in: ${String(started.error_description ?? started.error ?? res.status)}`);
  const link = String(started.verification_uri_complete ?? started.verification_uri);
  options.say(`Open ${link} and confirm the code ${String(started.user_code)}. Waiting…`);
  let interval = Math.max(1, Number(started.interval) || 5) * 1000;
  const until = Date.now() + (Number(started.expires_in) || 1800) * 1000;
  // A poll that gets no answer says so, waits (never past the code's end) and reads as pending.
  const poll = guardSignIn(meta.issuer, fetch, (ms) => pause(Math.min(ms, until - Date.now())), options.say);
  while (Date.now() < until) {
    await pause(interval);
    const t = await poll(meta.token_endpoint, form({ grant_type: DEVICE_GRANT, device_code: started.device_code, client_id: CLI_CLIENT }));
    const body = ((await t.json().catch(() => undefined)) ?? {}) as Record<string, unknown>;
    if (t.ok && typeof body.access_token === "string" && typeof body.refresh_token === "string") {
      writeJson(fileOf(resource), {
        resource,
        tokenEndpoint: meta.token_endpoint,
        refresh: body.refresh_token,
        access: body.access_token,
        expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
      } satisfies Kept);
      return;
    }
    if (body.error === "authorization_pending") continue;
    if (body.error === "slow_down") {
      interval += 5000;
      continue;
    }
    if (body.error === "access_denied") throw new Error("The sign-in was declined.");
    if (body.error === "expired_token") break;
    // Anything else: asked again next time, until the code expires.
  }
  throw new Error("The code expired before anyone approved it. Start again.");
}

/**
 * Holds `<file>.lock` while `work` runs: an exclusive create with this pid; one left by a dead process, or older than
 * two minutes, is taken over. A lock with no pid yet is one being made (the pid is written after the create): held,
 * until it is a few seconds old.
 */
async function locked<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  mkdirSync(join(configDir(), "files"), { recursive: true, mode: 0o700 });
  for (let tries = 0; ; tries++) {
    try {
      const fd = openSync(lock, "wx", 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || tries > 600) throw error;
      let stale = false;
      try {
        const text = readFileSync(lock, "utf8");
        const age = Date.now() - statSync(lock).mtimeMs;
        stale = age > 120_000 || (text === "" ? age > BLANK_LOCK_MS : !alive(Number(text)));
      } catch {
        stale = false;
      }
      if (stale) rmSync(lock, { force: true });
      else await pause(100);
    }
  }
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The access token for `resource`, renewed when it has less than five minutes left (`force`: now). */
async function fileToken(resource: string, options: { force?: boolean } = {}): Promise<string> {
  const fresh = (k: Kept | undefined) => k?.access && (k.expiresAt ?? 0) - RENEW_BEFORE_MS > Date.now();
  const before = kept(resource);
  if (!before) throw new FileSignedOut("Not signed in to this file.");
  if (!options.force && fresh(before)) return before.access!;
  const file = fileOf(resource);
  return locked(file, () =>
    unstoppable(async () => {
      const k = kept(resource);
      if (!k) throw new FileSignedOut("Not signed in to this file.");
      // Another process renewed it while this one waited for the lock.
      if (fresh(k) && (!options.force || k.access !== before.access)) return k.access!;
      const res = await fetch(k.tokenEndpoint, form({ grant_type: "refresh_token", refresh_token: k.refresh, client_id: CLI_CLIENT, resource }));
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && typeof body.access_token === "string" && typeof body.refresh_token === "string") {
        writeJson(file, { ...k, refresh: body.refresh_token, access: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 } satisfies Kept);
        return body.access_token;
      }
      if (res.status === 400 || res.status === 401) {
        // The grant is gone (revoked, the file renamed or its access lost): nothing kept here works any more.
        rmSync(file, { force: true });
        throw new FileSignedOut(`The host ended this sign-in (${String(body.error_description ?? body.error ?? res.status)}).`);
      }
      throw new Error(`${new URL(k.tokenEndpoint).origin} didn't renew the sign-in (${res.status}). Try again.`);
    }),
  );
}

/** Whether this machine holds a sign-in to `resource`. */
export const signedInToFile = (resource: string) => kept(resource) !== undefined;

/**
 * A fetch for `<resource><path>` with its token. A 401 renews the token once and tries again; a second 401 is
 * FileSignedOut (and the sign-in here is forgotten).
 */
export function fileFetch(resource: string): (path: string, init?: RequestInit) => Promise<Response> {
  return async (path, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      const token = await fileToken(resource, { force: attempt > 0 });
      const res = await fetch(`${resource}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` } });
      if (res.status !== 401) return res;
      if (attempt > 0) {
        rmSync(fileOf(resource), { force: true });
        throw new FileSignedOut("The file refused this sign-in: it was ended, or the file was renamed or moved.");
      }
    }
  };
}
