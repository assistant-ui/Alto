import type { CloudExports } from "../platform/rpc";
import type { CallBudget, Refusal } from "./gateway";
import { storageDid } from "../identity/did/did-alias";
import type { AiGrant } from "../roles";
import { NO_KEY_MESSAGE, overLimitMessage } from "../../../packages/ai/src/limits";
import type { InsteadAnswers } from "../../../packages/ai/src/providers";

const REFUSALS: Record<string, (limit?: number | null, spent?: number) => Refusal> = {
  ask: () => ({ status: 403, type: "invalid_request_error", code: "ask", message: "The user hasn't allowed AI for this app yet. Alto is asking them." }),
  denied: () => ({ status: 403, type: "invalid_request_error", code: "denied", message: "AI is turned off for this app. The user can turn it on in Alto Settings." }),
  "no-key": () => ({ status: 403, type: "invalid_request_error", code: "no-key", message: NO_KEY_MESSAGE }),
  "over-limit": (limit, spent) => ({ status: 429, type: "rate_limit_exceeded", code: "over-limit", message: overLimitMessage(limit ?? null, spent) }),
};

/**
 * The person's AI grant for `app` alone, for a call their AI gateway app serves (roles.ts aiByRole): its refusal, or what
 * they said to another provider answering it.
 * The grant, like the limit and the spend below, is the app's under the DID its data is kept by (did-alias.ts).
 */
export function aiGrant(exports: CloudExports, user: string, app: string): AiGrant {
  const account = exports.AiAccount.getByName(user);
  return {
    async ask() {
      const r: { refused: string } | { ok: true; instead: InsteadAnswers } = await account.grant(await storageDid(exports, app));
      return "refused" in r ? REFUSALS[r.refused]!() : { instead: r.instead };
    },
    async refusedProvider(asked) {
      await account.refusedProvider(await storageDid(exports, app), asked);
    },
  };
}

/**
 * One user's call for one app: their policy and key, its hold while it runs, and its spend after. `waitUntil` is the
 * request's: a call the client walked away from ends after its response is gone, and is still charged.
 */
export function aiBudget(exports: CloudExports, user: string, app: string, waitUntil: (p: Promise<unknown>) => void): CallBudget {
  const account = exports.AiAccount.getByName(user);
  let hold = 0;
  return {
    async authorize(cost) {
      const r: { apiKey: string; maxOutputTokens: number; held: number } | { refused: string; limit?: number | null; spent?: number } = await account.begin(await storageDid(exports, app), cost);
      if (!("apiKey" in r)) return REFUSALS[r.refused](r.limit, r.spent);
      hold = r.held;
      return { apiKey: r.apiKey, maxOutputTokens: r.maxOutputTokens, held: r.held };
    },
    async end(micros) {
      const ended: Promise<void> = account.end(await storageDid(exports, app), hold, micros);
      waitUntil(ended);
      await ended;
    },
  };
}
