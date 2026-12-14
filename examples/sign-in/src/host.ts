// A host: any page that runs appOS apps, here with @assistant-ui/appos-host. It brings a salt, so the app runs on its
// salted origin, which the app can prove is its own. The host knows the salt and the
// chain; it can refuse or break sign-in, but whatever the developer hands over goes to the app's origin only.
import { embedApp } from "../../../packages/appos-host/src/embed.ts";
import { DEVELOPER, SANDBOX } from "./config.ts";

const SALT_KEY = "demo-host:salt";
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let salt = localStorage.getItem(SALT_KEY);
if (!salt) localStorage.setItem(SALT_KEY, (salt = b64url(crypto.getRandomValues(new Uint8Array(32)))));

const frame = document.getElementById("app") as HTMLIFrameElement;
const say = (text: string) => (document.getElementById("status")!.textContent = text);
const bytes = await fetch("/demo.swbn").then((r) => r.arrayBuffer());
embedApp(frame, {
  src: bytes,
  salt,
  sandbox: SANDBOX,
  onVerified: (app) => say(`${app.name} runs on ${app.origin}`),
  onError: (e) => say(`Couldn't run the app: ${e.message}`),
});

// The app asks the host to take the tab to the developer's site (an app's frame can't). The host adds where to come
// back to: this page, which opens the app again.
addEventListener("message", (e) => {
  const d = e.data as { type?: unknown; url?: unknown } | null;
  if (e.source !== frame.contentWindow || d?.type !== "demo:redirect" || typeof d.url !== "string") return;
  const url = new URL(d.url);
  if (url.origin !== DEVELOPER) return;
  url.searchParams.set("return", location.href);
  location.assign(url.href);
});
