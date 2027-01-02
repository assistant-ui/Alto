// Signing in an installed app with the browser's sign-in. Safari's installed apps (on iPhone and iPad, Home Screen web
// apps; on a Mac, Dock web apps) each keep cookies of their own, apart from Safari's, so a sign-in inside one finds no
// Google or accounts session and asks for the password again. Chrome's installed apps share the browser's cookies and
// sign in as a tab does, on Android too (WebAPKs and Trusted Web Activities use Chrome's profile), as do other Android
// browsers' (Samsung Internet, Firefox). (The Storage Access API is no way across: it lets a third-party frame ask for
// its own cookies within one browser's jar, and an installed app's jar is another jar.)
//
// So the app hands its sign-in to Safari, and Safari hands back a code the person pastes in the app:
// 1. The app's Sign in (src/account/sign-in/sign-in.ts signIn) picks the hand-off's name, posts it to /start and, in the same tap
//    (iOS opens another app only from one), opens Safari at /open with it (x-safari-https:). /start runs aui-auth's
//    own login as for a tab, so the sign-in's flow cookie (its PKCE verifier and nonce) is in the app's jar, and writes
//    the hand-off down with the hash of a secret it keeps in an HttpOnly cookie of the app's. The app then shows
//    /api/auth/handoff: paste the code Safari shows; Open Safari again, the link printed, Sign in here instead, Cancel.
// 2. Safari (/open) says to continue only if its person just tapped Sign in in the Alto app (a page that reads no
//    record: Safari may load it before the app's /start lands); the first Continue (this page's own POST, which looks
//    the hand-off up) binds it to a new secret Safari keeps in a cookie (the record has its hash), and Safari goes to
//    accounts, where its session (Google's included) signs in with a tap or none. That Safari may continue again.
// 3. accounts' answer comes back to Safari's /api/auth/callback; carrying that cookie, it is kept with the hand-off
//    instead of signing Safari in, with a long one-time code (125 bits), which that response shows, as do a reload of it
//    and /open again in that Safari, with Copy and "never share it".
// 4. The app takes the answer with that code and its secret cookie (POST /api/auth/handoff; five wrong codes end the
//    hand-off) and runs aui-auth's callback with it in the app's jar, where the flow cookie is: the code is exchanged
//    with its PKCE verifier, and the app is signed in. iOS often starts a Home Screen app over at its start page when
//    it comes back, so the code's page may be gone: a page of the shell or the landing page that finds a hand-off
//    pending (its marker cookie: src/account/sign-in/sign-in.ts resumeHandoff) goes back to it.
//
// Each step is repeatable by the browser that took it: the app's page comes back to its hand-off, and the Safari that
// continued one can continue it again (back out of accounts, a second tap). Once accounts answered, it sees the code
// again there: Chrome's Back from an app that doesn't answer leaves out the page with the code, as nobody pressed
// anything on it. Another browser's Continue on a hand-off already continued ends it, so the app's next Sign in starts
// a new one.
//
// Every cookie that unlocks something stored carries a secret of its own, never the hand-off's name alone: the name is
// in the link anyone can be sent, and its starter knows the sign-in's state. (Safari's cookie once was the name, so the
// starter could ask /api/auth/callback for the code Safari had just shown: review 2614.) No route shows the starter the
// code; it is shown only to the Safari that continued the hand-off and came back from accounts.
//
// The answer is the app's only: it takes the app's secret cookie (made at its tap) and the code Safari showed, once,
// within ten minutes (as the flow cookie lasts), and accounts' code inside is worth nothing without the app's flow
// cookie anyway. Someone who sends a person their own /open link gets a sign-in only if the person signs in there and
// then reads them Safari's code, which Safari says never to share; the person's own app can't take it either, as it
// has another hand-off's secret or none. (A first version had Safari show a code to confirm: whoever sent the link
// chose what it showed. Then Safari asked for the app's code: two steps of copying before signing in.)
//
// A native app (NATIVE_APPS; apps/ios-chat) starts the same hand-off with app=1, and no code is copied. It opens /open in
// the system's sign-in sheet, which has Safari's cookies, and accounts' answer goes to /app?code=… instead of the page
// with the code. iOS hands that address to the app that opened the sheet, without loading it, only when
// /.well-known/apple-app-site-association here names the app by its team and bundle id. The app then posts the code
// with its own secret, as its page would. So another app that starts a hand-off and opens the sheet for it gets
// nothing, and neither does whoever sends someone their /open link: there /app is a page that says to start again, and
// its address has lost the code. Never a scheme of ours (alto…://): any app can claim one, and would be signed in as
// the person after one Continue. /start can't tell which app asks and needn't: the address is fixed, on alto-os.com
// alone (HandoffDeps.native). Elsewhere app=1 changes nothing.
//
// Alto Desktop (harness-sdk's apps/alto-desktop) starts it with desktop=1: its window hands /open to the Mac's default
// browser, whichever that is, so its page says "your browser", and has no Sign in here: Google refuses inside an app.
//
// Its /open carries `back` too: a port of this computer's own and a path nobody can guess, where the app listens for as
// long as the hand-off lives (its src/comes-back.ts). The browser keeps it beside its secret, and its last page goes to
// http://127.0.0.1:<port>/<path>?code=… by itself when the app's link says go=link. (The code is worth nothing without
// the app's secret and flow cookies, and is taken once.) Without go=link, from the first app, it posts the code there
// as a form, which Safari warns about before sending, so there it doesn't. The app takes it from this origin only. The
// page shows the code to copy after a few seconds, or when the person comes back to it, in case nothing took it; where
// it sends nothing, at once. The rule for `back` is the server's (BACK): only ever this computer, never an address
// someone names. A program on the person's own computer could send them an /open link of its own with a `back` it
// listens at, and would be signed in after their Continue, as a program that owns an alto:// scheme would: that is why
// /open says to continue only after a tap in the app. A link from another computer gains nothing: the code goes to the
// computer of whoever continues.
//
// Each step is logged ({src: "alto", event: "handoff", step, h}, h a hash of the hand-off's name, never the name), so
// a hand-off that stops shows where.
import { requestOrigin, sanitizeReturnPath } from "aui-auth";
import { cookieOf } from "../../../cloud/identity/auth/cookies";
import { EXPLORE, page } from "../../members-only";

