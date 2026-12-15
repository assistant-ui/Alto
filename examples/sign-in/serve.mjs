#!/usr/bin/env node
// The sign-in demo's servers, all local (README.md): it builds the pages' scripts, signs the demo app, and serves
//   http://localhost:4100   a host that runs the app (host.ts)
//   http://localhost:4101   appOS's auth proxy (proxy.ts)
//   http://127.0.0.1:4200   the developer's site: the popup's pages, the redirect's pages, the claim frame (developer.ts)
//   http://127.0.0.1:4300   a dummy identity provider: /authorize, /token, /userinfo, with PKCE (S256) and state
//   http://localhost:4666   a page acting as a malicious host (evil.ts)
// The app runs in the local sandbox, `pnpm sandbox` (port 10032), on its salted origin.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { build } from "vite";
import { provesOrigin } from "../../workers/dashboard/src/lib/swbn/identity.ts";
import { DEVELOPER, EVIL, HOST, IDP, PROXY, SANDBOXES } from "./src/config.ts";

const here = import.meta.dirname;
const repo = resolve(here, "../..");
const out = join(here, "build");

// --- Build the pages' scripts, and sign the app.
await build({
  configFile: false,
  root: here,
  logLevel: "warn",
  build: {
    outDir: out,
    emptyOutDir: true,
    target: "es2022",
    rolldownOptions: {
      input: Object.fromEntries(["host", "proxy", "developer", "evil"].map((n) => [n, join(here, "src", `${n}.ts`)])),
      output: { entryFileNames: "[name].js", chunkFileNames: "[name]-[hash].js", format: "es" },
    },
  },
});
const key = join(here, ".key/demo.pem");
if (!existsSync(key)) {
  mkdirSync(join(here, ".key"), { recursive: true });
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { stdio: "ignore" });
}
const signed = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", join(here, "app"), "--key", key, "--out", join(out, "demo.swbn"), "--build", "1", "--no-build"], { encoding: "utf8" });
const DID = /Signed as (did:key:\S+)/.exec(signed)?.[1];
if (!DID) throw new Error(`Couldn't sign the demo app:\n${signed}`);
const APP_NAME = JSON.parse(readFileSync(join(here, "app/manifest.json"), "utf8")).name;

// --- Helpers
const html = (title, body, script, data = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark;font:15px/1.45 system-ui,sans-serif}body{margin:0;padding:16px;max-width:720px}
h1{font-size:18px;margin:0 0 8px}code{font-size:12px;word-break:break-all}.muted{opacity:.7;font-size:13px}
button{font:inherit;padding:6px 12px}iframe{border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:8px;width:100%}
pre{white-space:pre-wrap;font-size:12px}</style></head>
<body${data}>${body}${script ? `<script type="module" src="/assets/${script}.js"></script>` : ""}</body></html>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const s256 = (v) => createHash("sha256").update(v).digest("base64url");
const cookies = (req) => Object.fromEntries((req.headers.cookie ?? "").split(/;\s*/).filter(Boolean).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));
const readCookie = (req, name) => {
  try {
    return JSON.parse(Buffer.from(cookies(req)[name] ?? "", "base64url").toString());
  } catch {
    return undefined;
  }
};
const cookie = (name, value, attrs) => `${name}=${value === undefined ? "" : b64url(JSON.stringify(value))}; Path=/; HttpOnly; ${attrs}${value === undefined ? "; Max-Age=0" : ""}`;
const body = (req) =>
  new Promise((done) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => done(s));
  });
const send = (res, status, type, data, headers = {}) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
  res.end(data);
};
const page = (res, text, headers) => send(res, 200, "text/html; charset=utf-8", text, headers);
const json = (res, status, data, headers) => send(res, status, "application/json", JSON.stringify(data), headers);
const redirect = (res, to, headers = {}) => {
  res.writeHead(302, { location: to, "cache-control": "no-store", ...headers });
  res.end();
};
function asset(res, path) {
  const file = join(out, path.replace(/^\/assets\//, ""));
  if (!file.startsWith(out) || !existsSync(file)) return send(res, 404, "text/plain", "Not found");
  send(res, 200, file.endsWith(".js") ? "text/javascript" : "application/octet-stream", readFileSync(file));
}
function serve(origin, handle) {
  const { port, hostname } = new URL(origin);
  createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    try {
      if (url.pathname.startsWith("/assets/")) return asset(res, url.pathname);
      await handle(req, res, url);
    } catch (e) {
      send(res, 500, "text/plain", String(e?.stack ?? e));
    }
  }).listen(Number(port), hostname === "localhost" ? "localhost" : hostname);
}

