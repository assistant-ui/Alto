export const OAUTH = String.raw`
// Host-owned sign-in (oauth-signin.ts), the file's side: env.alto.oauth(def).token() for the backend, and the supervisor's
// __altoOAuth. The PKCE verifier, the tokens and the last outcome are kept here, in the file's own storage, sealed with
// the host's sealing key for this app; the client is the publisher's (its secrets, under the names def gives) or the one
// the file's owner gave the host. A flow waits OAUTH_FLOW_MS (oauth-signin.ts) for its code.
const OAUTH_FLOW_MS = 10 * 60 * 1000;
// The config names a definition may give (oauth-signin.ts): only a public id may land in an authorize URL.
const CLIENT_ID_NAME = __CLIENT_ID_NAME__;
const CLIENT_SECRET_NAME = __CLIENT_SECRET_NAME__;
const b64url = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/[+]/g, "-").replace(/[/]/g, "_").replace(/=+$/, "");
};
const unb64url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const utf8 = (text) => new TextEncoder().encode(text);
function makeOAuth(state, later) {
  let key;
  const refreshing = new Map();
  let ready = false;
  const exec = (q, ...args) => {
    const sql = state.sql();
    if (!ready) {
      call("exec", sql, "exec", ["CREATE TABLE IF NOT EXISTS _alto_oauth (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)"]);
      // The vault's table before the Alto rename, _appos_oauth: its rows move in once, at this start. A row both have
      // keeps the later write, so a sign-in made by the previous build of the cloud (in a deploy, or after a revert)
      // is never lost to an older one here; then the old table goes. One synchronous turn: it commits whole or not at all.
      const old = call("one", call("exec", sql, "exec", ["SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '_appos_oauth'"]), "one", []);
      if (own(old, "n") > 0) {
        call("exec", sql, "exec", ["INSERT INTO _alto_oauth (name, value, at) SELECT name, value, at FROM _appos_oauth WHERE true ON CONFLICT (name) DO UPDATE SET value = excluded.value, at = excluded.at WHERE excluded.at > _alto_oauth.at"]);
        call("exec", sql, "exec", ["DROP TABLE _appos_oauth"]);
      }
      ready = true;
    }
    return call("exec", sql, "exec", [q, ...args]);
  };
  const aes = async () => {
    if (key) return key;
    const raw = await later((p) => (typeof p.sealKey === "function" ? p.sealKey() : undefined));
    if (!raw) throw new ERROR("unsupported: this host gives no sealing key, so it can't keep a sign-in.");
    return (key = await crypto.subtle.importKey("raw", unb64url(raw), "AES-GCM", false, ["encrypt", "decrypt"]));
  };
  const put = async (name, value) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8("appos-oauth:" + name) }, await aes(), utf8(JSON_STRINGIFY(value))));
    exec("INSERT INTO _alto_oauth (name, value, at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, at = excluded.at", name, b64url(iv) + "." + b64url(ct), Date.now());
  };
  const get = async (name) => {
    let row;
    try {
      row = call("one", exec("SELECT value FROM _alto_oauth WHERE name = ?", name), "one", []);
    } catch {
      return undefined;
    }
    const parts = apply(STRING_SPLIT, own(row, "value"), ["."]);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(parts[0]), additionalData: utf8("appos-oauth:" + name) }, await aes(), unb64url(parts[1]));
      return JSON_PARSE(new TextDecoder().decode(plain));
    } catch {
      return undefined;
    }
  };
  const drop = (name) => void exec("DELETE FROM _alto_oauth WHERE name = ?", name);
  const https = (u) => typeof u === "string" && (apply(STARTS_WITH, u, ["https://"]) || apply(STARTS_WITH, u, ["http://127.0.0.1"]) || apply(STARTS_WITH, u, ["http://localhost"]));
  const checked = (def) => {
    if (!def || typeof def !== "object" || !https(def.authorize) || !https(def.token) || (def.revoke !== undefined && !https(def.revoke))) throw new ERROR("oauth: the client's authorize, token and revoke are https URLs.");
    if (typeof def.clientId !== "string" || !CLIENT_ID_NAME.test(def.clientId)) throw new ERROR("oauth: clientId names a config value ending in _CLIENT_ID (like GOOGLE_CLIENT_ID), not the id.");
    if (def.clientSecret !== undefined && (typeof def.clientSecret !== "string" || !CLIENT_SECRET_NAME.test(def.clientSecret))) throw new ERROR("oauth: clientSecret names a config value ending in _CLIENT_SECRET (like GOOGLE_CLIENT_SECRET), not the secret.");
    if (!IS_ARRAY(def.scopes)) throw new ERROR("oauth: scopes is a list.");
    return def;
  };
  const keyOf = (def) => def.token + "\n" + def.clientId;
  // The publisher's client (its secrets under the names def gives, all of them), else the owner's own on this host.
  const clientOf = async (def) => {
    const env = state.env ?? {};
    const id = env[def.clientId];
    const secret = def.clientSecret ? env[def.clientSecret] : undefined;
    if (typeof id === "string" && id && (!def.clientSecret || (typeof secret === "string" && secret))) return { id, ...(def.clientSecret ? { secret } : {}), own: false };
    const mine = await later((p) => (typeof p.oauthClient === "function" ? p.oauthClient(def.clientId) : undefined));
    if (!mine || typeof mine.id !== "string" || (def.clientSecret && typeof mine.secret !== "string")) return undefined;
    // Only for the token URL and authorize origin the owner gave it for: its secret goes to no other.
    if (mine.token !== def.token || mine.authorize !== new URL(def.authorize).origin) return undefined;
    return { id: mine.id, ...(def.clientSecret ? { secret: mine.secret } : {}), own: true };
  };
  // Over a minute is left of its access token, or the provider named no end.
  const fresh = (t) => typeof t.expires !== "number" || t.expires - 60000 > Date.now();
  // The sign-in, when it is this client's, at this token URL, with every scope def asks for, and still good for a token:
  // one that ran out with nothing to renew it is none, for token() and status() alike. One that can be renewed stays,
  // whatever its provider answers but invalid_grant.
  const tokensOf = async (def, client) => {
    const t = await get("tokens:" + keyOf(def));
    if (!t || !client || t.client !== client.id || t.token !== def.token) return undefined;
    for (let i = 0; i < def.scopes.length; i++) if (!IS_ARRAY(t.scopes) || t.scopes.indexOf(def.scopes[i]) < 0) return undefined;
    return fresh(t) || t.refresh ? t : undefined;
  };
  const exchange = async (def, client, params) => {
    const body = new URLSearchParams(params);
    body.set("client_id", client.id);
    if (client.secret) body.set("client_secret", client.secret);
    // Never on to where a redirect points: a 307 or 308 would send the body, and the client's secret in it, to that host.
    const res = await fetch(def.token, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
    let answer = {};
    try {
      answer = await res.json();
    } catch {}
    return { ok: res.ok, answer: answer && typeof answer === "object" ? answer : {} };
  };
  const status = async (def) => {
    const client = await clientOf(def);
    if (!client) return { status: "needs-client" };
    if (await tokensOf(def, client)) return { status: "signed-in" };
    const error = await get("error:" + keyOf(def));
    if (error) drop("error:" + keyOf(def));
    return { status: "signed-out", own: client.own, ...(typeof error === "string" ? { error } : {}) };
  };
  const revoke = async (url, t) => {
    try {
      const res = await fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: t.refresh ?? t.access }) });
      return res.ok;
    } catch {
      return false;
    }
  };
  const signOut = async (def) => {
    const t = await get("tokens:" + keyOf(def));
    drop("tokens:" + keyOf(def));
    drop("error:" + keyOf(def));
    if (t && def.revoke) await revoke(def.revoke, t);
  };
  // Every sign-in of the file, which is being deleted: no app names them, so each is ended where its row says. A row from
  // before it did (Dec 22, 2026), and not refreshed since, is Google's: no other app signed in then. A row goes only once
  // its provider said it ended the sign-in: when the deletion stops and is tried again, the rest is tried again too, and
  // counted. One that can't be read, or says nowhere to end it, counts as not ended.
  const signOutAll = async () => {
    let ended = 0, failed = 0, name = "";
    for (;;) {
      // Always one row, null after the last: a read that fails throws, so nobody takes it for no more rows.
      name = own(call("one", exec("SELECT (SELECT name FROM _alto_oauth WHERE name LIKE 'tokens:%' AND name > ? ORDER BY name LIMIT 1) AS name", name), "one", []), "name");
      if (name === null) return { ended, failed };
      const t = await get(name);
      const url = t && (t.revoke ?? (t.token === "https://oauth2.googleapis.com/token" ? "https://oauth2.googleapis.com/revoke" : undefined));
      if (url && (await revoke(url, t))) {
        drop(name);
        ended++;
      } else failed++;
    }
  };
  const ops = {
    __proto__: null,
    state: (def) => status(def),
    "sign-out": async (def) => (await signOut(def), status(def)),
    async start(def, input) {
      const client = await clientOf(def);
      if (!client) return { error: "needs-client" };
      exec("DELETE FROM _alto_oauth WHERE name LIKE 'flow:%' AND at < ?", Date.now() - OAUTH_FLOW_MS);
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
      const url = new URL(def.authorize);
      const params = def.params ?? {};
      for (const k of Object.keys(params)) url.searchParams.set(k, params[k]);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", client.id);
      url.searchParams.set("redirect_uri", input.redirectUri);
      if (def.scopes.length) url.searchParams.set("scope", def.scopes.join(" "));
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      await put("flow:" + input.state, { verifier, client: client.id, redirect: input.redirectUri, def, at: Date.now() });
      return { url: url.href };
    },
    async finish(_, input) {
      const flow = await get("flow:" + input.state);
      drop("flow:" + input.state);
      if (!flow || Date.now() - flow.at > OAUTH_FLOW_MS) return { error: "expired" };
      const def = flow.def;
      const fail = async (error) => (await put("error:" + keyOf(def), error), { error });
      if (typeof input.error === "string") return fail(input.error === "access_denied" ? "denied" : "failed");
      const client = await clientOf(def);
      if (!client || client.id !== flow.client) return fail("failed");
      const { ok, answer } = await exchange(def, client, { grant_type: "authorization_code", code: input.code, redirect_uri: flow.redirect, code_verifier: flow.verifier });
      if (!ok || typeof answer.access_token !== "string") return fail("failed");
      if (typeof answer.scope === "string") {
        const got = answer.scope.split(" ");
        for (let i = 0; i < def.scopes.length; i++) if (got.indexOf(def.scopes[i]) < 0) return fail("scope");
      }
      await put("tokens:" + keyOf(def), {
        access: answer.access_token,
        ...(typeof answer.refresh_token === "string" ? { refresh: answer.refresh_token } : {}),
        ...(typeof answer.expires_in === "number" ? { expires: Date.now() + answer.expires_in * 1000 } : {}),
        client: client.id,
        token: def.token,
        ...(def.revoke ? { revoke: def.revoke } : {}),
        scopes: def.scopes,
      });
      drop("error:" + keyOf(def));
      return { ok: true };
    },
  };
  /** A fresh access token for def, refreshed when under a minute is left (one refresh at a time); undefined: not signed in, or it ran out and can't be renewed. */
  const token = async (def) => {
    const client = await clientOf(def);
    const t = await tokensOf(def, client);
    if (!t) return undefined;
    if (!t.refresh || fresh(t)) return t.access;
    const k = keyOf(def);
    if (!refreshing.has(k)) {
      const p = (async () => {
        // Read again: a call that read the tokens before another refresh ended would refresh once more with the
        // refresh token that one rotated away (invalid_grant, which signs the file out).
        const now = await tokensOf(def, client);
        if (!now) return undefined;
        if (!now.refresh || fresh(now)) return now.access;
        const t = now;
        const { ok, answer } = await exchange(def, client, { grant_type: "refresh_token", refresh_token: t.refresh });
        if (!ok) {
          if (answer.error === "invalid_grant") {
            drop("tokens:" + k);
            return undefined;
          }
          throw new ERROR("oauth: the provider's token endpoint refused a refresh (" + (typeof answer.error === "string" ? answer.error.slice(0, 64) : "error") + ").");
        }
        if (typeof answer.access_token !== "string") throw new ERROR("oauth: the provider's token endpoint gave no access token.");
        await put("tokens:" + k, { ...t, ...(def.revoke ? { revoke: def.revoke } : {}), access: answer.access_token, ...(typeof answer.refresh_token === "string" ? { refresh: answer.refresh_token } : {}), ...(typeof answer.expires_in === "number" ? { expires: Date.now() + answer.expires_in * 1000 } : {}) });
        return answer.access_token;
      })();
      refreshing.set(k, p);
      p.then(() => refreshing.delete(k), () => refreshing.delete(k));
    }
    return refreshing.get(k);
  };
  return {
    // A finish carries no definition: the flow kept the one it started with.
    op: (op, def, input) => (op === "sign-out-all" ? signOutAll() : ops[op] ? ops[op](op === "finish" ? undefined : checked(def), input) : { error: "bad-op" }),
    client: (def) => {
      checked(def);
      return freeze({ token: () => token(def) });
    },
  };
}
`;