const HANDOFF = "/api/auth/handoff";
/** The pages' one script (script-src 'self'), built with the landing page from explore/handoff.ts. */
const HANDOFF_SCRIPT = `${EXPLORE}handoff.js`;
const CALLBACK = "/api/auth/callback";
/** Where a native app's hand-off ends: iOS gives this address to NATIVE_APPS alone. */
const NATIVE_END = `${HANDOFF}/app`;
/** Our iPhone apps as Apple names them, <team>.<bundle id>: Countermelody (apps/ios-chat) and Alto (apps/ios). */
const NATIVE_APPS = ["NZVULU4565.com.alto-os.chat", "NZVULU4565.com.alto-os.ios"];
/** /.well-known/apple-app-site-association. Apple keeps a copy for the phones, so a change takes up to a day. */
export const APP_SITE_ASSOCIATION = { webcredentials: { apps: NATIVE_APPS } };
/** A hand-off's name (the app's 16 random bytes, base64url), and aui-auth's state. */
const NAME = /^[A-Za-z0-9_-]{16,64}$/;
const COOKIE_SECONDS = 600;
/** Safari's code: 25 of Crockford's base32 digits (125 bits), shown in five groups of five. */
const DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE = /^[0-9A-HJKMNP-TV-Z]{25}$/;

/** The record of hand-offs (workers/cloud/integrations/renewals.ts, through the cloud's ShellEntry). */
export type HandoffStore = {
  /** false when the name is taken. */
  begin(id: string, value: string, key: string): Promise<boolean>;
  look(id: string): Promise<{ value: string; done: boolean } | null>;
  /**
   * Binds the hand-off to the browser that continues it first (`safari`, the hash of its cookie's secret): "again" for
   * that browser (`had`, the hash from the cookie it holds); null when gone, answered, or another browser's, which ends it.
   */
  continue(id: string, safari: string, had: string | null): Promise<"bound" | "again" | null>;
  /** Keeps that browser's answer with `code`, once: the code kept, for that browser's `safari` only; null for anyone else. */
  keep(id: string, safari: string, result: string, code: string): Promise<string | null>;
  /** The answer for the app holding `key` with the right code, once; a wrong code counts; null when there is none for it. */
  redeem(id: string, key: string, code: string): Promise<{ result: string } | { left: number } | null>;
};

