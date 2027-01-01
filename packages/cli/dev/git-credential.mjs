import crypto from "node:crypto";
import { closeSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { ReadStream, isatty } from "node:tty";
import { unstoppable } from "../src/auth.ts";
import { configDir } from "../src/config.ts";
import { DEFAULT_SITE, OLD_SITE } from "../src/site.ts";
import { causeMessage, printable } from "../src/printable.ts";
import { shellWord } from "../src/shell.ts";
import { LOOPBACK_HOSTS, canOpenBrowser, openInBrowser, sameSecret } from "./loopback.mjs";
import { mkdirPrivate, readJson, writePrivate } from "./private-files.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- git's credential helper
//
// `git clone <Alto>/<handle>/<folders>/<name>.git` for a file shared with you: Alto answers 401, git asks this
// helper, and the helper signs in to that one file through Alto's OAuth server: the person allows it on Alto's own
// page (a browser), PKCE S256, a loopback redirect, `alto_via: "git"`. It keeps each file's tokens in
// ~/.config/alto/git/ (0600), refreshes them before they run out, and hands git the access token as the password
// (git sends Basic; Alto reads a file token there). It never prints a token or puts one in a URL. It is pinned to
// one Alto (--origin) and answers git about nothing else, so a helper entry that git runs for other hosts can't make
// it sign in or ask for consent anywhere else. `alto git-setup` points git at it for that origin.

/** The user name git sends with the token; Alto reads only the password. */
const GIT_USERNAME = "alto";
/** A token with less than this left is refreshed first, so a clone or push that starts on it finishes on it. */
const GIT_MARGIN_MS = 5 * 60_000;
/** How long the helper waits for the person on Alto's consent page. */
const GIT_CONSENT_MS = 5 * 60_000;
/**
 * How long a git waits for another to finish signing in or refreshing. A holder keeps a lock at most the consent wait
 * plus three requests of 15 s (about 5:45); this outlasts that.
 */
const GIT_LOCK_WAIT_MS = GIT_CONSENT_MS + 2 * 60_000;
/**
 * A lock whose process is alive is never taken over for being slow, only past this: ten times the longest hold, so
 * by then the pid can only be another process's that reused it.
 */
const GIT_LOCK_REUSED_MS = 60 * 60_000;
/** A lock with no pid yet (its helper died between creating it and writing it) is taken over past this. */
const GIT_LOCK_BLANK_MS = 10_000;
/**
 * The helper's client_id: Alto's own git client, built into its OAuth server (workers/cloud/identity/oauth/oauth.ts, ALTO_CLIENTS), whose
 * redirect URI is http://127.0.0.1/callback at any port (RFC 8252 §7.3).
 */
const GIT_CLIENT_ID = "alto-git"; // a grant made before the Alto rename refreshes as appos-git, the client_id it keeps

class GitError extends Error {}

const gitDir = () => join(configDir(), "git");
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const sha256Hex = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** git's credential protocol: key=value lines, `key[]` for lists. */
function parseCredential(text) {
  const out = {};
  for (const line of text.split("\n")) {
    if (line === "") break;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    if (key.endsWith("[]")) (out[key] ??= []).push(value);
    else out[key] = value;
  }
  return out;
}

/**
 * The one Alto the helper signs in to (--origin): an origin, https, or http on this machine (a local Alto).
 * Anything else throws, before git's request is even read.
 */
function pinnedOrigin(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    u = undefined;
  }
  const ok = u && u.origin === raw.replace(/\/+$/, "") && (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)));
  if (!ok) throw new GitError("alto git-credential needs --origin <Alto origin>: https, or http to this machine. It signs in to that Alto only.");
  return u.origin;
}

/**
 * The repository git asks about, as Alto names the resource: the origin and the file's path plus `.git`, each
 * segment encoded as the cloud encodes it. Undefined for any origin but the pinned one: the helper never fetches
 * or opens a page anywhere else. git decodes the path before it sends it; it sends one only with
 * credential.useHttpPath, which `alto git-setup` sets.
 */
