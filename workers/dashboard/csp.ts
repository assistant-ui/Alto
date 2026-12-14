// The dashboard page's Content-Security-Policy (workers/dashboard/worker.ts).

import { sha256 } from "./src/lib/swbn/digest";
import { STARTUP } from "./startup";

// Allow only the exact inline script the build put in index.html.
const startupHash = btoa(String.fromCharCode(...await sha256(new TextEncoder().encode(STARTUP))));

/**
 * `apps`: the app origins frames may load from. `issuer`: the accounts issuer
 * sign-out goes through, or undefined while sign-in isn't set up.
 *
 * form-action: the one form is Sign out (src/lib/cloud.ts signOut), a POST to
 * this origin's /api/auth/logout that redirects to accounts' end-session and
 * back. Browsers check a form's redirects against form-action too, so the
 * issuer's origin is listed; nothing else is.
 *
 * `broker`: this host's DBAT broker (dbat.ts, /dbat/frame), the one page of its own the shell frames.
 */
export function csp(apps: string, issuer?: string, broker?: string): string {
  let accounts = "";
  try {
    if (issuer) accounts = ` ${new URL(issuer).origin}`;
  } catch {
    /* not a URL: forms stay on this origin */
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'sha256-${startupHash}'`,
    "style-src 'self' 'unsafe-inline'",
    // https: for account avatars (Google, GitHub, …); connect-src allows as much.
    "img-src 'self' data: blob: https:",
    // Install from URL fetches bundles from anywhere over https. Hosts are
    // https, or http on this computer (hostOrigin, src/lib/live-workers/
    // host-client.ts). The voice capability streams to ElevenLabs' realtime
    // socket (src/lib/capabilities).
    `connect-src 'self' https: http://localhost:* http://127.0.0.1:* wss://api.elevenlabs.io ${apps}`,
    `frame-src ${apps}${broker ? ` ${broker}` : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    `form-action 'self'${accounts}`,
    "frame-ancestors 'none'",
  ].join("; ");
}
