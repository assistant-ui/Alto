// The developer's own pages, on the developer's origin. None of them trust the host: the popup trusts only appOS's
// proxy origin (it checked the app's proof), and the claim frame checks the proof itself.
//
//   /signin    the popup: consent naming the app, then the code flow with PKCE and state against the IdP
//   /callback  the popup again: checks state, redeems the code, posts the result to the proxy (window.opener)
//   /claim     a frame in the app (redirect path): checks the app's proof, asks for storage access on a click, and
//              hands the result only to that app's origin, and only for the PKCE secret the flow started with
// The developer's pages must not send Cross-Origin-Opener-Policy: same-origin, or the popup loses its opener.
import { provesOrigin } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { IDP, PROXY, SANDBOXES } from "./config.ts";

const page = document.body.dataset.page;
const $ = (id: string) => document.getElementById(id)!;
const say = (text: string) => ($("status").textContent = text);
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const s256 = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));

/** The apps this developer lets sign in, by DID (served by serve.mjs). */
const apps = async (): Promise<Record<string, string>> => (await fetch("/apps.json")).json();

const CLIENT_ID = "developer-demo";
const FLOW_KEY = "developer:popup-flow";

if (page === "signin") {
  const opener = window.opener as Window | null;
  if (!opener) say("Open this page from an app's Sign in button.");
  else {
    say("Waiting for appOS's sign-in proxy…");
    addEventListener("message", async (e) => {
      // Only appOS's proxy, the window that opened this one: it checked the app's origin before it said this.
      if (e.source !== opener || e.origin !== PROXY) return;
      const d = e.data as { type?: unknown; did?: unknown } | null;
      if (d?.type !== "appos-auth:request" || typeof d.did !== "string") return;
      const did = d.did;
      const name = (await apps())[did];
      $("app").textContent = name ? `${name}` : "An app this developer doesn't know";
      $("did").textContent = did;
      $("consent").hidden = false;
      say("");
      ($("approve") as HTMLButtonElement).disabled = !name;
      $("approve").onclick = async () => {
        const verifier = random();
        const state = random();
        sessionStorage.setItem(FLOW_KEY, JSON.stringify({ verifier, state, did }));
        const q = new URLSearchParams({
          response_type: "code",
          client_id: CLIENT_ID,
          redirect_uri: `${location.origin}/callback`,
          code_challenge: await s256(verifier),
          code_challenge_method: "S256",
          state,
        });
        location.assign(`${IDP}/authorize?${q}`);
      };
      $("reject").onclick = () => {
        opener.postMessage({ type: "appos-auth:result", did, error: "rejected" }, PROXY);
        window.close();
      };
    });
    opener.postMessage({ type: "appos-auth:ready" }, PROXY);
  }
}

if (page === "callback") {
  const q = new URLSearchParams(location.search);
  const flow = JSON.parse(sessionStorage.getItem(FLOW_KEY) ?? "null") as { verifier: string; state: string; did: string } | null;
  sessionStorage.removeItem(FLOW_KEY);
  const opener = window.opener as Window | null;
  if (!flow || q.get("state") !== flow.state || !q.get("code")) say("This sign-in wasn't started here.");
  else if (!opener) say("The window that asked is gone.");
  else {
    const token = await fetch(`${IDP}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code")!, code_verifier: flow.verifier, client_id: CLIENT_ID, redirect_uri: `${location.origin}/callback` }),
    }).then((r) => r.json());
    if (!token.access_token) say(`The provider refused: ${token.error}`);
    else {
      const user = await fetch(`${IDP}/userinfo`, { headers: { authorization: `Bearer ${token.access_token}` } }).then((r) => r.json());
      // To appOS's proxy only, which hands it to the app it verified.
      opener.postMessage({ type: "appos-auth:result", did: flow.did, result: { user, access_token: token.access_token } }, PROXY);
      say("Signed in. You can close this window.");
      setTimeout(() => window.close(), 300);
    }
  }
}

if (page === "claim") {
  let claim: { did: string; chain: string; verifier: string; origin: string } | undefined;
  const fail = (reason: string, to?: string) => {
    say(reason);
    document.body.dataset.state = "refused";
    if (to) window.parent.postMessage({ type: "dev:failed", reason }, to);
  };
  addEventListener("message", async (e) => {
    if (claim || e.source !== window.parent) return;
    const d = e.data as { type?: unknown; did?: unknown; chain?: unknown; verifier?: unknown } | null;
    if (d?.type !== "dev:claim" || typeof d.verifier !== "string") return;
    // The browser names the frame around this one; its proof must hash to that origin.
    if (!(await provesOrigin(e.origin, { did: d.did, chain: d.chain }, SANDBOXES))) return fail(`${e.origin} doesn't prove it is ${String(d.did)}.`);
    claim = { did: d.did as string, chain: d.chain as string, verifier: d.verifier, origin: e.origin };
    const name = (await apps())[claim.did];
    $("go").textContent = `Finish signing in to ${name ?? "this app"}`;
    $("go").hidden = false;
    document.body.dataset.state = "verified";
  });
  $("go").addEventListener("click", async () => {
    if (!claim) return;
    // This frame's own cookie, which the redirect left: third-party here, so it needs the person's click. Asked
    // straight from the click, with nothing awaited first: WebKit counts the click only while it is being handled.
    // A refusal isn't the end: a browser that allows third-party cookies refuses the ask and sends them anyway. The
    // server says when none came.
    const access = document.requestStorageAccess ? document.requestStorageAccess().then(() => "", (e: Error) => e.name) : Promise.resolve("");
    const refused = await access;
    const r = await fetch("/claim", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ did: claim.did, chain: claim.chain, verifier: claim.verifier, origin: claim.origin }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return fail(`${body.error ?? "The developer's server refused."}${refused ? ` (storage access: ${refused})` : ""}`, claim.origin);
    say("Signed in.");
    window.parent.postMessage({ type: "dev:signed-in", result: body }, claim.origin);
  });
  window.parent.postMessage({ type: "dev:claim-ready" }, "*");
}
