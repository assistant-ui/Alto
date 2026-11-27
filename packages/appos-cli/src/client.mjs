#!/usr/bin/env node
// The CLI client an appOS app serves at its files' addresses (appos-cli, docs/cli.md). The same file for every app:
// the app's fetch handler packs it as an npm package named for its command, with the file's address in
// appos-file.json beside it (`npm i -g '<signed URL of <address>/cli.tgz>'`). It knows nothing about the app's
// commands: it sends its arguments to the file, prints what comes back as it comes, and exits with the code the app
// gives.
//
//   POST <address>/cli  { argv, cwd }  →  application/x-ndjson: {"out": line} | {"err": line} … then {"exit": n}
//
// - An answer that ends without {"exit"} was cut: exit 75 (try again). A stream is a command whose answer doesn't end.
// - Sign-in is appOS's OAuth for that one file (docs/oauth.md): on the first 401 the person allows the CLI on appOS's
//   page (printed, and opened where a browser can open), then it goes on. Tokens live in ~/.config/appos/cli (0600);
//   renewals run under a lock, since appOS ends the grant when a spent refresh token comes back.
// - Self-update: at most hourly, in a process of its own and with its sign-in, it reads <address>/cli.json; when the
//   version there differs it downloads <address>/cli.tgz and installs that file with the package manager that
//   installed it. It never signs in for that: no sign-in kept, no update.
// Zero dependencies, Node 20 or later.
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "0.1.0";
const HERE = dirname(fileURLToPath(import.meta.url));
const MARGIN_MS = 5 * 60_000;
const CONSENT_MS = 5 * 60_000;
const LOCK_WAIT_MS = CONSENT_MS + 2 * 60_000;
const LOCK_REUSED_MS = 60 * 60_000;
const LOCK_BLANK_MS = 10_000;
const UNUSED_CLIENT_MS = 20 * 3600_000;
const UPDATE_EVERY_MS = 3600_000;
const REDIRECT = "http://127.0.0.1/callback";
/** The exit code of an answer that was cut off (EX_TEMPFAIL): run the command again. */
const CUT = 75;

class Stop extends Error {}
class LostLock extends Error {}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

/** The file this package was served for, as appOS wrote it in. */
function served() {
  const f = readJson(join(HERE, "appos-file.json"));
  let url;
  try {
    url = new URL(f?.address);
  } catch {
    throw new Stop("This CLI has no file address (appos-file.json). Install it from a file's address: npm i -g <address>/cli.tgz");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Stop(`${url.origin} is not https.`);
  return { address: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, origin: url.origin, name: typeof f.name === "string" ? f.name : "cli" };
}

const configDir = () => process.env.APPOS_CLI_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "appos", "cli");
const tokensFile = (resource) => join(configDir(), `${createHash("sha256").update(resource).digest("hex").slice(0, 40)}.json`);
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

function writePrivate(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  chmodSync(dirname(file), 0o700);
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}

const readTokens = (resource) => {
  const t = readJson(tokensFile(resource));
  return t?.resource === resource ? t : undefined;
};
const fresh = (t) => typeof t?.access_token === "string" && t.access_token !== "" && t.expires_at - Date.now() > MARGIN_MS;

function request(url, init = {}) {
  return fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), ...init }).catch((e) => {
    throw new Stop(`Could not reach ${new URL(url).origin}: ${e.cause?.message ?? e.message}`);
  });
}