export type HandoffDeps = {
  store: HandoffStore;
  /** aui-auth's own routes (/api/auth/login, /api/auth/callback), as the Worker answers them. */
  auth(request: Request): Promise<Response | null>;
  /** The origin a native app's hand-off ends at, when this is it. */
  native?: string;
  /** What signing in takes besides, for Safari's first page to say (discord-gate.ts); unset: nothing. */
  takes?: string;
};

/** Where Alto Desktop listens, "<port>.<path>": a port above the system's and 32 random bytes, base64url. */
const BACK = /^([1-9][0-9]{3,4})\.([A-Za-z0-9_-]{43})$/;
function backOf(value: string | null | undefined): string | undefined {
  const port = Number(BACK.exec(value ?? "")?.[1]);
  return port >= 1024 && port <= 65535 ? value! : undefined;
}
/** The hand-off's `back` from Safari's `ok` cookie, and whether the app takes the code as a link. */
function backIn(value: string | null | undefined): { back?: string; link: boolean } {
  const [, , port, path, go] = (value ?? "").split(".");
  return { back: backOf(`${port}.${path}`), link: go === "link" };
}
const backUrl = (back: string) => `http://127.0.0.1:${back.replace(".", "/")}`;
/** On the page that goes to the app: where, for the policy the Worker gives the page. It leaves with the answer nowhere. */
export const FORM_TO = "x-alto-form-to";

/** What a hand-off was started with: accounts' page for the flow, its state, where the app goes after, whether the app is a native one, and whether it is Alto Desktop, whose browser may be any. */
type Started = { authorize: string; state: string; back: string; native?: true; desktop?: true };

/**
 * The app's cookies (`wait`: its hand-off's name and secret; `pending`: one waits, for the pages' scripts, naming
 * none) and Safari's (`ok`: the name of the hand-off its person continued, its secret and, for Alto Desktop, its `back` and `go`).
 */
