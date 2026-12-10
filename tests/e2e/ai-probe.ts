// A tiny app that makes one appos:ai call per click, the way appos-client
// does, and shows the streamed text or the error code, the light or dark
// its frame has, and the last trackpad pinch (ctrl+wheel) it got. For the
// shell's AI tests (ai-setup.spec.ts) and the embed tests (embed.spec.ts,
// embed-color-scheme.spec.ts).
import { BundleBuilder } from "wbn";
import { didKeyFor } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner } from "../../src/lib/swbn/integrity";

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AI Probe</title>
<style>:root{--scheme:light}@media (prefers-color-scheme: dark){:root{--scheme:dark}}</style>
<script>
// Light or dark as the page sees it, from its frame's CSS color-scheme: the media query, and a rule under it.
const scheme = () =>
  "mq:" + (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") +
  " css:" + getComputedStyle(document.documentElement).getPropertyValue("--scheme").trim();
// What the app's first script sees, before its first paint.
window.firstScheme = scheme();
</script></head>
<body><button id="ask">Ask</button><pre id="out"></pre><output id="scheme"></output><output id="pinches">0</output><output id="pinch-at"></output>
<script>
const showScheme = () => (document.getElementById("scheme").textContent = scheme());
showScheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", showScheme);

const pinches = document.getElementById("pinches");
addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  pinches.textContent = String(Number(pinches.textContent) + 1);
  document.getElementById("pinch-at").textContent = Math.round(e.clientX) + "," + Math.round(e.clientY);
}, { passive: false });

document.getElementById("ask").onclick = () => {
  const out = document.getElementById("out");
  out.textContent = "";
  out.dataset.state = "streaming";
  const ch = new MessageChannel();
  ch.port1.onmessage = (e) => {
    const d = e.data;
    if (d.part && d.part.type === "text-delta") out.textContent += d.part.delta;
    else if (d.done) out.dataset.state = "done";
    else if (d.error) { out.textContent = d.error.code + ": " + d.error.message; out.dataset.state = "error"; }
  };
  ch.port1.start();
  window.parent.postMessage({ type: "appos:ai" }, location.ancestorOrigins[0], [ch.port2]);
  ch.port1.postMessage({ op: "stream", model: "probe-model", options: { prompt: [{ role: "user", content: [{ type: "text", text: "ping" }] }] } });
};
</script>`;

/** The probe as an unsigned .wbn (appOS signs it on install). */
export function aiProbeWbn(): Uint8Array {
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html; charset=utf-8" }, HTML);
  b.setPrimaryURL("/");
  return b.createBundle();
}

/** The probe signed with a new did:key, as a host would get it. */
export async function signedAiProbe(): Promise<{ did: string; bytes: Uint8Array }> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(raw);
  return { did, bytes: await signBundle(aiProbeWbn(), did, [webCryptoSigner(pair.privateKey, raw)]) };
}
