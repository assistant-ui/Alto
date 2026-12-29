// The user's AI in their Alto account (workers/cloud/ai/account.ts), when signed
// in: one AI key, saved in Settings and synced there encrypted, and each
// app's grant and spend limit. Signed in, the shell's own AI calls go
// through the cloud too (cloudModel), so both paths spend one key against
// one limit per app; signed out, the shell calls the provider with the key
// on this device and meters locally (src/lib/ai-budget.ts).
import { loadAccount } from "../account/session";
import { RefusalError, answeredBody } from "../platform/cloud/refusal";
import { accountResource, decisionPut, type Clicked } from "../account/account-resource";
import { moveSignedOutGrants } from "../runtime/permissions/permissions";
import { flush } from "../runtime/permissions/grant-outbox";
import { CapabilityError, OtherProviderError } from "../runtime/capabilities/errors";
import { forgetAnthropicKey, loadAiSettings } from "../runtime/capabilities/settings";
import { keyId } from "./key-id";
import type { ShellModel } from "../runtime/capabilities/ai";

export type { AppPolicy as CloudPolicy, AiSummary as CloudAi } from "../../../../packages/ai/src/limits";
import { DEFAULT_LIMIT, type AiDecision, type AppPolicy as CloudPolicy, type AiSummary as CloudAi, type SpendLimit } from "../../../../packages/ai/src/limits";
import type { OtherProvider } from "../../../../packages/ai/src/providers";

const ai = accountResource<CloudAi>("ai");

export const onCloudAiChanged = ai.onChanged;
/** The account's AI: key saved?, policies and spend today. Null signed out. */
export const loadCloudAi = ai.load;

/**
 * Takes this device's copy of the account's key away: until Dec 27, 2026, a key saved signed in was written here too, as
 * it was typed, and whoever had the device could go on using it signed out. Only that very key (keyId): another one was
 * saved signed out and is nowhere else.
 */
export async function dropKeyCopy(): Promise<void> {
  const { anthropicKey } = await loadAiSettings();
  if (!anthropicKey) return;
  const [account, cloud] = await Promise.all([loadAccount(), loadCloudAi()]);
  if (account.status !== "signed-in" || !cloud?.key.is) return;
  if ((await keyId(account.user.id, anthropicKey)) === cloud.key.is) await forgetAnthropicKey(anthropicKey);
}

/** Saves the key in the account (encrypted there), and nowhere on this device. Throws the cloud's refusal. */
export async function saveCloudKey(key: string): Promise<void> {
  await ai.call("repeatable", "/key", { method: "PUT", body: JSON.stringify({ key }) }).finally(() => loadCloudAi(true));
  await dropKeyCopy().catch(() => {});
}

/** Takes the key out of the account. Throws the cloud's refusal. */
export async function removeCloudKey(): Promise<void> {
  await ai.call("repeatable", "/key", { method: "DELETE" }).finally(() => loadCloudAi(true));
}

/**
 * Sets (or, null, forgets: ask again) an app's AI grant and limit in the account, as `as` (the user id it was made
 * under: the cloud refuses it, "other-user", when someone else is signed in). `at`: when the person made it; the
 * account takes it only if no later decision stands there. Resolves with the decision that stands after (this one,
 * or the later one), which the kept answer takes before this resolves. Throws the account's refusal, with its code.
 */
export async function putAiPolicy(did: string, policy: AiDecision | { limit: SpendLimit } | null, as: string, clicked: Clicked): Promise<CloudPolicy | null> {
  const stands = standing<CloudPolicy>(await ai.call("repeatable", ...decisionPut("/apps", { [did]: policy }, as, clicked)), did, policy && "allowed" in policy ? { limit: DEFAULT_LIMIT, ...policy } : null);
  takeAiPolicy(as, did, stands);
  void loadCloudAi(true);
  return stands;
}

/**
 * The decision that stands for `did` after a PUT …/apps: the account's answer's (decided), or, from a cloud that
 * doesn't answer one, the one sent.
 */
