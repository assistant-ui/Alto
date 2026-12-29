import { WorkerEntrypoint } from "cloudflare:workers";
import { checkEgress, withoutKeys, type Network } from "./egress";
import { gatewayResponse, isAltoGatewayCall, refusalResponse } from "../../ai/gateway";
import { declares, notDeclared, type Api } from "../../../../packages/app-bundle/src/swbn/manifest";
import { aiByRole, builtInRefuses } from "../../roles";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";
import { aiGrant, aiBudget } from "../../ai/budget";

/**
 * globalOutbound for app code: https to the hosts its alto.network lists, or to any public host ("public").
 * An app server's (props.user, the signed-in caller) also reaches Alto's AI gateway: requests to
 * the Vercel AI Gateway host with Alto's key (workers/cloud/ai/gateway.ts), unless its build's alto.apis (props.apis) leaves
 * out "ai": a ceiling the shell keeps for the page too, refused here before any grant or role is read. None for a call
 * that says it is from a file that is only shown (props.cap).
 */
export class Gateway extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const { allow, app, user, apis, cap } = this.ctx.props as { allow: Network; app: string; user?: string; apis?: Api[]; cap?: "viewer" };
    const url = new URL(request.url);
    if (user && isAltoGatewayCall(request)) {
      if (!declares(apis, "ai")) {
        log("ai", { app, status: 403, refused: "not-declared" });
        return refusalResponse({ status: 403, type: "invalid_request_error", code: "not-declared", message: notDeclared("ai") });
      }
      if (cap) {
        log("ai", { app, status: 403, refused: "read-only" });
        return refusalResponse({ status: 403, type: "invalid_request_error", code: "read-only", message: "This file is only shown here, and uses no AI. Open the file to use it." });
      }
      // The person's AI gateway app, when one holds the role, with this server's app as the caller.
      const isCall = /^\/v\d+\/ai\/language-model$/.test(url.pathname) && request.method === "POST";
      const byRole = isCall
        ? await aiByRole(
            this.ctx.exports,
            user,
            app,
            { modelId: request.headers.get("ai-language-model-id"), streaming: request.headers.get("ai-language-model-streaming") === "true", body: request, signal: request.signal },
            aiGrant(this.ctx.exports, user, app),
          )
        : undefined;
      if (byRole) return byRole;
      const res =
        (isCall ? await builtInRefuses(request.headers.get("ai-language-model-id"), aiGrant(this.ctx.exports, user, app)) : undefined) ??
        (await gatewayResponse(request, aiBudget(this.ctx.exports, user, app, (p) => this.ctx.waitUntil(p))));
      log("ai", { app, status: res.status, model: request.headers.get("ai-language-model-id") });
      return res;
    }
    // The rules (workers/cloud/runtime/network/egress.ts): a listed host, or any for "public"; never the platform, a private name, or a
    // name that resolves to a private address. Backends reach Alto services only through env.alto (bindings).
    const verdict = await checkEgress(url, allow);
    if (!verdict.ok) {
      log("egress-blocked", { app, host: url.hostname, why: verdict.reason });
      return new Response(verdict.message, { status: verdict.status });
    }
    // Redirects come back to the app, whose next fetch passes here again, so each hop is checked. Only the checked URL,
    // the method, headers and body go out: never the request's cf options (resolveOverride, cache keys), which would
    // send it somewhere or keep it in a way the check never saw.
    const headers = withoutKeys(new Headers(request.headers), url);
    for (const name of [...headers.keys()]) if (name.startsWith("cf-")) headers.delete(name);
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
    return fetch(url, { method: request.method, headers, body, redirect: "manual" });
  }
}