function gitTarget(cred, pinned) {
  const { protocol, host, path } = cred;
  if (!host || (protocol !== "https" && protocol !== "http")) return undefined;
  let origin;
  try {
    const u = new URL(`${protocol}://${host}`);
    if (u.username || u.password || u.pathname !== "/" || u.host !== host.toLowerCase()) return undefined;
    origin = u.origin;
  } catch {
    return undefined;
  }
  if (origin !== pinned) return undefined;
  if (!path) throw new GitError(`git didn't say which repository on ${host} it wants. Run alto git-setup ${shellWord(origin)}, which sets credential.useHttpPath.`);
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2 || segments.some((s) => s === "." || s === "..")) return undefined;
  // alto-os.com's repositories are the same ones, and its OAuth names each by the older address: one sign-in for both.
  if (origin === DEFAULT_SITE) origin = OLD_SITE;
  const resource = `${origin}/${segments.map(encodeURIComponent).join("/")}`;
  return { origin, resource, file: join(gitDir(), `${sha256Hex(resource).slice(0, 40)}.json`) };
}

/** A file's tokens: { resource, issuer, client_id, access_token, expires_at (ms), refresh_token }. */
function readEntry(target) {
  const entry = readJson(target.file);
  return entry && entry.resource === target.resource ? entry : undefined;
}

const writeEntry = (target, entry) => writePrivate(target.file, `${JSON.stringify(entry)}\n`);
const fresh = (entry) => typeof entry?.access_token === "string" && entry.access_token !== "" && entry.expires_at - Date.now() > GIT_MARGIN_MS;

/** Thrown when this helper finds its lock is no longer its own: it goes back to waiting for one. */
class LostLock extends Error {}

/**
 * Runs `fn(owns)` holding the file's lock, so two gits never refresh one token at once: Alto takes a refresh token
 * once, and a second use of it ends the grant. The lock is `<file>.lock`, made with an exclusive create, holding
 * "<pid> <nonce>". `owns()` says whether it is still this helper's, for `fn` to check right before it spends a
 * refresh token. Undefined when another helper still holds it after `waitMs`.
 */
async function gitLocked(file, waitMs, fn) {
  mkdirPrivate(dirname(file));
  const lock = `${file}.lock`;
  const until = Date.now() + waitMs;
  for (;;) {
    const mine = `${process.pid} ${b64url(crypto.randomBytes(12))}\n`;
    try {
      writeFileSync(lock, mine, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const seen = lockState(lock);
      if (seen?.stale) takeOver(lock, seen.text);
      else if (Date.now() > until) return undefined;
      else await sleep(200);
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
      return { value: await fn(owns) };
    } catch (e) {
      if (!(e instanceof LostLock)) throw e;
    } finally {
      if (owns()) rmSync(lock, { force: true });
    }
  }
}

/**
 * A lock as found: its text, and whether it is stale. The pid comes first: a live holder's lock is not stale however
 * long its sign-in takes (only past GIT_LOCK_REUSED_MS, when the pid must be another process's). A dead holder's is.
 * Undefined when it is gone already.
 */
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
  if (!m) return { text, stale: age > GIT_LOCK_BLANK_MS };
  let alive = true;
  try {
    process.kill(Number(m[1]), 0);
  } catch (e) {
    alive = e.code !== "ESRCH";
  }
  return { text, stale: !alive || age > GIT_LOCK_REUSED_MS };
}

/**
 * Takes a stale lock away, atomically: renames it to a name of this helper's own, then confirms it is the very lock
 * judged stale (its pid and nonce). If another helper had already taken it over and made its own, that one is put
 * back (a hard link, which never replaces a lock made since). The caller then makes its own with an exclusive create,
 * like everyone else.
 */