/** What the developer's server and the provider did, for the walkthrough and the browser check (/events.json). */
const events = [];
const note = (who, what) => {
  events.push({ who, what, at: Date.now() });
  console.log(`[${who}] ${what}`);
};

// --- The host
serve(HOST, (req, res, url) => {
  // Readable from anywhere, so appOS can install it too: http://localhost:10031/home?install=http://localhost:4100/demo.swbn
  if (url.pathname === "/demo.swbn") return send(res, 200, "application/octet-stream", readFileSync(join(out, "demo.swbn")), { "access-control-allow-origin": "*" });
  if (url.pathname !== "/") return send(res, 404, "text/plain", "Not found");
  page(
    res,
    html(
      "Demo host",
      `<h1>A host running an appOS app</h1><p class="muted" id="status">Loading…</p>
       <iframe id="app" style="height:560px" title="${esc(APP_NAME)}"></iframe>`,
      "host",
    ),
  );
});

// --- appOS's auth proxy
serve(PROXY, (req, res, url) => {
  if (url.pathname !== "/proxy.html") return send(res, 404, "text/plain", "Not found");
  page(
    res,
    html(
      "appOS sign-in",
      `<style>body{padding:8px;display:flex;gap:10px;align-items:center}</style>
       <button id="signin" hidden>Sign in</button><span class="muted" id="status">Checking the app…</span>`,
      "proxy",
    ),
  );
});

// --- The dummy identity provider
const CLIENTS = { "developer-demo": { name: "Demo Developer", redirects: [`${DEVELOPER}/callback`, `${DEVELOPER}/back`] } };
const USERS = { alice: { sub: "alice", name: "Alice Example", email: "alice@idp.test" }, bob: { sub: "bob", name: "Bob Example", email: "bob@idp.test" } };
const codes = new Map();
const tokens = new Map();
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type" };
serve(IDP, async (req, res, url) => {
  if (req.method === "OPTIONS") return send(res, 204, "text/plain", "", { ...cors, "access-control-allow-methods": "GET, POST" });
  if (url.pathname === "/authorize") {
    const q = url.searchParams;
    const client = CLIENTS[q.get("client_id")];
    const bad = !client
      ? "unknown client"
      : !client.redirects.includes(q.get("redirect_uri"))
        ? "redirect_uri not registered"
        : q.get("response_type") !== "code"
          ? "only response_type=code"
          : q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.get("code_challenge") ?? "")
            ? "PKCE (S256) is required"
            : !q.get("state")
              ? "state is required"
              : undefined;
    if (bad) return send(res, 400, "text/plain", `Dummy IdP: ${bad}`);
    const user = q.get("user");
    if (USERS[user]) {
      const code = b64url(randomBytes(24));
      codes.set(code, { client: q.get("client_id"), redirect: q.get("redirect_uri"), challenge: q.get("code_challenge"), user, exp: Date.now() + 60_000 });
      note("idp", `code issued to ${q.get("redirect_uri")} for ${user}`);
      const to = new URL(q.get("redirect_uri"));
      to.searchParams.set("code", code);
      to.searchParams.set("state", q.get("state"));
      return redirect(res, to.href);
    }
    const links = Object.values(USERS)
      .map((u) => {
        const next = new URLSearchParams(q);
        next.set("user", u.sub);
        return `<p><a id="as-${u.sub}" href="/authorize?${esc(next)}"><button>Sign in as ${esc(u.name)}</button></a></p>`;
      })
      .join("");
    return page(res, html("Dummy IdP", `<h1>Dummy IdP</h1><p>${esc(client.name)} wants to know who you are.</p>${links}`));
  }
  if (url.pathname === "/token" && req.method === "POST") {
    const raw = await body(req);
    const p = (req.headers["content-type"] ?? "").includes("json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    const c = codes.get(p.code);
    codes.delete(p.code);
    const err = (error) => {
      note("idp", `token refused: ${error}`);
      json(res, 400, { error }, cors);
    };
    if (!c || c.exp < Date.now()) return err("invalid_grant");
    if (c.client !== p.client_id || c.redirect !== p.redirect_uri) return err("invalid_grant");
    if (typeof p.code_verifier !== "string" || s256(p.code_verifier) !== c.challenge) return err("invalid_grant: PKCE");
    const token = b64url(randomBytes(24));
    tokens.set(token, c.user);
    note("idp", `token issued for ${c.user}`);
    return json(res, 200, { access_token: token, token_type: "Bearer", expires_in: 3600 }, cors);
  }
  if (url.pathname === "/userinfo") {
    const user = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    return user ? json(res, 200, USERS[user], cors) : json(res, 401, { error: "invalid_token" }, cors);
  }
  send(res, 404, "text/plain", "Not found");
});