export function standing<P>(body: unknown, did: string, sent: P | null): P | null {
  const decided = (body as { decided?: Record<string, P | null> } | null)?.decided;
  return decided && Object.hasOwn(decided, did) ? (decided[did] ?? null) : sent;
}

/** The kept answer takes a policy the account took (here, or in another tab: grant-outbox.ts). */
export function takeAiPolicy(as: string, did: string, policy: CloudPolicy | null): void {
  ai.patch(as, (s) => {
    s.apps[did] = { spent: s.apps[did]?.spent ?? 0, policy };
  });
}

/**
 * Signed in, once per page: a copy of the account's key goes from this device (dropKeyCopy), this device's signed-out grants move into the outbox (src/runtime/permissions/permissions.ts
 * moveSignedOutGrants), and the outbox sends what waits (src/runtime/permissions/grant-outbox.ts). The key on this device never goes
 * to the account unasked: only Settings saves it.
 */
let synced: Promise<void> | undefined;
export function syncAi(): Promise<void> {
  synced ??= (async () => {
    const account = await loadAccount();
    if (account.status !== "signed-in") return;
    void dropKeyCopy().catch(() => {});
    await moveSignedOutGrants(account.user.id);
    await flush();
  })().catch(() => {});
  return synced;
}

/** What to ask before another provider answers the app, and what the person said to it before; null: nothing to ask. */
export const loadInstead = (did: string): Promise<{ question: OtherProvider; answer?: boolean } | null> => ai.call("repeatable", `/instead?app=${encodeURIComponent(did)}`);

/** Lets the provider `use` answer the app where its own has no key, or not. Throws the cloud's refusal. */
export async function putInstead(did: string, { use, name }: Pick<OtherProvider, "use" | "name">, ok: boolean): Promise<void> {
  await ai.call("repeatable", "/instead", { method: "PUT", body: JSON.stringify({ app: did, use, name, ok }) }).finally(() => loadCloudAi(true));
}

const CODES: Record<string, CapabilityError["code"]> = {
  "no-key": "not-configured",
  // The person's AI gateway app has no file for them yet (workers/cloud/roles.ts): Settings says which.
  "no-gateway": "not-configured",
  "bad-key": "not-configured",
  denied: "denied",
  ask: "denied",
  "over-limit": "over-limit",
  "bad-request": "bad-request",
  rate_limit_exceeded: "rate-limited",
  unavailable: "unavailable",
  invalid_request_error: "bad-request",
};

/** SSE `data:` lines to stream parts. */
function parseSse(body: ReadableStream<Uint8Array>): ReadableStream<Record<string, unknown>> {
  const dec = new TextDecoder();
  let buf = "";
  return body.pipeThrough(
    new TransformStream<Uint8Array, Record<string, unknown>>({
      transform(chunk, controller) {
        buf += dec.decode(chunk, { stream: true });
        let at: number;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const event = buf.slice(0, at);
          buf = buf.slice(at + 2);
          for (const line of event.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const part = JSON.parse(line.slice(6)) as Record<string, unknown>;
            controller.enqueue(part.type === "error" ? { type: "error", error: { message: String(part.error) } } : part);
          }
        }
      },
    }),
  );
}

/**
 * A model served by the account: the cloud calls the provider with the
 * user's key, within this app's grant and limit there, and meters it.
 */
export function cloudModel(did: string, hint: string | undefined): ShellModel {
  return {
    async doStream(options) {
      const { abortSignal, ...rest } = options as { abortSignal?: AbortSignal };
      const res = await ai.open("repeatable", "/call", { method: "POST", body: JSON.stringify({ app: did, model: hint, options: rest }), signal: abortSignal }).catch((e: unknown) => {
        if (e instanceof RefusalError && e.code === "other-provider") throw new OtherProviderError(e.message);
        throw e instanceof RefusalError ? new CapabilityError(CODES[e.code] ?? "provider", e.message) : e;
      });
      return { stream: parseSse(answeredBody("repeatable", res)) };
    },
  };
}
