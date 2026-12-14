// The demo app. Its origin is a salted label (labelInChain in appOS's swbn/identity.ts): the sandbox answers
// /__appos/proof with { did, chain }, and anyone can hash them and compare the result with this page's origin.
// The demo's other origins, fixed here because this file is signed as it is (serve.mjs).
const PROXY = "http://localhost:4101";
const DEVELOPER = "http://127.0.0.1:4200";
const VERIFIER_KEY = "sign-in-demo:verifier";

const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function showUser(result, how) {
  const u = result.user;
  $("user").hidden = false;
  $("user").textContent = `Signed in as ${u.name} (${u.email}) ${how}.`;
  $("user").dataset.user = u.sub;
  $("user").dataset.how = how;
}

const proof = await fetch("/__appos/proof").then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined);
if (!proof) {
  $("proof").textContent = "none: this copy isn't on a salted origin, so it can't sign in.";
} else {
  $("proof").textContent = `${proof.did} on chain ${proof.chain}`;
  connectProxy();
  $("redirect").disabled = false;
  if (localStorage.getItem(VERIFIER_KEY)) finishRedirect();
}

// --- Popup: appOS's auth proxy, in a frame, over a MessageChannel.
function connectProxy() {
  const frame = $("proxy");
  frame.hidden = false;
  frame.src = `${PROXY}/proxy.html`;
  frame.addEventListener("load", () => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => {
      const d = e.data;
      if (d?.type === "signed-in") showUser(d.result, "with the popup");
      else if (d?.type === "rejected") status("The developer's page said no.");
      else if (d?.type === "refused") status(`The proxy refused this app: ${d.reason}`);
    };
    // Only to the proxy's origin. The proxy checks event.origin against the proof before it speaks for this app.
    frame.contentWindow.postMessage({ type: "appos-auth:connect", ...proof, provider: `${DEVELOPER}/signin` }, PROXY, [port2]);
  });
}

// --- Redirect: the person goes to the developer's site and back. This page keeps the PKCE secret.
$("redirect").addEventListener("click", async () => {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  localStorage.setItem(VERIFIER_KEY, verifier);
  const url = `${DEVELOPER}/start?${new URLSearchParams({ did: proof.did, challenge })}`;
  // The host goes there (an app frame can't navigate the tab) and adds where to come back to.
  parent.postMessage({ type: "demo:redirect", url }, "*");
});

function finishRedirect() {
  $("claim-box").hidden = false;
  const frame = $("claim");
  frame.src = `${DEVELOPER}/claim`;
  addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || e.origin !== DEVELOPER) return;
    const d = e.data;
    if (d?.type === "dev:claim-ready") {
      // The secret goes to the developer's origin only.
      frame.contentWindow.postMessage({ type: "dev:claim", ...proof, verifier: localStorage.getItem(VERIFIER_KEY) }, DEVELOPER);
    } else if (d?.type === "dev:signed-in") {
      localStorage.removeItem(VERIFIER_KEY);
      $("claim-box").hidden = true;
      showUser(d.result, "by redirect");
    } else if (d?.type === "dev:failed") {
      status(`Couldn't finish: ${d.reason}`);
    }
  });
}