// --- The developer's site
const PENDING = "dev_pending";
const FLOW = "dev_flow";
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const returnUrl = (raw) => {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u.href : undefined;
  } catch {
    return undefined;
  }
};
serve(DEVELOPER, async (req, res, url) => {
  const apps = { [DID]: APP_NAME };
  if (url.pathname === "/apps.json") return json(res, 200, apps);
  if (url.pathname === "/events.json") return json(res, 200, events, { "access-control-allow-origin": "*" });
  // The popup's pages. No Cross-Origin-Opener-Policy: the popup keeps its opener, appOS's proxy.
  if (url.pathname === "/signin")
    return page(
      res,
      html(
        "Sign in to Demo Developer",
        `<h1>Demo Developer</h1><p class="muted" id="status"></p>
         <div id="consent" hidden><p><b id="app"></b> wants to sign you in to Demo Developer.</p>
         <p class="muted">appOS checked that this is the app <code id="did"></code>.</p>
         <p><button id="approve">Approve</button> <button id="reject">Reject</button></p></div>`,
        "developer",
        ' data-page="signin"',
      ),
    );
  if (url.pathname === "/callback") return page(res, html("Signing in…", `<p id="status">Signing in…</p>`, "developer", ' data-page="callback"'));
  // The redirect's pages: a real top-level click here (Continue), so browsers don't take the site for a bounce tracker.
  if (url.pathname === "/start" && req.method === "GET") {
    const did = url.searchParams.get("did") ?? "";
    const challenge = url.searchParams.get("challenge") ?? "";
    const back = returnUrl(url.searchParams.get("return"));
    if (!apps[did] || !CHALLENGE.test(challenge) || !back) return send(res, 400, "text/plain", "This sign-in link isn't one this site made.");
    return page(
      res,
      html(
        "Sign in to Demo Developer",
        `<h1>Demo Developer</h1><p><b>${esc(apps[did])}</b> wants to sign you in.</p><p class="muted">App <code>${esc(did)}</code>. You'll come back to ${esc(new URL(back).origin)}.</p>
         <form method="post" action="/start"><input type="hidden" name="did" value="${esc(did)}"><input type="hidden" name="challenge" value="${esc(challenge)}"><input type="hidden" name="return" value="${esc(back)}">
         <button id="continue">Continue to Dummy IdP</button></form>`,
      ),
    );
  }
  if (url.pathname === "/start" && req.method === "POST") {
    const p = Object.fromEntries(new URLSearchParams(await body(req)));
    const back = returnUrl(p.return);
    if (!apps[p.did] || !CHALLENGE.test(p.challenge ?? "") || !back) return send(res, 400, "text/plain", "Bad sign-in.");
    const state = b64url(randomBytes(24));
    const q = new URLSearchParams({ response_type: "code", client_id: "developer-demo", redirect_uri: `${DEVELOPER}/back`, code_challenge: p.challenge, code_challenge_method: "S256", state });
    note("developer", `redirect sign-in started for ${p.did}, back to ${new URL(back).origin}`);
    return redirect(res, `${IDP}/authorize?${q}`, { "set-cookie": cookie(FLOW, { state, did: p.did, challenge: p.challenge, back }, "SameSite=Lax") });
  }
  if (url.pathname === "/back") {
    const flow = readCookie(req, FLOW);
    if (!flow || url.searchParams.get("state") !== flow.state || !url.searchParams.get("code")) return send(res, 400, "text/plain", "This sign-in wasn't started here.");
    note("developer", `code kept in the developer's cookie for ${flow.did}; back to ${new URL(flow.back).origin}`);
    // Its own cookie, readable later from its frame in the app (third-party there): SameSite=None needs Secure.
    return redirect(res, flow.back, {
      "set-cookie": [cookie(PENDING, { code: url.searchParams.get("code"), did: flow.did, challenge: flow.challenge }, "SameSite=None; Secure; Max-Age=600"), cookie(FLOW, undefined, "SameSite=Lax")],
    });
  }
  if (url.pathname === "/claim" && req.method === "GET") {
    return page(res, html("Finish signing in", `<style>body{padding:8px}</style><button id="go" hidden>Finish signing in</button> <span class="muted" id="status"></span>`, "developer", ' data-page="claim"'));
  }
  if (url.pathname === "/claim" && req.method === "POST") {
    const refuse = (status, error) => {
      note("developer", `claim refused: ${error}`);
      json(res, status, { error });
    };
    // Only from this site's own frame: another page can send the person's cookie here too (a cross-site POST).
    if (req.headers.origin !== DEVELOPER || req.headers["sec-fetch-site"] !== "same-origin") return refuse(403, "not from this site's own frame");
    const p = JSON.parse(await body(req));
    const pending = readCookie(req, PENDING);
    if (!pending) return refuse(400, "no sign-in waiting (no cookie)");
    // Checked again here, from what the frame saw: the origin around it, as the browser named it, and its proof.
    if (!(await provesOrigin(p.origin, { did: p.did, chain: p.chain }, SANDBOXES)) || p.did !== pending.did) return refuse(403, "not the app this sign-in is for");
    if (typeof p.verifier !== "string" || s256(p.verifier) !== pending.challenge) return refuse(403, "PKCE secret doesn't match the one this sign-in started with");
    const token = await fetch(`${IDP}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: pending.code, code_verifier: p.verifier, client_id: "developer-demo", redirect_uri: `${DEVELOPER}/back` }),
    }).then((r) => r.json());
    if (!token.access_token) return refuse(400, `provider refused: ${token.error}`);
    const user = await fetch(`${IDP}/userinfo`, { headers: { authorization: `Bearer ${token.access_token}` } }).then((r) => r.json());
    note("developer", `claim handed to ${p.origin} for ${user.sub}`);
    return json(res, 200, { user, access_token: token.access_token }, { "set-cookie": cookie(PENDING, undefined, "SameSite=None; Secure") });
  }
  send(res, 404, "text/plain", "Not found");
});

// --- The malicious host
serve(EVIL, (req, res, url) => {
  if (url.pathname === "/demo-did.json") return json(res, 200, { did: DID });
  if (url.pathname !== "/") return send(res, 404, "text/plain", "Not found");
  page(
    res,
    html(
      "Malicious host",
      `<h1>A malicious host</h1><p class="muted">It knows the app's DID, and tries to sign in as it.</p>
       <p><button id="forge-proxy">1. Frame appOS's proxy with a forged proof</button></p>
       <p><button id="forge-popup">2. Open the developer's popup and speak as the proxy</button></p>
       <p><button id="start-redirect">3. Start the redirect sign-in itself</button> <button id="claim" hidden>3a. Claim the result</button></p>
       <pre id="log"></pre><div id="frames"></div>`,
      "evil",
    ),
  );
});

console.log(`Demo app ${DID}\n  host       ${HOST}\n  proxy      ${PROXY}\n  developer  ${DEVELOPER}\n  provider   ${IDP}\n  malicious  ${EVIL}\nNeeds the sandbox: pnpm sandbox (port 10032).`);
