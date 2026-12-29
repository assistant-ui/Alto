// The dashboard page's Content-Security-Policy (workers/dashboard/worker.ts).

import { sha256 } from "../../packages/app-bundle/src/swbn/digest";
import { STARTUP } from "./startup";
import { ENTRY_RETRY } from "./entry-retry";
import { REMOTE_BROKER_PATH } from "./src/lib/broker-path";

// Allow only the exact inline scripts the build put in index.html and explore/index.html.
export const scriptHash = async (script: string): Promise<string> => `'sha256-${btoa(String.fromCharCode(...await sha256(new TextEncoder().encode(script))))}'`;
const inline = (await Promise.all([ENTRY_RETRY, STARTUP].map(scriptHash))).join(" ");

/**
 * `apps`: the app origins frames may load from. `issuer`: the accounts issuer
 * sign-out goes through, or undefined while sign-in isn't set up.
 *
 * form-action: the one form is Sign out (src/account/sign-in/sign-out.ts signOut, where its fetch got no answer), a POST to
 * this origin's /api/auth/logout that redirects to accounts' end-session and
 * back. Browsers check a form's redirects against form-action too, so the
 * issuer's origin is listed; nothing else is, but on the sign-in page that posts to Alto Desktop (`formTo`: a port of
 * this computer's, handoff.ts).
 *
 * `scripts`: the hashes of more inline scripts the build made (worker.ts loadFirstPage).
 *
 * `broker`: this host's DBAT broker (dbat.ts, /dbat/frame), the one page of its own the shell frames.
 *
 * REMOTE_BROKERS: the brokers of the other hosts a person's files are on (src/runtime/dbat/remote.ts frameRemote), which the
 * shell frames only from a host's own metadata. Which hosts those are lives in the person's browser, not here (and the
 * service worker serves this page from its cache), so the policy can't name them: it allows the broker's path, and
 * only that, on any https host and on this computer. A host's broker must be at /dbat/frame (frameRemote refuses
 * another path), so no other page of any host can be framed here.
 */
const REMOTE_BROKERS = [`https://*${REMOTE_BROKER_PATH}`, `http://localhost:*${REMOTE_BROKER_PATH}`, `http://127.0.0.1:*${REMOTE_BROKER_PATH}`].join(" ");

export function csp(apps: string, issuer?: string, broker?: string, formTo?: string, scripts?: string): string {
  let accounts = "";
  try {
    if (issuer) accounts = ` ${new URL(issuer).origin}`;
  } catch {
    /* not a URL: forms stay on this origin */
  }
  return [
    "default-src 'self'",
    `script-src 'self' ${inline}${scripts ? ` ${scripts}` : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    // https: for account avatars (Google, GitHub, …); connect-src allows as much.
    "img-src 'self' data: blob: https:",
    // Install from URL fetches bundles from anywhere over https. Hosts are
    // https, or http on this computer (hostOrigin, src/runtime/live-workers/
    // host-client.ts). The voice capability streams to ElevenLabs' realtime
    // socket (src/runtime/capabilities).
    `connect-src 'self' https: http://localhost:* http://127.0.0.1:* wss://api.elevenlabs.io ${apps}`,
    `frame-src ${apps}${broker ? ` ${broker}` : ""} ${REMOTE_BROKERS}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    `form-action 'self'${accounts}${formTo ? ` ${formTo}` : ""}`,
    "frame-ancestors 'none'",
  ].join("; ");
}