/** appOS's OAuth metadata: its issuer is the file's origin, every endpoint is on it, PKCE S256. */
async function metadata(origin) {
  const res = await request(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
  const m = await res.json().catch(() => null);
  if (!res.ok || !m || m.issuer !== origin) throw new Stop(`${origin} doesn't sign CLIs in (no OAuth metadata of its own: ${res.status}).`);
  const on = (u) => {
    try {
      return new URL(u).origin === origin;
    } catch {
      return false;
    }
  };
  if (!on(m.authorization_endpoint) || !on(m.token_endpoint) || ["registration_endpoint", "revocation_endpoint"].some((k) => m[k] !== undefined && !on(m[k]))) {
    throw new Stop(`${origin}'s OAuth endpoints are not on ${origin}.`);
  }
  if (!m.code_challenge_methods_supported?.includes?.("S256")) throw new Stop(`${origin} doesn't take PKCE S256.`);
  return m;
}

async function tokenRequest(m, form) {
  const res = await request(m.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.access_token === "string" && /^bearer$/i.test(body.token_type) && Number.isFinite(body.expires_in)) return { ok: true, body };
  if (res.status >= 400 && res.status < 500 && typeof body?.error === "string") return { ok: false, error: body.error, description: body.error_description ?? "" };
  throw new Stop(`appOS's token endpoint answered ${res.status}.`);
}

const tokensFrom = (resource, m, clientId, body) => ({
  resource,
  issuer: m.issuer,
  client_id: clientId,
  access_token: body.access_token,
  expires_at: Date.now() + body.expires_in * 1000,
  ...(typeof body.refresh_token === "string" ? { refresh_token: body.refresh_token } : {}),
});

/** This CLI as appOS's OAuth client: registered once per appOS (again if a registration went unused for a day). */
async function client(m, name) {
  const file = join(configDir(), "clients.json");
  const all = readJson(file) ?? {};
  const known = all[m.issuer];
  if (typeof known?.client_id === "string" && (known.used || Date.now() - known.registered < UNUSED_CLIENT_MS)) return { ...known, file };
  if (!m.registration_endpoint) throw new Stop(`${m.issuer} takes no registrations.`);
  const machine = hostname().replace(/\.local$/i, "");
  const res = await request(m.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: machine ? `${name} CLI on ${machine}` : `${name} CLI`,
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      application_type: "native",
      appos_via: "cli",
    }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.client_id !== "string") throw new Stop(`appOS didn't register this CLI: ${body?.error_description ?? res.status}`);
  const record = { client_id: body.client_id, registered: Date.now() };
  writePrivate(file, { ...(readJson(file) ?? {}), [m.issuer]: record });
  return { ...record, file };
}