type Kind = "wait" | "pending" | "ok";
function cookieName(request: Request, kind: Kind): string {
  return new URL(requestOrigin(request)).protocol === "https:" ? `__Host-alto.handoff.${kind}` : `alto.handoff.${kind}`;
}
function setCookie(request: Request, kind: Kind, value: string, seconds: number): string {
  const secure = cookieName(request, kind).startsWith("__Host-");
  return `${cookieName(request, kind)}=${value}; Path=/;${kind === "pending" ? "" : " HttpOnly;"} SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
}
const cookie = (request: Request, kind: Kind) => cookieOf(request.headers.get("cookie"), cookieName(request, kind));
const appCookies = (request: Request, wait: string, seconds: number) => [setCookie(request, "wait", wait, seconds), setCookie(request, "pending", seconds ? "1" : "", seconds)];

/** A hand-off's name and the hash of the secret beside it, from the app's `wait` cookie or Safari's `ok`. */
async function secretOf(request: Request, kind: "wait" | "ok"): Promise<{ id: string; key: string } | null> {
  const [id, secret] = (cookie(request, kind) ?? "").split(".");
  return id && secret && NAME.test(id) && NAME.test(secret) ? { id, key: await sha256(secret) } : null;
}

async function sha256(s: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const newCode = () => [...random(25)].map((b) => DIGITS[b & 31]).join("");
/** What was pasted, as the code: spaces, dashes and case don't count, and O, I and L read as 0, 1 and 1. */
const typedCode = (s: string) => s.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "");
const grouped = (code: string) => code.match(/.{1,5}/g)!.join("-");

async function log(step: string, id: string | null | undefined, more: Record<string, string | number | boolean> = {}) {
  const h = id ? (await sha256(id)).slice(0, 8) : null;
  console.log(JSON.stringify({ src: "alto", event: "handoff", step, h, ...more }));
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CODE_STYLE = "margin: 4px 0; color: var(--ink); font: 600 17px/24px ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.05em; overflow-wrap: anywhere";
const SMALL = "font-size: 12px; line-height: 16px; overflow-wrap: anywhere";

function noStore(res: Response, ...cookies: string[]): Response {
  res.headers.set("Cache-Control", "no-store");
  for (const c of cookies) res.headers.append("Set-Cookie", c);
  return res;
}

/** `inApp`: shown in the app itself, which goes on from here. */
function ended(inApp: boolean, ...cookies: string[]): Response {
  return noStore(page(410, `<p>This sign-in has ended. Start it again in the Alto app.</p>${inApp ? `\n<nav><a href="/">Go to Home</a></nav>` : ""}`), ...cookies);
}

async function started(store: HandoffStore, id: string | null | undefined): Promise<(Started & { done: boolean }) | null> {
  if (!id || !NAME.test(id)) return null;
  const r = await store.look(id);
  return r ? { ...(JSON.parse(r.value) as Started), done: r.done } : null;
}

/** Safari's first page: only for someone who just tapped Sign in in the app. */
function askContinue(id: string, takes?: string, back?: string, link = false): Response {
  return noStore(
    page(
      200,
      `<p>${back ? "A program on this computer wants to sign in as you." : "Sign in to the Alto app on this device."}${takes ? ` ${escape(takes)}` : ""}</p>
<p>Only continue if you just ${back ? "pressed Sign in in the Alto app" : "tapped Sign in in the Alto app"}. If you didn't, close this page.</p>
<form method="post" action="${HANDOFF}/open?h=${id}${back ? `&amp;back=${back}${link ? "&amp;go=link" : ""}` : ""}"><nav><button>Continue</button></nav></form>`,
    ),
  );
}

/** Safari's last page: the code to paste in the app. With `back` it goes there first, except in Safari for an app that takes only the form (explore/handoff.ts), and shows the code when nothing took it. */
function showCode(code: string, back?: string, link = false): Response {
  const going = !back
    ? ""
    : link
      ? `<p id="back" data-to="${backUrl(back)}?code=${code}" hidden>Going back to Alto… If it doesn't open, go back until you see a code to copy.</p>\n`
      : `<form id="back" method="post" action="${backUrl(back)}" hidden><input type="hidden" name="code" value="${code}">Going back to Alto…</form>\n`;
  const res = noStore(
    page(
      200,
      `${going}<div id="show">
<p>Copy this code, go back to the Alto app and paste it there.</p>
<p id="code" style="${CODE_STYLE}${back ? "; font-size: 22px; line-height: 30px; margin: 8px 0" : ""}">${grouped(code)}</p>
<nav><button type="button" id="copy">Copy</button></nav>
<p>Never share this code with anyone: it signs the Alto app in as you.</p>
</div>
<script type="module" src="${HANDOFF_SCRIPT}"></script>`,
    ),
  );
  if (back) res.headers.set(FORM_TO, new URL(backUrl(back)).origin);
  return res;
}

/** The app's page: paste the code Safari shows. */
function askCode(request: Request, id: string, h: Started, status = 200, left?: number): Response {
  const open = new URL(`${HANDOFF}/open?h=${id}`, requestOrigin(request)).href;
  const back = new URLSearchParams({ return: h.back });
  const browser = h.desktop ? "your browser" : "Safari";
  const wrong = left === undefined ? "" : `<p>That isn't the code ${browser} showed. ${left === 1 ? "One more try." : `${left} more tries.`}</p>\n`;
  return noStore(
    page(
      status,
      `<p>Sign in with ${browser}, where you're already signed in. ${h.desktop ? "You come back here signed in, or your browser shows a code to paste here." : "Then copy the code it shows and paste it here."}</p>
${wrong}<form method="post" action="${HANDOFF}" style="display: flex; flex-direction: column; align-items: center; gap: 12px; width: 100%">
<input id="code" name="code" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Paste the code" aria-label="Code from ${browser}" style="box-sizing: border-box; width: 100%; height: 44px; padding: 0 12px; border: 0; border-radius: 10px; box-shadow: inset 0 0 0 1px var(--line); background: none; text-align: center; ${CODE_STYLE}">
<nav><button type="button" id="paste" hidden>Paste</button><button>Sign in</button></nav>
</form>
<nav style="margin-top: 16px"><a href="x-safari-${escape(open)}">Open ${browser}</a>${h.desktop ? "" : `<a href="${HANDOFF}/here?${escape(back.toString())}">Sign in here instead</a>`}<a href="${HANDOFF}/cancel?${escape(back.toString())}">Cancel</a></nav>
<p style="${SMALL}">If ${h.desktop ? "it" : "Safari"} doesn't open, open this link there: ${escape(open)}</p>
<script type="module" src="${HANDOFF_SCRIPT}"></script>`,
    ),
  );
}

