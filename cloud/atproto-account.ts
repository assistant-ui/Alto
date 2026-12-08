// One AtprotoAccount Durable Object per signed-in user: their Atmosphere account in appOS, the cloud's home for
// AtprotoAccountCore (cloud/atproto-client.ts, where the rules about the session and each call live). The session is
// AES-GCM encrypted with APPOS_AI_KEYS_SECRET (the cloud secret that seals AI keys and GitHub sign-ins), bound to
// "atproto:" + the user's id, so a ciphertext opens only as this user's. The spec is 01-spec/10-atproto.md.
import { DurableObject } from "cloudflare:workers";
import type { ClientAssertionPrivateJwk } from "@atcute/oauth-node-client";
import { keysKey, openKey, sealKey } from "./ai-keys";
import { ATPROTO_DOH, ATPROTO_PLC, TEST_ATPROTO_CLIENT, TEST_ATPROTO_DOH, TEST_ATPROTO_PLC, atprotoFetch, type AtprotoPolicy } from "./atproto";
import { AtprotoAccountCore, type AtprotoCall, type AtprotoCaller, type AtprotoLink, type AtprotoResult, type AtprotoSummary, type AtprotoWho, type AtprotoRefused } from "./atproto-client";
import type { AtprotoInfo } from "../src/lib/swbn/manifest";

export interface AtprotoEnv {
  APPOS_AI_KEYS_SECRET?: string;
  /** appOS's client assertion key: a private ES256 JWK with a kid (a Worker secret). Without it the service is off. */
  ATPROTO_CLIENT_KEY?: string;
  /** The shell's origins, the first one the client metadata's: the PDS sends people back to any of them. */
  APPOS_SHELL_ORIGINS?: string;
  /** Tests: the fake Atmosphere on the mock server (tests/cloud/mock-accounts.ts). Refused in production. */
  APPOS_TEST_ATPROTO?: string;
  /** The apps in the spaces pilot, by DID, space-separated, or "*" for every app (tests). Unset: none. */
  APPOS_ATPROTO_SPACES?: string;
  APPOS_ENV?: string;
}

/** appOS's client assertion key, or undefined while the cloud has none (or it doesn't parse). */
export function atprotoClientKey(env: AtprotoEnv): ClientAssertionPrivateJwk | undefined {
  if (env.APPOS_TEST_ATPROTO && env.APPOS_ENV === "production") throw new Error("APPOS_TEST_ATPROTO is set in production");
  if (!env.ATPROTO_CLIENT_KEY) return undefined;
  try {
    const k = JSON.parse(env.ATPROTO_CLIENT_KEY) as ClientAssertionPrivateJwk;
    return k.kty === "EC" && typeof k.d === "string" && typeof k.kid === "string" ? k : undefined;
  } catch {
    return undefined;
  }
}

/** The shell origins the PDS may send people back to: the test env's client stands in for its http one. */
export function atprotoOrigins(env: AtprotoEnv): { client: string; redirects: string[] } {
  if (env.APPOS_TEST_ATPROTO) return { client: TEST_ATPROTO_CLIENT, redirects: [TEST_ATPROTO_CLIENT] };
  const origins = (env.APPOS_SHELL_ORIGINS ?? "").split(/\s+/).filter(Boolean);
  return { client: origins[0] ?? "", redirects: origins };
}

export class AtprotoAccount extends DurableObject<AtprotoEnv> {
  #core?: AtprotoAccountCore;

  get #account(): AtprotoAccountCore {
    if (this.#core) return this.#core;
    const kv = this.ctx.storage.kv;
    const env = this.env;
    const bound = () => `atproto:${kv.get<string>("user") ?? ""}`;
    const test = env.APPOS_TEST_ATPROTO;
    const { client, redirects } = atprotoOrigins(env);
    const clientKey = atprotoClientKey(env);
    return (this.#core = new AtprotoAccountCore({
      store: { get: (k) => kv.get(k), put: (k, v) => kv.put(k, v), delete: (k) => void kv.delete(k) },
      seal: async (plain) => sealKey(await keysKey(env.APPOS_AI_KEYS_SECRET), bound(), plain),
      open: async (sealed) => openKey(await keysKey(env.APPOS_AI_KEYS_SECRET), bound(), sealed),
      ...(clientKey ? { client: { kind: "confidential" as const, key: clientKey, origin: client, redirectOrigins: redirects } } : {}),
      plc: test ? TEST_ATPROTO_PLC : ATPROTO_PLC,
      doh: test ? TEST_ATPROTO_DOH : ATPROTO_DOH,
      ...(test ? { fetch: atprotoFetch(test) } : {}),
      spacesPilot: (app) => {
        const pilot = (env.APPOS_ATPROTO_SPACES ?? "").split(/\s+/).filter(Boolean);
        return pilot.includes("*") || pilot.includes(app);
      },
    }));
  }

  summary(): AtprotoSummary {
    return this.#account.summary();
  }

  link(user: string, linked: AtprotoLink | null) {
    this.#account.link(user, linked);
  }

  startConnect(user: string, redirectUri: string, opts: { identifier?: string; add?: AtprotoInfo; app?: string }): Promise<{ url: string } | AtprotoRefused> {
    return this.#account.startConnect(user, redirectUri, opts);
  }

  finishConnect(user: string, query: string): Promise<AtprotoWho | AtprotoRefused> {
    return this.#account.finishConnect(user, new URLSearchParams(query));
  }

  disconnect(): Promise<{ revoked: boolean }> {
    return this.#account.disconnect();
  }

  setPolicies(user: string, patch: Record<string, AtprotoPolicy | null>) {
    this.#account.setPolicies(user, patch);
  }

  call(caller: AtprotoCaller, request: AtprotoCall): Promise<AtprotoResult> {
    return this.#account.call(caller, request);
  }
}
