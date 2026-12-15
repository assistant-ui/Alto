// The Vercel AI Gateway as appOS answers it: the host @ai-sdk/gateway calls, the key appOS gives an app's server, and
// the gateway's error shape. The cloud (workers/cloud/ai.ts), the sandbox's service worker and the Next.js page shim
// (packages/appos-client/src/next) must agree on all three.

/** The host @ai-sdk/gateway calls by default (https://ai-gateway.vercel.sh/v4/ai). */
export const AI_GATEWAY_HOST = "ai-gateway.vercel.sh";

/** The AI_GATEWAY_API_KEY appOS gives an app's server. It names no account (appOS knows the app), so it is not a secret. */
export const APPOS_GATEWAY_KEY = "appos";

/** An error as the gateway answers one. */
export function gatewayError(status: number, type: string, message: string): Response {
  return Response.json({ error: { message, type } }, { status, headers: { "cache-control": "no-store" } });
}
