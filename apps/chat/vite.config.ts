// Chat: Alto's assistant as an app (did:web:alto-os.com:apps:chat). It answers with the person's own model and makes
// apps for them through alto.drafts. A static bundle with one LiveWorker (backend/, a package), signed into its feed by
// scripts/app-publish.mjs.
import { mergeConfig } from "vite";
import { appKit } from "../../scripts/apps/app-kit.ts";
import { staticApp } from "../static-app.vite.ts";

// Chat's page takes nothing from anywhere but its own bundle: no script, frame, form, picture or font of another site. What it
// shows is text, and pictures the person attached (data: and blob:). Its calls go to its own origin and, with the app's
// token, straight to the host its file is on (the SDK's fileHost), which can be any host a person keeps files on: so
// connect-src names schemes, not hosts; data: is for a kept picture that is read back as a file. Styles: a part of the kit adds a <style> of its own, hence 'unsafe-inline' there.
const csp = {
  "default-src": "'none'",
  "style-src": "'self' 'unsafe-inline'",
  "img-src": "'self' data: blob:",
  "font-src": "'self'",
  "connect-src":
    "'self' data: https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
  // The sandbox saves files through a same-origin frame so Firefox and WebKit keep Chat's requests open.
  "frame-src": "'self'",
  "form-action": "'none'",
};

// The kit's files, which every app it makes starts with.
export default mergeConfig(staticApp(import.meta.dirname, 10077, { csp }), { plugins: [appKit()] });
