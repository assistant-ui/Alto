import { googleScopes } from "../dashboard/src/lib/swbn/manifest";
import { randomId } from "./b64";
import {
  CONNECT_TTL_MS,
  PROVIDER_REFUSALS,
  Refusal,
  needsRefresh,
  withCredential,
  type GoogleOptions,
  type Provider,
  type ProviderEnv,
  type RefusalCode,
  type Tokens,
} from "./connections";
import { sha256B64 } from "./oauth";

const refusals = PROVIDER_REFUSALS.google;
const refuse = (code: RefusalCode, message = refusals[code]) => new Refusal(code, message);
const prefix = "https://www.googleapis.com/auth/";
const gmail = "https://gmail.googleapis.com/gmail/v1/users/me";
const calendar = "https://www.googleapis.com/calendar/v3/calendars/primary";

type Client = NonNullable<GoogleOptions["client"]>;
type Pending = GoogleOptions & { state: string; verifier: string; redirectUri: string; at: number };
type Session = GoogleOptions & Tokens & { refresh: string };

function managed(env: ProviderEnv): Client | undefined {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = env;
  if (typeof id === "string" && id && typeof secret === "string" && secret) return { id, secret };
}

async function request(url: string | URL, init: RequestInit) {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw refuse("unavailable");
  }
}

async function exchange(
  client: Client | undefined,
  params: Record<string, string>,
  scopes: string[],
) {
  if (!client) throw refuse("not-configured");
  const body = new URLSearchParams({
    ...params,
    client_id: client.id,
    client_secret: client.secret,
  });
  const res = await request("https://oauth2.googleapis.com/token", { method: "POST", body });
  const t = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (t?.error === "invalid_grant") throw refuse("reconnect");
  if (t?.error === "invalid_client")
    throw refuse("bad-request", "Check the Google client ID and secret, then try again.");
  if (
    !res.ok ||
    typeof t?.access_token !== "string" ||
    !t.access_token ||
    typeof t.expires_in !== "number" ||
    t.expires_in <= 0
  )
    throw refuse("unavailable");
  const granted = typeof t.scope === "string" ? t.scope.split(" ") : [];
  if ((params.code || t.scope !== undefined) && !scopes.every((s) => granted.includes(prefix + s)))
    throw refuse("scope");
  const refresh = t.refresh_token ?? params.refresh_token;
  if (typeof refresh !== "string" || !refresh) throw refuse("reconnect");
  return { access: t.access_token, refresh, expiresAt: Date.now() + t.expires_in * 1000 };
}

