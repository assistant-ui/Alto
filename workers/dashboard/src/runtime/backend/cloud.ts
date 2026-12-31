import { isGuestApp } from "../../lib/guest";
import { CloudError } from "../../platform/cloud/request";
import { guestOf, appProof, appToken, loadAccount } from "../../account/session";
import { early } from "../../account/early";
import { noAnswer } from "../../platform/cloud/refusal";
import { cloudWord, type CloudSide, type Sending } from "../live-workers/hosts";
import { deviceId } from "../../account/account-resource";
import { DEVICE_HEADER, SHELL_CALL_HEADER } from "../../../../../packages/protocol/src/cloud-headers";
import { shellOnlyCall } from "../../../../../packages/protocol/src/shell-calls";
import { liveWorkerLink } from "../../files/sharing/links";
import { ensureUploaded, forgetUploaded } from "../../apps/install/cloud-bundles";
import { type BackendApp, buildOf, uploadOf, declares } from "./app";

export const BASE = "/api/cloud/app/v1";

/**
 * The URL a backend path goes to, or undefined if it leaves the app's
 * backend namespace (after dot segments and %2e are resolved).
 */
export function backendUrl(path: unknown): URL | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 4096) return undefined;
  if (/[\\\u0000-\u001f]/.test(path)) return undefined;
  let url: URL;
  try {
    url = new URL(BASE + path, location.origin);
  } catch {
    return undefined;
  }
  if (url.origin !== location.origin || !url.pathname.startsWith(`${BASE}/`)) return undefined;
  return url;
}

/** A backend path as the URL resolves it (dot segments gone): what is checked, and what goes on. */
export const pathOf = (url: URL) => url.pathname.slice(BASE.length) + url.search;

/** `guest`: the app whose call it is, where one about a draft made without an account will do. */
export async function checkSignedIn(guest?: string) {
  // The app's token, which goes with every call, is refused to nobody and says so.
  if (early()) return;
  const acct = await loadAccount();
  if (guest !== undefined && guestOf(acct) && isGuestApp(guest)) return;
  if (acct.status === "unavailable" && acct.unreachable) throw new CloudError("unreachable", "Alto can't reach your account right now.");
  // This Alto has no cloud at all (no sign-in configured): an app's server runs in its page, as outside Alto.
  if (acct.status === "unavailable") throw new CloudError("no-cloud", "The Alto cloud is not available here.");
  if (acct.status !== "signed-in") throw new CloudError("signed-out", `Sign in to ${cloudWord()} first.`);
}

export async function token(did: string, fresh = false) {
  await checkSignedIn(did);
  return (await appToken(did, fresh)).token;
}

/** The app's token and its key's proof for one request, `method` to `url`: a proof is good once, so each try signs its own. */
export async function signed(did: string, method: string, url: URL, fresh = false) {
  await checkSignedIn(did);
  const t = await appToken(did, fresh);
  return { bearer: t.token, proof: await appProof(t, method, url) };
}

