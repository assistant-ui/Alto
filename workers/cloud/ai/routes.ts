import type { CloudExports } from "../platform/rpc";
import { didBatch, forAccount, storageDid } from "../identity/did/did-alias";
import { labelForUrl, parseDid } from "../../../packages/app-bundle/src/swbn/identity";
import { normalizeAppUrl } from "../../../packages/protocol/src/remote-app-url";
import { BodyTooBig, objectBody } from "../platform/bodies";
import { modelCall } from "./gateway";
import { MAX_AI_REQUEST } from "../../../packages/protocol/src/ai-call";
import { parseLimitAlone, parsePolicy } from "./account";
import { aiByRole, builtInRefuses, insteadOf } from "../roles";
import { aiKeysSecret, isAiKey } from "../ai-keys";
import type { AiDecision, AiSummary, SpendLimit } from "../../../packages/ai/src/limits";
import { urlAppReportId } from "../../../packages/protocol/src/error-reports";
import { decidedAt, decidedBy } from "../decided";
import { fail, json } from "../answers";
import { type Env, LIMITS } from "../platform/config";
import { aiBudget, aiGrant } from "./budget";
import { log } from "../platform/log";

/**
 * Whether `app` names an app the shell's AI serves: by its DID, or, an app opened from a URL, by its
 * normalized URL, the identity its grant and limit are kept under on the device too. Such an app has no cloud backend,
 * so only the shell's own calls name it.
 */
function aiApp(app: string): boolean {
  return !!parseDid(app) || normalizeAppUrl(app) === app;
}

/**
 * Settings' AI (the user's own): GET /ai (key saved?, each app's policy and
 * spend today), PUT|DELETE /ai/key, PUT /ai/apps (policies by app), GET
 * /ai/refused (an app server's call refused since a time), GET|PUT /ai/instead (whether another provider may answer
 * an app whose own the AI gateway app has no key for), and POST
 * /ai/call, the shell's own model calls for an app.
 */
export async function aiRoute(request: Request, path: string, user: string, env: Env, exports: CloudExports, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const account = exports.AiAccount.getByName(user);
  const body = () => objectBody(request, MAX_AI_REQUEST);
  try {
    // Each app's grant, limit and spend are kept under the DID its data is (did-alias.ts).
    if (path === "/ai" && request.method === "GET") {
      const s: AiSummary = await account.summary();
      return json({ ...s, apps: await didBatch(exports).forDevices(s.apps) });
    }
    if (path === "/ai/refused" && request.method === "GET") {
      const url = new URL(request.url);
      const app = url.searchParams.get("app") ?? "";
      const since = Number(url.searchParams.get("since"));
      // Only an app server's calls are refused here, and an app from a URL has none (aiApp).
      if (!parseDid(app) || !Number.isFinite(since)) return fail("bad-request", "Name the app and a time.", 400);
      return json({ refused: await account.refusedSince(await storageDid(exports, app), since) });
    }
    if (path === "/ai/key" && request.method === "PUT") {
      const { key } = await body();
      if (!isAiKey(key)) return fail("bad-key", "That doesn't look like an Anthropic API key (sk-ant-…).", 400);
      if (!aiKeysSecret(env)) return fail("unavailable", "This cloud can't store AI keys yet.", 501);
      const saved = await account.setKey(user, key);
      log("ai-key-saved", {});
      return json(saved);
    }
    if (path === "/ai/key" && request.method === "DELETE") {
      await account.clearKey();
      return json({ ok: true });
    }
    if (path === "/ai/apps" && request.method === "PUT") {
      const raw = await body();
      const patch: Record<string, AiDecision | { limit: SpendLimit } | null> = {};
      for (const [did, v] of Object.entries(raw)) {
        const limit = parseLimitAlone(v);
        const p = limit !== undefined ? { limit } : parsePolicy(v);
        if (!aiApp(did) || p === undefined) return fail("bad-policy", `Not a policy for ${did.slice(0, 80)}.`, 400);
        patch[did] = p;
      }
      if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-policy", "Too many apps at once.", 400);
      const { kept, answer } = await forAccount(exports, patch);
      // Limits alone go to a method of their own: an AiAccount still on the version before would take one for a no.
      const alone = Object.entries(kept).filter(([, p]) => p && !("allowed" in p)) as [string, { limit: SpendLimit }][];
      const grants = Object.fromEntries(Object.entries(kept).filter(([, p]) => !p || "allowed" in p)) as Record<string, AiDecision | null>;
      const decided = {
        ...(alone.length ? await account.setLimits(user, Object.fromEntries(alone.map(([did, p]) => [did, p.limit])), decidedAt(request), decidedBy(request)) : {}),
        ...(Object.keys(grants).length ? await account.setPolicies(user, grants, decidedAt(request), decidedBy(request)) : {}),
      };
      return json({ ok: true, decided: answer(decided) });
    }
    // Whether another provider may answer an app whose own the AI gateway app has no key for (roles.ts insteadOf).
    if (path === "/ai/instead" && request.method === "GET") {
      const app = new URL(request.url).searchParams.get("app") ?? "";
      if (!aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      return json(await insteadOf(exports, user, app));
    }
    if (path === "/ai/instead" && request.method === "PUT") {
      const { app, use, name, ok } = await body();
      if (typeof app !== "string" || !aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      if (typeof use !== "string" || !/^[a-z]{1,20}$/.test(use) || typeof name !== "string" || name.length > 40 || typeof ok !== "boolean") return fail("bad-request", "Send { app, use, name, ok }.", 400);
      await account.setInstead(user, await storageDid(exports, app), use, { ok, name });
      return json({ ok: true });
    }
    if (path === "/ai/call" && request.method === "POST") {
      const { app, model, options } = await body();
      if (typeof app !== "string" || !aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      // The person's AI gateway app, when one holds the role (roles.ts): the call as the gateway protocol carries it.
      const byRole = await aiByRole(
        exports,
        user,
        app,
        {
          modelId: typeof model === "string" ? model : null,
          streaming: true,
          body: new TextEncoder().encode(JSON.stringify(options ?? {})),
          signal: request.signal,
        },
        aiGrant(exports, user, app),
      );
      if (byRole) return byRole;
      const modelId = typeof model === "string" ? model : null;
      const res =
        (await builtInRefuses(modelId, aiGrant(exports, user, app))) ??
        (await modelCall({ modelId, streaming: true, options, signal: request.signal }, aiBudget(exports, user, app, waitUntil)));
      // An app from a URL by its origin and label, as error reports name it: never the URL's path.
      log("ai", { app: parseDid(app) ? app : urlAppReportId(app, await labelForUrl(app)), status: res.status, model, via: "shell" });
      return res;
    }
  } catch (e) {
    if (e instanceof BodyTooBig) return fail("too-big", "Send JSON, under 4 MB.", 413);
    if (e instanceof SyntaxError) return fail("bad-request", "Send a JSON object.", 400);
    throw e;
  }
  return fail("not-found", "Not found", 404);
}