export const google: Provider = {
  id: "google",
  label: "Google",
  refusals,
  scopesOf: googleScopes,
  extras: (env) => ({ managed: !!managed(env) }),
  answerHeader: (name) => name === "content-type",
  check(input, scopes, who) {
    const r = input as Partial<{ method: string; url: string; headers: object; body: unknown }>;
    if (
      typeof r?.url !== "string" ||
      r.url.length > 8192 ||
      (r.method ?? "GET") !== "GET" ||
      r.body != null ||
      Object.keys(r.headers ?? {}).length ||
      !URL.canParse(r.url)
    )
      throw refuse("bad-request");
    const url = new URL(r.url);
    const mail = r.url.startsWith(gmail + "/");
    const base = mail ? gmail : calendar;
    const scope = mail ? "gmail.readonly" : "calendar.readonly";
    if (!scopes.includes(scope) || !who.scopes?.includes(scope)) throw refuse("scope");
    const path = (url.origin + url.pathname).slice(base.length);
    if (r.url !== base + path + url.search || url.hash) throw refuse("host");
    const keys = mail
      ? path === "/profile" || path === "/labels"
        ? []
        : path === "/messages"
          ? ["maxResults", "q", "pageToken"]
          : /^\/(messages|threads)\/[a-zA-Z0-9]{6,64}$/.test(path)
            ? ["format", "metadataHeaders"]
            : null
      : path === ""
        ? []
        : path === "/events"
          ? ["timeMin", "timeMax", "maxResults", "singleEvents", "orderBy"]
          : /^\/events\/[a-zA-Z0-9@._+-]{1,1024}$/.test(path)
            ? []
            : null;
    if (!keys || [...url.searchParams.keys()].some((k) => !keys.includes(k)))
      throw refuse("bad-request");
    return { method: "GET", url, headers: new Headers({ accept: "application/json" }), body: null };
  },
  session(store, env) {
    // Invalidate in-flight refreshes and callbacks before a disconnect can yield to network I/O.
    let generation = 0;
    let attempt = 0;
    let refreshing: Promise<Session> | undefined;
    const read = async () => JSON.parse((await store.get("token")) ?? "null") as Session | null;
    const current = (g: number) => {
      if (generation !== g) throw refuse("denied", "The Google connection changed. Try again.");
    };
    async function refresh(s: Session, g: number) {
      const next = {
        ...s,
        ...(await exchange(
          s.client ?? managed(env),
          { grant_type: "refresh_token", refresh_token: s.refresh },
          s.scopes,
        )),
      };
      await store.put("token", JSON.stringify(next), () => generation === g);
      return next;
    }
    return {
      async start(redirectUri, _account, options) {
        const scopes = googleScopes(options?.scopes);
        const client = options?.client ?? managed(env);
        if (!scopes.length) throw refuse("bad-request", "Choose Gmail or Calendar first.");
        if (!client) throw refuse("not-configured");
        if (
          typeof client.id !== "string" ||
          !/^[\w.-]{1,256}\.apps\.googleusercontent\.com$/.test(client.id) ||
          typeof client.secret !== "string" ||
          !/^\S{1,512}$/.test(client.secret)
        )
          throw refuse("bad-request", "Enter a Google Web application client ID and secret.");
        const n = ++attempt;
        const state = randomId(32);
        const verifier = randomId(32);
        const pending: Pending = {
          state,
          verifier,
          redirectUri,
          at: Date.now(),
          scopes,
          ...(options?.client && { client: { id: client.id, secret: client.secret } }),
        };
        const q = new URLSearchParams({
          client_id: client.id,
          redirect_uri: redirectUri,
          state,
          response_type: "code",
          access_type: "offline",
          prompt: "consent select_account",
          scope: ["openid", "email", ...scopes.map((s) => prefix + s)].join(" "),
          code_challenge: await sha256B64(verifier),
          code_challenge_method: "S256",
        });
        await store.put("states", JSON.stringify(pending), () => attempt === n);
        return "https://accounts.google.com/o/oauth2/v2/auth?" + q;
      },
      async finish(query) {
        const n = attempt;
        const p = JSON.parse((await store.get("states")) ?? "null") as Pending | null;
        const code = query.get("code");
        if (
          !code ||
          !p ||
          n !== attempt ||
          p.state !== query.get("state") ||
          Date.now() - p.at >= CONNECT_TTL_MS ||
          (query.has("iss") && query.get("iss") !== "https://accounts.google.com")
        )
          throw refuse("denied", "This Google sign-in expired or changed. Start again.");
        const active = ++attempt;
        store.delete("states");
        const tokens = await exchange(
          p.client ?? managed(env),
          {
            code,
            code_verifier: p.verifier,
            redirect_uri: p.redirectUri,
            grant_type: "authorization_code",
          },
          p.scopes,
        );
        const res = await request("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { authorization: "Bearer " + tokens.access },
        });
        const user = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (
          !res.ok ||
          typeof user?.sub !== "string" ||
          !user.sub ||
          typeof user.email !== "string" ||
          !user.email ||
          user.email_verified !== true
        )
          throw refuse("denied", "Google didn't confirm your email. Sign in again.");
        await store.put(
          "token",
          JSON.stringify({ ...tokens, scopes: p.scopes, client: p.client }),
          () => attempt === active,
        );
        generation++;
        refreshing = undefined;
        return { login: user.email, id: user.sub, scopes: p.scopes, ownClient: !!p.client };
      },
      async send({ url, headers }) {
        const g = generation;
        let s = await read();
        current(g);
        if (!s) throw refuse("not-connected");
        for (let pass = 0; pass < 2; pass++) {
          if (pass || needsRefresh(s)) {
            try {
              s = await (refreshing ??= refresh(s, g).finally(() => {
                if (generation === g) refreshing = undefined;
              }));
            } finally {
              current(g);
            }
          }
          const res = await request(url, {
            headers: withCredential(
              url,
              ["gmail.googleapis.com", "www.googleapis.com"],
              headers,
              s.access,
            ),
          });
          current(g);
          if (res.status !== 401) return res;
          await res.body?.cancel();
          current(g);
        }
        throw refuse("reconnect");
      },
      async end() {
        generation++;
        attempt++;
        refreshing = undefined;
        const s = await read();
        if (!s) return false;
        return (
          await request("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            body: new URLSearchParams({ token: s.refresh }),
          })
        ).ok;
      },
    };
  },
};