/** /api/auth/handoff/* and a continuing browser's /api/auth/callback; null for the rest of /api/auth. */
export async function handoffRoute(request: Request, deps: HandoffDeps): Promise<Response | null> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const sameOrigin = () => request.headers.get("origin") === requestOrigin(request);

  // The app's tap: its own hand-off, named by the app, which opens Safari at it as it posts this.
  if (url.pathname === `${HANDOFF}/start`) {
    if (method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    if (!sameOrigin()) return Response.json({ error: "cross_origin" }, { status: 403 });
    const form = new URLSearchParams(await request.text());
    const id = form.get("h") ?? "";
    if (!NAME.test(id)) return Response.json({ error: "bad_request" }, { status: 400 });
    const back = sanitizeReturnPath(form.get("return"));
    const login = await deps.auth(new Request(new URL(`/api/auth/login?${new URLSearchParams({ return: back })}`, url), { headers: request.headers }));
    const authorize = URL.parse(login?.headers.get("location") ?? "");
    const state = authorize?.searchParams.get("state");
    // Not a way to accounts (an origin accounts didn't take: aui-auth's error page): the app signs in at /api/auth/login.
    if (!login || login.status !== 302 || !authorize || !state || !NAME.test(state)) {
      await log("start-no-login", id, { status: login?.status ?? 0 });
      return noStore(Response.json({ error: "no_login" }, { status: 502 }));
    }
    const secret = base64url(random(32));
    let begun: boolean;
    try {
      begun = await deps.store.begin(id, JSON.stringify({ authorize: authorize.href, state, back, ...(deps.native && form.get("app") === "1" && { native: true }), ...(form.get("desktop") === "1" && { desktop: true }) } satisfies Started), await sha256(secret));
    } catch {
      begun = false; // No record to hand off through (a cloud a deploy behind): the app signs in here.
    }
    await log(begun ? "start" : "start-not-begun", id);
    if (!begun) return noStore(Response.json({ error: "no_handoff" }, { status: 503 }));
    const res = Response.json({ ok: true });
    for (const c of login.headers.getSetCookie()) res.headers.append("Set-Cookie", c);
    return noStore(res, ...appCookies(request, `${id}.${secret}`, COOKIE_SECONDS));
  }

  // The app's ways out of a hand-off: sign in here, in its own jar, or not at all (back where it was).
  if ((url.pathname === `${HANDOFF}/here` || url.pathname === `${HANDOFF}/cancel`) && method === "GET") {
    const back = sanitizeReturnPath(url.searchParams.get("return"));
    const to = url.pathname.endsWith("/here") ? `/api/auth/login?${new URLSearchParams({ return: back })}` : back;
    return noStore(new Response(null, { status: 302, headers: { Location: to } }), ...appCookies(request, "", 0));
  }

  // Alto Desktop's /start didn't work (src/account/sign-in/sign-in.ts): the browser it opened has nothing to continue.
  if (url.pathname === `${HANDOFF}/failed` && method === "GET") {
    const back = sanitizeReturnPath(url.searchParams.get("return"));
    return noStore(
      page(503, `<p>The sign-in didn't start. Close the page your browser opened, then go back and sign in again.</p>\n<nav><a href="${escape(back)}">Go back</a></nav>`),
      ...appCookies(request, "", 0),
    );
  }

  // The app's page, and the code pasted in it: its own hand-off, by its cookie.
  if (url.pathname === HANDOFF) {
    if (method !== "GET" && method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    const wait = await secretOf(request, "wait");
    const h = await started(deps.store, wait?.id);
    if (!wait || !h) {
      await log("page-ended", wait?.id, { cookie: !!wait });
      return ended(true, ...appCookies(request, "", 0));
    }
    if (method === "GET") return askCode(request, wait.id, h);
    if (!sameOrigin()) return Response.json({ error: "cross_origin" }, { status: 403 });
    const typed = typedCode(new URLSearchParams(await request.text()).get("code") ?? "");
    const got = await deps.store.redeem(wait.id, wait.key, CODE.test(typed) ? typed : "");
    if (!got) {
      await log("redeem-ended", wait.id);
      return ended(true, ...appCookies(request, "", 0));
    }
    if (!("result" in got)) {
      await log("redeem-wrong", wait.id, { left: got.left });
      return got.left > 0 ? askCode(request, wait.id, h, 400, got.left) : ended(true, ...appCookies(request, "", 0));
    }
    const res = await deps.auth(new Request(new URL(`${CALLBACK}?${got.result}`, url), { headers: request.headers }));
    const to = URL.parse(res?.headers.get("location") ?? "", url);
    // aui-auth's callback: to the return path when signed in, else to its error page with a fixed code.
    await log("finish", wait.id, { status: res?.status ?? 0, error: to?.searchParams.get("error") ?? "" });
    if (!res) return ended(true, ...appCookies(request, "", 0));
    return noStore(new Response(res.body, res), ...appCookies(request, "", 0));
  }

  if (url.pathname === `${HANDOFF}/open`) {
    const id = url.searchParams.get("h");
    if (!id || !NAME.test(id)) return ended(false);
    const back = backOf(url.searchParams.get("back"));
    const link = url.searchParams.get("go") === "link";
    const held = await secretOf(request, "ok");
    // The browser that continued it comes back after accounts answered: the code it was shown.
    const again = async (h: (Started & { done: boolean }) | null) => {
      const code = held?.id === id && h?.done && !h.native ? await deps.store.keep(id, held.key, "", "") : null;
      if (code) await log("code-again", id);
      return code ? showCode(code) : null;
    };
    // The warning reads no record: it needs only the name, and Safari may load it before the app's /start lands.
    if (method === "GET") {
      const shown = held?.id === id ? await again(await started(deps.store, id)) : null;
      if (shown) return shown;
      await log("open", id);
      return askContinue(id, deps.takes, back, link);
    }
    if (method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
    // Only this page's own form continues: another site can't post it for the person.
    if (!sameOrigin()) {
      await log("continue-cross-origin", id);
      return Response.json({ error: "cross_origin" }, { status: 403 });
    }
    const h = await started(deps.store, id);
    const shown = await again(h);
    if (shown) return shown;
    if (!h || h.done) {
      await log("continue-ended", id, { found: !!h });
      return ended(false);
    }
    const secret = base64url(random(32));
    let bound: "bound" | "again" | null;
    try {
      bound = await deps.store.continue(id, await sha256(secret), held?.id === id ? held.key : null);
    } catch {
      bound = null; // A cloud a deploy behind: no continuing.
    }
    await log(bound ? `continue${bound === "again" ? "-again" : ""}` : "continue-taken", id);
    if (!bound) return ended(false);
    const to = new Response(null, { status: 303, headers: { Location: h.authorize } });
    // The same Safari again (back from accounts, a second tap): on to accounts with the secret it has, and where the app listens now.
    const kept = bound === "again" ? cookie(request, "ok")!.split(".")[1]! : secret;
    return noStore(to, setCookie(request, "ok", `${id}.${kept}${h.desktop && back ? `.${back}${link ? ".link" : ""}` : ""}`, COOKIE_SECONDS));
  }

  // Loaded only where iOS didn't hand it to the app: the code leaves the address, and nothing shows it.
  if (url.pathname === NATIVE_END) {
    if (url.search) return noStore(new Response(null, { status: 303, headers: { Location: NATIVE_END } }));
    return noStore(page(410, `<p>This sign-in didn't get back to the app. Close this page and start again in the app.</p>`));
  }

  if (url.pathname === CALLBACK && method === "GET") {
    const ok = await secretOf(request, "ok");
    if (!ok) return null;
    const h = await started(deps.store, ok.id);
    if (!h || h.state !== url.searchParams.get("state")) {
      await log("callback-other-state", ok.id, { found: !!h });
      return null;
    }
    // Kept once, for this Safari's secret only; a reload here shows the same code.
    const code = await deps.store.keep(ok.id, ok.key, url.search.slice(1), newCode());
    await log(code ? "callback-kept" : "callback-not-kept", ok.id, { error: url.searchParams.get("error") ?? "" });
    if (!code) return ended(false, setCookie(request, "ok", "", 0));
    if (h.native && deps.native) return noStore(new Response(null, { status: 302, headers: { Location: `${deps.native}${NATIVE_END}?code=${code}` } }));
    const { back, link } = backIn(h.desktop && cookie(request, "ok"));
    return showCode(code, back, link);
  }
  return null;
}
