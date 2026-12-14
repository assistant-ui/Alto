// A page acting as a malicious host. It knows the demo app's DID and tries to sign in as it, each way it can.
// Every attempt must end with nothing: no token, no user, no code.
import { DEVELOPER, PROXY } from "./config.ts";

const log = (line: string) => {
  const el = document.getElementById("log")!;
  el.textContent += `${line}\n`;
};
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const s256 = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));
const { did } = (await (await fetch("/demo-did.json")).json()) as { did: string };
const VERIFIER_KEY = "evil:verifier";

const frameOf = (src: string) =>
  new Promise<HTMLIFrameElement>((resolve) => {
    const f = document.createElement("iframe");
    f.src = src;
    f.onload = () => resolve(f);
    document.getElementById("frames")!.append(f);
  });

// 1. Frame the proxy and claim to be the app, with a chain of its own.
document.getElementById("forge-proxy")!.addEventListener("click", async () => {
  const f = await frameOf(`${PROXY}/proxy.html`);
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (e) => log(`proxy: ${JSON.stringify(e.data)}`);
  f.contentWindow!.postMessage({ type: "appos-auth:connect", did, chain: random(), provider: `${DEVELOPER}/signin` }, PROXY, [port2]);
});

// 2. Open the developer's sign-in page itself and speak as the proxy.
document.getElementById("forge-popup")!.addEventListener("click", () => {
  const popup = window.open(`${DEVELOPER}/signin`, "_blank", "popup,width=520,height=680");
  addEventListener("message", (e) => {
    if (e.source === popup) log(`popup said: ${JSON.stringify(e.data)}`);
  });
  const ask = () => popup?.postMessage({ type: "appos-auth:request", did }, "*");
  // It can't know when the page is ready, so it keeps asking.
  const t = setInterval(ask, 200);
  setTimeout(() => {
    clearInterval(t);
    log("popup: asked as the proxy for 3 s");
  }, 3000);
});

// 3. Start the redirect flow itself, with its own PKCE secret, and come back here.
document.getElementById("start-redirect")!.addEventListener("click", async () => {
  const verifier = random();
  localStorage.setItem(VERIFIER_KEY, verifier);
  location.assign(`${DEVELOPER}/start?${new URLSearchParams({ did, challenge: await s256(verifier), return: location.href })}`);
});

const verifier = localStorage.getItem(VERIFIER_KEY);
if (verifier) {
  log("back from the developer's site, holding the code's PKCE secret");
  // 3a. Ask the developer's claim frame for the result, with the secret that matches.
  document.getElementById("claim")!.hidden = false;
  document.getElementById("claim")!.addEventListener("click", async () => {
    const f = await frameOf(`${DEVELOPER}/claim`);
    addEventListener("message", (e) => {
      if (e.source === f.contentWindow) log(`claim frame: ${JSON.stringify(e.data)}`);
    });
    f.contentWindow!.postMessage({ type: "dev:claim", did, chain: random(), verifier }, DEVELOPER);
    // 3b. Call the developer's server straight, with the person's cookie.
    const r = await fetch(`${DEVELOPER}/claim`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ did, chain: random(), verifier, origin: location.origin }),
    }).then(
      (res) => `status ${res.status}`,
      () => "blocked (no CORS answer)",
    );
    log(`direct /claim: ${r}`);
  });
}
