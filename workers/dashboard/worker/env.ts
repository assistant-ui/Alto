import type { RateLimitBinding } from "../../cloud/platform/config";
import type { AccountsKeys } from "../../cloud/identity/auth/accounts-keys";
import { type Upload } from "../store-uploads";
import { type DbatCloud } from "./dbat/dbat";
import { type GuestCloud } from "../guest";
import { type DiscordCloud } from "./sign-in/discord-gate";

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CLOUD?: DbatCloud & DiscordCloud & GuestCloud & {
    fetch(request: Request): Promise<Response>;
    /** The record of sign-in renewals (the cloud's, through ShellEntry): see the Worker's renewal. */
    renewalGet(id: string): Promise<string | null>;
    renewalPut(id: string, value: string): Promise<void>;
    /** Installed apps' sign-in hand-offs (kept where the renewals are). */
    handoffBegin(id: string, value: string, key: string): Promise<boolean>;
    handoffLook(id: string): Promise<{ value: string; done: boolean } | null>;
    handoffContinue(id: string, safari: string, had: string | null): Promise<"bound" | "again" | null>;
    handoffKeep(id: string, safari: string, result: string, code: string): Promise<string | null>;
    handoffRedeem(id: string, key: string, code: string): Promise<{ result: string } | { left: number } | null>;
    /** An app's builds uploaded to the App Store, newest first. */
    storeFeed(did: string): Promise<Upload[]>;
    storeHeads(dids: string[]): Promise<Record<string, Upload>>;
  };
  /** The cloud's AppEntry: app backend requests from this page's handle bridge. */
  CLOUD_APP?: { fetch(request: Request): Promise<Response> };
  AUI_ENV?: string;
  /** A local accounts for `pnpm dev` (http://localhost:3000); aui-auth refuses it in place of production's. */
  AUI_ISSUER?: string;
  /** accounts' public keys as the cloud keeps them (accounts-keys.ts): a KV namespace, only read here. */
  ACCOUNTS_KEYS?: AccountsKeys;
  /** The oidc_tokens binding for accounts (wrangler.jsonc): each token proves this Worker's origin. Has no signer under wrangler dev. */
  ACCOUNTS_OIDC?: { getToken(): Promise<string> };
  /** Set (https://alto-os.com): the shell moved there, and its page loads on any other origin redirect (movedTo). */
  ALTO_MOVED_TO?: string;
  /** "1": first-party apps' old DID documents say AltoMovedTo their alto-os.com DIDs. Simon's to set. */
  ALTO_APPS_MOVED?: string;
  /** More emails that see the App Store once verified, by commas or whitespace (a secret; store.ts addresses). */
  STORE_EXTRA_MEMBERS?: string;
  /** "1": only App Store members load the shell or use the signed-in cloud routes. */
  ALTO_MEMBERS_ONLY?: string;
  /** Who may open Alto's apps by themselves, at /app/<name>/ (miniPage): accounts' ids, by spaces, "*" for everyone. Unset: nobody. */
  ALTO_MINI?: string;
  /** "1": Alto's Discord gate, using Alto signed in takes being in Alto's Discord. */
  ALTO_DISCORD_GATE?: string;
  /** Our own test accounts, which pass the Discord gate with no Discord account: whole addresses by commas or spaces (a secret; the cloud's listed). */
  ALTO_TEST_MEMBERS?: string;
  /** The token and revocation endpoints, per address: far above what the agents behind one address ask. */
  TOKEN_LIMIT?: RateLimitBinding;
  /** Dynamic client registrations and device authorizations (POST /oauth/register, /oauth/device_authorization), one count per client IP (an IPv6 /64) per minute, before the cloud. */
  REGISTER_LIMIT?: RateLimitBinding;
  GUEST_REPORT_LIMIT?: RateLimitBinding;
  /** The web shims apps run on, comma separated, `{key}` for the label: whose origins DBAT's broker serves. */
  ALTO_SANDBOXES?: string;
  /** The bucket alto-built-files: every deploy's hashed files (keptFile). */
  BUILT_FILES?: Pick<NonNullable<Env["DOWNLOADS"]>, "get">;
  /**
   * The bucket alto-downloads, which macDownload hands out: desktop/ holds Alto for Mac's builds and the manifest that
   * names the newest, once it is released; agentbase/ keeps Agentbase's last build, which nobody is given any more.
   * video/ holds the videos that are too large for the repository (siteVideo), and whats-new/ what changed, day by day (whatsNewFile).
   */
  DOWNLOADS?: {
    get(key: string, options?: { range: { offset: number; length: number } }): Promise<{ body: ReadableStream; size: number; httpEtag: string; httpMetadata?: { contentType?: string }; json<T>(): Promise<T> } | null>;
    head(key: string): Promise<{ size: number; httpEtag: string; httpMetadata?: { contentType?: string } } | null>;
  };
}

/** The part of the Workers execution context this file uses. */
export type Ctx = { waitUntil(promise: Promise<unknown>): void };