function takeOver(lock, seen) {
  const aside = `${lock}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return;
  }
  let moved;
  try {
    moved = readFileSync(aside, "utf8");
  } catch {
    moved = undefined;
  }
  if (moved !== seen) {
    try {
      linkSync(aside, lock);
    } catch {
      // Another lock was made meanwhile; the one moved aside finds it isn't its holder's any more (owns()).
    }
  }
  rmSync(aside, { force: true });
}

const gitFetch = (url, init = {}) =>
  fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), ...init }).catch((e) => {
    throw new GitError(
      `Could not reach ${new URL(url).origin}: ${causeMessage(e.cause, e.message)}`,
    );
  });

/** Alto's OAuth metadata (RFC 8414). Its issuer is the origin git talks to, and every endpoint is on it. */
async function gitAuthServer(origin) {
  const res = await gitFetch(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
  const meta = await res.json().catch(() => null);
  if (!res.ok || !meta || typeof meta !== "object") throw new GitError(`${origin} doesn't sign agents in (no OAuth metadata: ${res.status}).`);
  if (meta.issuer !== origin) throw new GitError(`${origin}'s OAuth metadata names another issuer.`);
  const on = (u) => {
    try {
      return new URL(u).origin === origin;
    } catch {
      return false;
    }
  };
  for (const k of ["authorization_endpoint", "token_endpoint"]) if (!on(meta[k])) throw new GitError(`${origin}'s ${k} is not on ${origin}.`);
  if (meta.revocation_endpoint !== undefined && !on(meta.revocation_endpoint)) throw new GitError(`${origin}'s revocation_endpoint is not on ${origin}.`);
  if (!Array.isArray(meta.code_challenge_methods_supported) || !meta.code_challenge_methods_supported.includes("S256")) {
    throw new GitError(`${origin} doesn't take PKCE S256.`);
  }
  return meta;
}

/** POSTs a form to the token endpoint: { ok, body } or Alto's refusal { ok: false, error, description }. */
async function gitTokenRequest(as, form) {
  const res = await gitFetch(as.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body && typeof body.access_token === "string" && /^bearer$/i.test(body.token_type) && Number.isFinite(body.expires_in)) {
    return { ok: true, body };
  }
  if (res.status >= 400 && res.status < 500 && typeof body?.error === "string") {
    return { ok: false, error: body.error, description: typeof body.error_description === "string" ? body.error_description : "" };
  }
  throw new GitError(`Alto's token endpoint answered ${res.status}.`);
}