function markUsed(c, issuer) {
  const all = c.used ? undefined : readJson(c.file);
  if (all?.[issuer]?.client_id === c.client_id) writePrivate(c.file, { ...all, [issuer]: { ...all[issuer], used: true } });
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const same = (a, b) => typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The loopback redirect (RFC 8252 §7.3): only this sign-in's state counts, and only with iss appOS (RFC 9207). */
function loopback(state, issuer, name) {
  let settle;
  const code = new Promise((resolve, reject) => (settle = { resolve, reject }));
  code.catch(() => {});
  const server = createServer((req, res) => {
    const page = (status, text) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'", "referrer-policy": "no-referrer" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${escapeHtml(name)}</title><p>${escapeHtml(text)}</p>`);
    };
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || u.pathname !== "/callback") return page(404, "Not found.");
    const q = u.searchParams;
    if (!same(q.get("state"), state)) return page(400, `This isn't the sign-in ${name} is waiting for.`);
    if (q.get("iss") !== issuer) {
      settle.reject(new Stop(`The sign-in came back from ${q.get("iss") ?? "a server that didn't say"}, not ${issuer}.`));
      return page(400, `This sign-in came back from the wrong server. ${name} won't use it.`);
    }
    if (q.get("error") || !q.get("code")) {
      const why = q.get("error_description") || q.get("error") || "no code";
      settle.reject(new Stop(`appOS didn't sign ${name} in: ${why}`));
      return page(200, `${name} isn't signed in: ${why}`);
    }
    settle.resolve(q.get("code"));
    page(200, `${name} is signed in. You can close this tab.`);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const timer = setTimeout(() => settle.reject(new Stop(`No answer from appOS's page in ${CONSENT_MS / 60_000} minutes.`)), CONSENT_MS);
      resolve({
        port: server.address().port,
        code,
        close() {
          clearTimeout(timer);
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

function openBrowser(url) {
  if (process.env.APPOS_NO_BROWSER || process.env.SSH_CONNECTION || process.env.SSH_TTY) return;
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    // The page's address is printed already.
  }
}

/** The person allows this CLI on the file's consent page; the code becomes tokens. */
async function signIn(file, m) {
  const c = await client(m, file.name);
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(24));
  const back = await loopback(state, m.issuer, file.name);
  try {
    const redirect = `http://127.0.0.1:${back.port}/callback`;
    const url = new URL(m.authorization_endpoint);
    const query = { response_type: "code", client_id: c.client_id, redirect_uri: redirect, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", resource: file.address, state };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    process.stderr.write(`Allow ${file.name} to use ${file.address} on this page:\n  ${url.href}\n`);
    openBrowser(url.href);
    const code = await back.code;
    const t = await tokenRequest(m, { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: redirect, code_verifier: verifier, resource: file.address });
    if (!t.ok) throw new Stop(`appOS didn't sign ${file.name} in: ${t.description || t.error}`);
    markUsed(c, m.issuer);
    return tokensFrom(file.address, m, c.client_id, t.body);
  } finally {
    back.close();
  }
}

function lockState(lock) {
  let text;
  let age;
  try {
    text = readFileSync(lock, "utf8");
    age = Date.now() - statSync(lock).mtimeMs;
  } catch {
    return undefined;
  }
  const m = /^([1-9][0-9]*) \S+\n$/.exec(text);
  if (!m) return { text, stale: age > LOCK_BLANK_MS };
  let alive = true;
  try {
    process.kill(Number(m[1]), 0);
  } catch (e) {
    alive = e.code !== "ESRCH";
  }
  return { text, stale: !alive || age > LOCK_REUSED_MS };
}

function takeOver(lock, seen) {
  const aside = `${lock}.${process.pid}.${randomBytes(6).toString("hex")}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return;
  }
  let moved;
  try {
    moved = readFileSync(aside, "utf8");
  } catch {}
  if (moved !== seen) {
    try {
      linkSync(aside, lock);
    } catch {}
  }
  rmSync(aside, { force: true });
}

/** Runs `work(owns)` holding the file's lock, so two processes never spend one refresh token. */
async function locked(file, work) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const lock = `${file}.lock`;
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const mine = `${process.pid} ${b64url(randomBytes(12))}\n`;
    try {
      writeFileSync(lock, mine, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const seen = lockState(lock);
      if (seen?.stale) takeOver(lock, seen.text);
      else if (Date.now() > until) throw new Stop("Another command is signing in to this file. Try again in a moment.");
      else await new Promise((r) => setTimeout(r, 200));
      continue;
    }
    const owns = () => {
      try {
        return readFileSync(lock, "utf8") === mine;
      } catch {
        return false;
      }
    };
    try {
      return await work(owns);
    } catch (e) {
      if (!(e instanceof LostLock)) throw e;
    } finally {
      if (owns()) rmSync(lock, { force: true });
    }
  }
}

/** An access token for the file: kept, renewed, or (unless `quiet`, as the update's is) signed in for. */
async function token(file, quiet = false) {
  const kept = readTokens(file.address);
  if (fresh(kept)) return kept.access_token;
  if (quiet && !kept?.refresh_token) throw new Stop("Not signed in.");
  const t = await locked(tokensFile(file.address), async (owns) => {
    let now = readTokens(file.address);
    if (fresh(now)) return now;
    const m = await metadata(file.origin);
    if (now?.refresh_token) {
      if (!owns()) throw new LostLock();
      const r = await tokenRequest(m, { grant_type: "refresh_token", refresh_token: now.refresh_token, client_id: now.client_id, resource: file.address });
      if (r.ok) {
        const next = tokensFrom(file.address, m, now.client_id, r.body);
        writePrivate(tokensFile(file.address), next);
        return next;
      }
      const after = readTokens(file.address);
      if (after?.refresh_token !== now.refresh_token && fresh(after)) return after;
      if (after?.refresh_token === now.refresh_token) rmSync(tokensFile(file.address), { force: true });
    }
    if (quiet) throw new Stop("Not signed in.");
    if (!owns()) throw new LostLock();
    now = await signIn(file, m);
    writePrivate(tokensFile(file.address), now);
    return now;
  });
  return t.access_token;
}

/** The access token appOS refused: dropped, so the next one is renewed (the refresh token stays). */
function forgetAccess(file) {
  const t = readTokens(file.address);
  if (t?.access_token) writePrivate(tokensFile(file.address), { ...t, access_token: "", expires_at: 0 });
}

// ── The command ──

/** Sends the arguments, prints the answer's lines as they come; the exit code the app gave, or CUT. */
async function run(file, argv) {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => (controller.abort(), process.exit(signal === "SIGINT" ? 130 : 143)));
  let res;
  for (let tries = 0; ; tries++) {
    const bearer = await token(file);
    res = await fetch(`${file.address}/cli`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/x-ndjson", "user-agent": `appos-cli/${VERSION}` },
      body: JSON.stringify({ argv, cwd: process.cwd() }),
      signal: controller.signal,
    }).catch((e) => {
      throw new Stop(`Could not reach ${file.origin}: ${e.cause?.message ?? e.message}`);
    });
    if (res.status !== 401 || tries > 0) break;
    await res.body?.cancel();
    forgetAccess(file);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let said;
    try {
      const body = JSON.parse(text);
      said = body.message ?? body.error_description ?? body.error;
    } catch {}
    throw new Stop(`${file.address} answered ${res.status}${said ? `: ${said}` : ""}`);
  }
  let exit;
  let rest = "";
  const line = (raw) => {
    if (!raw.trim()) return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof m?.out === "string") process.stdout.write(`${m.out}\n`);
    if (typeof m?.err === "string") process.stderr.write(`${m.err}\n`);
    if (Number.isInteger(m?.exit)) exit = m.exit;
  };
  const decoder = new TextDecoder();
  try {
    for await (const chunk of res.body ?? []) {
      rest += decoder.decode(chunk, { stream: true });
      let at;
      while ((at = rest.indexOf("\n")) >= 0) {
        line(rest.slice(0, at));
        rest = rest.slice(at + 1);
      }
    }
    line(rest + decoder.decode());
  } catch {
    // The connection dropped: cut, below.
  }
  if (exit === undefined) {
    process.stderr.write(`${file.name}: the answer was cut off. Run the command again.\n`);
    return CUT;
  }
  return Math.min(Math.max(exit, 0), 255);
}

// ── Self-update ──

function packageManager() {
  const p = HERE.replaceAll("\\", "/");
  return p.includes("/pnpm/") ? "pnpm" : p.includes("/.bun/") ? "bun" : "npm";
}

/** Reinstalls from the file when its cli.json names another version: downloaded with the sign-in, installed from disk. */
async function update(file) {
  const headers = { authorization: `Bearer ${await token(file, true)}`, "user-agent": `appos-cli/${VERSION}` };
  const res = await fetch(`${file.address}/cli.json`, { signal: AbortSignal.timeout(5000), headers: { ...headers, accept: "application/json" } });
  const version = res.ok ? (await res.json().catch(() => null))?.version : undefined;
  if (typeof version !== "string" || version === VERSION) return;
  const tgz = await fetch(`${file.address}/cli.tgz`, { signal: AbortSignal.timeout(30_000), headers });
  if (!tgz.ok) return;
  const dir = mkdtempSync(join(tmpdir(), "appos-cli-"));
  try {
    const path = join(dir, `${file.name}-${version.replace(/[^0-9A-Za-z.-]/g, "")}.tgz`);
    writeFileSync(path, Buffer.from(await tgz.arrayBuffer()));
    const pm = packageManager();
    const args = { npm: ["install", "-g"], pnpm: ["add", "-g"], bun: ["add", "-g"] }[pm];
    await new Promise((done) => spawn(pm, [...args, path], { stdio: "ignore", shell: process.platform === "win32" }).on("close", done).on("error", done));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** At most hourly, a process of its own checks for an update: the command neither waits nor prints. */
function updateInBackground(file) {
  if (process.env.APPOS_NO_UPDATE) return;
  const state = join(configDir(), "updates.json");
  const all = readJson(state) ?? {};
  const at = all[file.address];
  if (typeof at === "number" && at <= Date.now() && Date.now() - at < UPDATE_EVERY_MS) return;
  try {
    writePrivate(state, { ...all, [file.address]: Date.now() });
    spawn(process.execPath, [fileURLToPath(import.meta.url)], { detached: true, stdio: "ignore", env: { ...process.env, APPOS_CLI_UPDATE: "1", APPOS_NO_UPDATE: "1" } }).on("error", () => {}).unref();
  } catch {
    // Checked again next time.
  }
}

process.stdout.on("error", (e) => {
  if (e.code === "EPIPE") process.exit(0);
  throw e;
});

try {
  const file = served();
  if (process.env.APPOS_CLI_UPDATE) {
    await update(file).catch(() => {});
    process.exit(0);
  }
  updateInBackground(file);
  process.exitCode = await run(file, process.argv.slice(2));
} catch (e) {
  process.stderr.write(`${e instanceof Stop ? "" : "error: "}${e?.message ?? e}\n`);
  process.exitCode = 1;
}
