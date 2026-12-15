// A dummy Google for Google Calendar Connector (README.md): OAuth with PKCE, the client secret, refresh tokens, and a
// few Calendar events around today. serve.mjs runs it for appOS; a check script can start it itself.
//
//   /authorize                                         sign-in and consent in the browser (PKCE S256 and state required)
//   /token                                             authorization_code and refresh_token, the client's secret checked
//   /calendar/v3/calendars/primary[/events[/<id>]]     for a bearer token it issued
//   /events.json                                       what it did
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

/**
 * Starts the dummy on `origin` (http://127.0.0.1:<port>). `client`: { id, secret }; `redirects`: the redirect URIs it
 * takes; `files`: more paths it serves, { "/x.swbn": () => bytes }, open to every origin.
 */
export function startDummyGoogle({ origin = "http://127.0.0.1:4310", client, redirects, files = {} }) {
  const CLIENT = client;
  const REDIRECTS = redirects;
  const ORIGIN = origin;
  const USERS = { alice: { email: "alice@dummy.test", name: "Alice Example" }, bob: { email: "bob@dummy.test", name: "Bob Example" } };
  const codes = new Map();
  const access = new Map();
  const refresh = new Map();
  const log = [];
  const note = (what) => {
    log.push({ what, at: Date.now() });
    console.log(`[dummy google] ${what}`);
  };
  const b64url = (b) => Buffer.from(b).toString("base64url");
  const s256 = (v) => createHash("sha256").update(v).digest("base64url");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const send = (res, status, type, body, headers = {}) => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers });
    res.end(body);
  };
  const json = (res, status, body) => send(res, status, "application/json", JSON.stringify(body));
  const body = (req) => new Promise((done) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => done(s));
  });

  /** The events around today, in this machine's time zone. */
  function events() {
    const at = (days, h, m) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + days);
      d.setHours(h, m);
      return d.toISOString();
    };
    const date = (days) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const timed = (id, summary, days, h, m, mins, extra = {}) => ({ id, status: "confirmed", summary, start: { dateTime: at(days, h, m) }, end: { dateTime: new Date(Date.parse(at(days, h, m)) + mins * 60_000).toISOString() }, htmlLink: `https://calendar.google.com/event?eid=${id}`, ...extra });
    return [
      timed("ev1", "Standup", 0, 9, 30, 15, { location: "Video call" }),
      timed("ev2", "Lunch with Ana", 0, 12, 30, 60, { location: "Tartine, 18th St", description: "Bring the slides." }),
      { id: "ev3", status: "confirmed", summary: "Trip to Lisbon", start: { date: date(1) }, end: { date: date(3) }, htmlLink: "https://calendar.google.com/event?eid=ev3" },
      timed("ev4", "Design review", 3, 15, 0, 45, { description: "The connector's consent screen." }),
      timed("ev5", "Cancelled sync", 2, 10, 0, 30, { status: "cancelled" }),
    ];
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, ORIGIN);
    try {
      if (Object.hasOwn(files, url.pathname)) return send(res, 200, "application/octet-stream", files[url.pathname](), { "access-control-allow-origin": "*" });
      if (url.pathname === "/events.json") return send(res, 200, "application/json", JSON.stringify(log), { "access-control-allow-origin": "*" });
      if (url.pathname === "/authorize") {
        const q = url.searchParams;
        const bad =
          q.get("client_id") !== CLIENT.id ? "unknown client"
          : !REDIRECTS.includes(q.get("redirect_uri")) ? "redirect_uri not registered"
          : q.get("response_type") !== "code" ? "only response_type=code"
          : q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.get("code_challenge") ?? "") ? "PKCE (S256) is required"
          : !q.get("state") ? "state is required"
          : !(q.get("scope") ?? "").split(" ").includes(SCOPE) ? "scope must include calendar.readonly"
          : undefined;
        if (bad) return send(res, 400, "text/plain", `Dummy Google: ${bad}`);
        const back = new URL(q.get("redirect_uri"));
        if (q.get("deny")) {
          back.search = new URLSearchParams({ error: "access_denied", state: q.get("state") }).toString();
          return send(res, 302, "text/plain", "", { location: back.href });
        }
        const user = q.get("user");
        if (USERS[user]) {
          const code = b64url(randomBytes(24));
          codes.set(code, { redirect: q.get("redirect_uri"), challenge: q.get("code_challenge"), user, exp: Date.now() + 120_000 });
          note(`code issued for ${user}`);
          back.search = new URLSearchParams({ code, state: q.get("state"), scope: SCOPE }).toString();
          return send(res, 302, "text/plain", "", { location: back.href });
        }
        const link = (k, v, text) => {
          const next = new URLSearchParams(q);
          next.set(k, v);
          return `<p><a id="${esc(`${k}-${v}`)}" href="/authorize?${esc(next)}">${esc(text)}</a></p>`;
        };
        return send(
          res,
          200,
          "text/html; charset=utf-8",
          `<!doctype html><meta charset="utf-8"><title>Dummy Google</title><body style="font:15px system-ui;padding:20px"><h1>Dummy Google</h1>
  <p>Google Calendar Connector wants to <b>see your calendars and events</b> (read-only).</p>
  ${Object.entries(USERS).map(([k, u]) => link("user", k, `Allow as ${u.name}`)).join("")}${link("deny", "1", "Cancel")}</body>`,
        );
      }
      if (url.pathname === "/token" && req.method === "POST") {
        const p = Object.fromEntries(new URLSearchParams(await body(req)));
        const refuse = (error) => {
          note(`token refused: ${error}`);
          json(res, 400, { error });
        };
        if (p.client_id !== CLIENT.id || p.client_secret !== CLIENT.secret) return refuse("invalid_client");
        if (p.grant_type === "authorization_code") {
          const c = codes.get(p.code);
          codes.delete(p.code);
          if (!c || c.exp < Date.now() || c.redirect !== p.redirect_uri) return refuse("invalid_grant");
          if (typeof p.code_verifier !== "string" || s256(p.code_verifier) !== c.challenge) return refuse("invalid_grant");
          const a = b64url(randomBytes(24));
          const r = b64url(randomBytes(24));
          access.set(a, { user: c.user, exp: Date.now() + 3600_000 });
          refresh.set(r, c.user);
          note(`tokens issued for ${c.user}`);
          return json(res, 200, { access_token: a, refresh_token: r, expires_in: 3600, token_type: "Bearer", scope: SCOPE });
        }
        if (p.grant_type === "refresh_token") {
          const user = refresh.get(p.refresh_token);
          if (!user) return refuse("invalid_grant");
          const a = b64url(randomBytes(24));
          access.set(a, { user, exp: Date.now() + 3600_000 });
          note(`token refreshed for ${user}`);
          return json(res, 200, { access_token: a, expires_in: 3600, token_type: "Bearer", scope: SCOPE });
        }
        return refuse("unsupported_grant_type");
      }
      const api = /^\/calendar\/v3\/calendars\/primary(?:\/events(?:\/([^/]+))?)?$/.exec(url.pathname);
      if (api) {
        const t = access.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
        if (!t || t.exp < Date.now()) return json(res, 401, { error: { code: 401, message: "Invalid Credentials" } });
        const user = USERS[t.user];
        if (!url.pathname.includes("/events")) return json(res, 200, { id: user.email, summary: user.email, timeZone: "UTC" });
        const all = events();
        if (api[1]) {
          const e = all.find((x) => x.id === decodeURIComponent(api[1]));
          note(`event ${api[1]} read for ${t.user}`);
          return e ? json(res, 200, e) : json(res, 404, { error: { code: 404, message: "Not Found" } });
        }
        const min = url.searchParams.get("timeMin");
        const max = url.searchParams.get("timeMax");
        const startOf = (e) => Date.parse(e.start.dateTime ?? `${e.start.date}T00:00:00`);
        const items = all.filter((e) => (!min || startOf(e) >= Date.parse(min) - 86_400_000) && (!max || startOf(e) < Date.parse(max)));
        note(`events listed for ${t.user}: ${items.length}`);
        return json(res, 200, { kind: "calendar#events", items });
      }
      send(res, 404, "text/plain", "Not found");
    } catch (e) {
      send(res, 500, "text/plain", String(e?.stack ?? e));
    }
  });
    server.listen(Number(new URL(ORIGIN).port), "127.0.0.1");
    return { log, close: () => server.close() };
}