/** A token response as the helper keeps it. A token git can't carry on one line is refused. */
function entryFrom(target, as, clientId, body) {
  const token = /^[\x21-\x7e]+$/;
  if (!token.test(body.access_token) || (body.refresh_token !== undefined && !token.test(body.refresh_token))) throw new GitError("Alto sent a token git can't carry.");
  return {
    resource: target.resource,
    issuer: as.issuer,
    client_id: clientId,
    access_token: body.access_token,
    expires_at: Date.now() + body.expires_in * 1000,
    ...(typeof body.refresh_token === "string" ? { refresh_token: body.refresh_token } : {}),
  };
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The loopback redirect (RFC 8252 §7.3): a server on 127.0.0.1 at a free port that waits for Alto to send the
 * browser back. Only a request with this sign-in's state counts, so another page can't end or answer it; the answer
 * must name Alto as its issuer (RFC 9207). `answer(url)` takes the same answer as a URL pasted by hand (gitSignIn).
 */
function loopback(state, issuer) {
  let settle;
  const code = new Promise((resolve, reject) => (settle = { resolve, reject }));
  code.catch(() => {});
  /** The redirect at `u`: what the browser is told, after settling the sign-in if it's this one's. */
  const answer = (u) => {
    if (u.pathname !== "/callback") return [404, "Not found."];
    const q = u.searchParams;
    if (!sameSecret(q.get("state"), state)) return [400, "This isn't the sign-in git is waiting for."];
    if (q.get("iss") !== issuer) {
      settle.reject(new GitError(`The sign-in came back from ${q.get("iss") ?? "a server that didn't say"}, not ${issuer}.`));
      return [400, "This sign-in came back from the wrong server. git won't use it."];
    }
    const error = q.get("error");
    if (error || !q.get("code")) {
      const why = q.get("error_description") || error || "no code";
      settle.reject(new GitError(`Alto didn't sign git in: ${why}`));
      return [200, `git isn't signed in: ${why}`];
    }
    settle.resolve(q.get("code"));
    return [200, "git is signed in. You can close this tab."];
  };
  const server = createServer((req, res) => {
    const [status, text] = req.method === "GET" ? answer(new URL(req.url ?? "/", "http://127.0.0.1")) : [404, "Not found."];
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'",
      "referrer-policy": "no-referrer",
    });
    res.end(`<!doctype html><meta charset="utf-8"><title>Alto</title><p>${escapeHtml(text)}</p>`);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const timer = setTimeout(() => settle.reject(new GitError(`No answer from Alto's page in ${GIT_CONSENT_MS / 60_000} minutes.`)), GIT_CONSENT_MS);
      resolve({
        port: server.address().port,
        code,
        answer,
        close() {
          clearTimeout(timer);
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

/**
 * Where no browser opens here (over SSH), the browser that allows git runs on another machine, and Alto sends it to a
 * 127.0.0.1 that isn't this one. So the person pastes the address it ends on, read from the terminal (git holds stdin
 * and stdout), and it counts as the loopback's own redirect would (`back.answer`). Lines that aren't this sign-in's
 * answer are said so and read again. No terminal (git run by an editor): the loopback alone. Its close() stops reading.
 */
function pastedRedirect(back) {
  const { port } = back;
  let fd;
  try {
    fd = openSync("/dev/tty", "r+");
  } catch {
    return { close() {} };
  }
  if (!isatty(fd)) {
    closeSync(fd);
    return { close() {} };
  }
  const input = new ReadStream(fd);
  const lines = createInterface({ input, crlfDelay: Infinity });
  console.error("If your browser is on another machine, it can't reach this one: once you allow git, paste the address it ends on here.");
  lines.on("line", (line) => {
    let u;
    try {
      u = new URL(line.trim());
    } catch {
      u = undefined;
    }
    if (!u || u.origin !== `http://127.0.0.1:${port}`) return console.error(`That isn't the address Alto sent your browser to (http://127.0.0.1:${port}/callback?…). Paste it again.`);
    const [status, text] = back.answer(u);
    if (status !== 200 || !u.searchParams.get("code")) console.error(printable(text));
  });
  input.on("error", () => {});
  return {
    close() {
      lines.close();
      input.destroy();
    },
  };
}

/** Signs in to one file: the person allows git on Alto's page, then the code becomes tokens. */
async function gitSignIn(target, as) {
  const verifier = b64url(crypto.randomBytes(32));
  const state = b64url(crypto.randomBytes(24));
  const back = await loopback(state, as.issuer);
  try {
    const redirect = `http://127.0.0.1:${back.port}/callback`;
    const url = new URL(as.authorization_endpoint);
    const query = {
      response_type: "code",
      client_id: GIT_CLIENT_ID,
      redirect_uri: redirect,
      code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      resource: target.resource,
      state,
    };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    console.error(`Alto: allow git to use ${target.resource} on this page:\n\n  ${url.href}\n`);
    let pasted = { close() {} };
    if (canOpenBrowser()) openInBrowser(url.href);
    else pasted = pastedRedirect(back);
    const code = await back.code.finally(() => pasted.close());
    const t = await gitTokenRequest(as, { grant_type: "authorization_code", code, client_id: GIT_CLIENT_ID, redirect_uri: redirect, code_verifier: verifier, resource: target.resource });
    if (!t.ok) throw new GitError(`Alto didn't sign git in: ${t.description || t.error}`);
    return entryFrom(target, as, GIT_CLIENT_ID, t.body);
  } finally {
    back.close();
  }
}

/** get: a token for the repository, from the cache, refreshed, or signed in for; nothing when it isn't Alto's. */
async function gitGet(cred, pinned) {
  const target = gitTarget(cred, pinned);
  if (!target) return;
  let entry = readEntry(target);
  if (!fresh(entry)) {
    const got = await gitLocked(target.file, GIT_LOCK_WAIT_MS, async (owns) => {
      // Another git may have refreshed or signed in while this one waited.
      let e = readEntry(target);
      if (fresh(e)) return e;
      const as = await gitAuthServer(target.origin);
      if (e?.refresh_token) {
        // A refresh token is spent once: only while the lock is still this helper's.
        if (!owns()) throw new LostLock();
        const t = await unstoppable(async () => {
          const answer = await gitTokenRequest(as, { grant_type: "refresh_token", refresh_token: e.refresh_token, client_id: e.client_id, resource: target.resource });
          if (answer.ok) writeEntry(target, (e = entryFrom(target, as, e.client_id, answer.body)));
          return answer;
        });
        if (t.ok) return e;
        // Refused: drop the tokens only if they are still the ones it spent, never another git's newer ones.
        const now = readEntry(target);
        if (now?.refresh_token !== e.refresh_token && fresh(now)) return now;
        if (now?.refresh_token === e.refresh_token) rmSync(target.file, { force: true });
        console.error(printable(`Alto: git's sign-in to ${target.resource} has ended (${t.description || t.error}).`));
      }
      if (!owns()) throw new LostLock();
      e = await gitSignIn(target, as);
      writeEntry(target, e);
      return e;
    });
    if (!got) throw new GitError("Another git is signing in to this repository. Try again in a moment.");
    entry = got.value;
  }
  process.stdout.write(`username=${GIT_USERNAME}\npassword=${entry.access_token}\npassword_expiry_utc=${Math.floor(entry.expires_at / 1000)}\n`);
}

/**
 * erase: git's answer to a 401 with the token it was given. The token this helper gave is dropped: one that ran out
 * is refreshed next time; one Alto refused while it was good means the grant is gone, so the refresh token goes too
 * and Alto is told (RFC 7009), so the file's Share sheet doesn't list an agent nobody holds. A token this helper
 * didn't give (another helper's, or one it has since replaced) leaves its tokens alone. Without a password (git
 * credential reject by hand), everything for the repository goes.
 */
async function gitErase(cred, pinned) {
  const target = gitTarget(cred, pinned);
  if (!target) return;
  await gitLocked(target.file, 10_000, async () => {
    const e = readEntry(target);
    if (!e) return;
    const given = cred.password;
    if (given !== undefined && given !== e.access_token) return;
    if (given !== undefined && e.expires_at <= Date.now()) {
      writeEntry(target, { ...e, access_token: "", expires_at: 0 });
      return;
    }
    rmSync(target.file, { force: true });
    if (!e.refresh_token) return;
    try {
      const as = await gitAuthServer(target.origin);
      if (as.revocation_endpoint) {
        await gitFetch(as.revocation_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: e.refresh_token, client_id: e.client_id }).toString(),
        });
      }
    } catch {
      // The tokens are gone here; Alto ends an unused grant in 30 days.
    }
  });
}

export async function gitCredential(action, opts) {
  try {
    const pinned = pinnedOrigin(opts.origin ?? "");
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const cred = parseCredential(Buffer.concat(chunks).toString("utf8"));
    if (action === "get") await gitGet(cred, pinned);
    else if (action === "erase") await gitErase(cred, pinned);
    // store: git hands over what worked; the tokens are kept already. Any other action is a newer git's, ignored.
  } catch (e) {
    console.error(printable(`Alto: ${e instanceof GitError ? e.message : `the git credential helper failed: ${e?.message ?? e}`}`));
    process.exit(1);
  }
}