async function signedFetch(did: string, method: string, url: URL, init: Pick<RequestInit, "headers" | "body" | "signal"> = {}, fresh = false) {
  const { bearer, proof } = await signed(did, method, url, fresh);
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${bearer}`);
  headers.set("dpop", proof);
  return fetch(url, { ...init, method, headers, credentials: "omit", cache: "no-store", redirect: "manual" });
}

export const jsonError = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json" } });

async function clientHeaders(app: BackendApp, h: Headers) {
  h.set("x-alto-client-version", encodeURIComponent(app.version ?? "0"));
  if (app.build !== undefined) h.set("x-alto-client-build", String(app.build));
  h.set("x-alto-client-hash", await buildOf(app));
  h.set(DEVICE_HEADER, deviceId());
}

/** Sends one handle request to the cloud with the app's token and build. */
export async function sendToCloud(app: BackendApp, url: URL, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal, sending?: Sending) {
  const h = new Headers(headers);
  await clientHeaders(app, h);
  /** Whether the call itself went out, and wasn't refused for want of its build. */
  let sent = false;
  const say: Sending = (now) => (sending?.(now), void (sent = now));
  const go = (fresh = false) => (say(true), signedFetch(app.did, method, url, { headers: h, body, signal }, fresh));
  try {
    // Signed out: say so before uploading the bundle for nothing; signed in, mint the token and check the bundle in parallel.
    const path = url.pathname.slice(BASE.length);
    // Of a guest's, only their drafts: a new one is made by makeBegun alone.
    await checkSignedIn(path.startsWith("/actor/") ? app.did : undefined);
    // Nor does the shell's own look at who is on a file need the build (callByDid): it doesn't wait for one going up.
    const aboutFile = headers.has(SHELL_CALL_HEADER) && /^\/actor\/[^/]+\/_(?:info|members)$/.test(path);
    const needsUpload = !(method === "GET" && /^\/(actors|trash)$/.test(path)) && !shellOnlyCall(path, method) && !aboutFile;
    await Promise.all([token(app.did, false), needsUpload && ensureUploaded(app.did, uploadOf(app)), app.added && tellAgreed(app)]);
    let res = await go();
    // The cloud lost this build since this page saw it there (ensureUploaded): whatever the call, it goes up again, once.
    if (res.status === 409) {
      const said = (await res.clone().json().catch(() => null)) as { error?: string; hash?: string } | null;
      const hash = await buildOf(app);
      if (said?.error === "bundle-unknown" && (said.hash || hash) === hash) {
        say(false);
        forgetUploaded(app.did, hash);
        await ensureUploaded(app.did, uploadOf(app));
        res = await go();
      }
    }
    // An expired or rotated token: once more with a new one.
    return res.status === 401 ? await go(true) : res;
  } catch (e) {
    if (signal.aborted) throw e;
    // `unsent`: said before the call went out (who is signed in, the app's token, its build), so nothing was done.
    if (e instanceof CloudError) return Response.json({ error: e.code, message: e.message, unsent: true }, { status: e.code === "signed-out" ? 401 : e.code === "removed" ? 410 : 503 });
    return Response.json({ error: "cloud-unavailable", message: e instanceof TypeError ? noAnswer() : e instanceof Error ? e.message : String(e), ...(!sent && { unsent: true }) }, { status: 503 });
  }
}

/** The cloud as the LiveWorker router sees it, for one app. */
export function cloudSide(app: BackendApp): CloudSide {
  return {
    fetch: (path, init) =>
      sendToCloud(app, backendUrl(path)!, init.method, init.headers ?? new Headers(), init.body, init.signal ?? new AbortController().signal, init.sending),
    signedIn: async () => (await loadAccount()).status === "signed-in",
    declared: async () => declares(app),
    link: async (id) => liveWorkerLink(app.did, id, await buildOf(app)),
  };
}

/** What was told of `agree` here, by account and app: once is enough, the cloud keeps it. */
const agreedTold = new Map<string, Promise<boolean>>();
/** How long an app's first call waits for tellAgreed. */
const AGREED_WAIT_MS = 5_000;

/**
 * Tells the cloud the person said yes to the app knowing who they are: they added it, or, with
 * `file`, pressed in one of its files someone shared with them. Once per account and app on this device.
 */
export async function tellAgreed(app: BackendApp, file?: string): Promise<void> {
  const acct = await loadAccount();
  if (acct.status !== "signed-in") return;
  const key = `alto:agreed:${acct.user.id}:${app.did}`;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    // Storage blocked: told again next time.
  }
  let told = agreedTold.get(key);
  if (!told) {
    const url = new URL(`${BASE}/agree`, location.origin);
    if (file) url.searchParams.set("file", file);
    told = signedFetch(app.did, "POST", url)
      .then(async (res) => res.ok && ((await res.json()) as { agreed?: boolean }).agreed === true)
      .catch(() => false);
    agreedTold.set(key, told);
    void told.then((ok) => {
      if (!ok) return agreedTold.delete(key);
      try {
        localStorage.setItem(key, "1");
      } catch {
        // Storage blocked: this page's own note stands.
      }
    });
  }
  await Promise.race([told, new Promise((done) => setTimeout(done, AGREED_WAIT_MS))]);
}

export async function sendByDid(did: string, id: string, call: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const url = backendUrl(`/actor/${id}/${call}`);
  if (!url) throw new CloudError("bad-path", "Not a file in the cloud.");
  const headers = new Headers({ [SHELL_CALL_HEADER]: "1" });
  if (body !== undefined) headers.set("content-type", "application/json");
  const go = (fresh = false) => signedFetch(did, method, url, { headers, body: JSON.stringify(body), signal }, fresh);
  const res = await go();
  // An expired or rotated token: once more with a new one.
  return res.status === 401 ? go(true) : res;
}
