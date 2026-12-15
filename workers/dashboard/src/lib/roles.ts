// OS roles, like Android's RoleManager: a job the OS hands to one app per person, such as serving every other app's AI
// calls. The shell, the cloud and the App Store's checks share this file.
//
// - An app says it can fill a role in its signed manifest: "appos": { "roles": ["ai-gateway"] }. Saying so grants
//   nothing.
// - One app holds each role per person, or none, and then appOS's built-in one serves it. The person picks it in
//   appOS's Settings, under Roles, and nowhere else: no app can ask for a role or prompt for one.
// - Only the apps ROLE_APPS lists for a role, by their exact DID, may hold it. A holder it doesn't list (one picked
//   while appOS had a developer mode) reads as none: appOS's own serves the role.
//
// "ai-gateway": the app that serves other apps' AI calls with the person's provider keys. The host sends it each call
// in the AI SDK gateway's wire protocol (workers/cloud/ai.ts), with the calling app's identity, which the host proves
// and the shell never sets (workers/cloud/roles.ts). docs: apps/examples/gallery/docs/01-spec/12-roles.md.

export const ROLES = {
  "ai-gateway": {
    title: "AI gateway",
    /** What serves the role while no app holds it. */
    builtIn: "appOS",
    hint: "Serves every app's AI calls with your provider keys. The apps that call it never see the keys.",
  },
} as const;

export type RoleName = keyof typeof ROLES;

export const isRole = (v: unknown): v is RoleName => typeof v === "string" && Object.hasOwn(ROLES, v);

/**
 * The first-party apps that may hold each role, by exact DID. Not a prefix: Mint gives every
 * store's apps DIDs on appOS's own host (did:web:<host>:mint:<store>:<app>), so a host prefix would let any Mint
 * publisher's app hold a role, and an AI gateway sees every app's prompts.
 */
export const ROLE_APPS: Record<RoleName, readonly string[]> = {
  "ai-gateway": ["did:web:appos.assistant-ui.workers.dev:apps:aigateway"],
};

/** Whether `did` may hold `role`: one ROLE_APPS lists for it. */
export function mayHoldRole(role: RoleName, did: string): boolean {
  return ROLE_APPS[role].includes(did);
}

/** The holders as stored, but only the ones that may hold their role: any other reads as unset (appOS's own). */
export function listedHolders(stored: unknown): RolesState["holders"] {
  const out: RolesState["holders"] = {};
  if (!stored || typeof stored !== "object") return out;
  for (const [role, did] of Object.entries(stored)) if (isRole(role) && typeof did === "string" && mayHoldRole(role, did)) out[role] = did;
  return out;
}

/** appos.roles: the roles it names that appOS knows, once each; anything else is ignored (a newer appOS may know it). */
export function parseRoles(v: unknown): RoleName[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter(isRole))];
  return out.length ? out : undefined;
}

/** The person's roles, as the cloud keeps them (Workspace) and answers GET /api/cloud/roles. */
export interface RolesState {
  /** Each role's holder by DID; a role that isn't here is the built-in one's. */
  holders: Partial<Record<RoleName, string>>;
}

/**
 * The protocol a role holder serves. "ai-gateway": POST <path> in the AI SDK gateway's wire protocol
 * (workers/cloud/ai.ts), language models only. The path is versioned so the protocol can grow (a trustedAI call's
 * destination rule, such as "only Anthropic, zero retention", is the next step: reserved, not sent yet).
 */
export const AI_GATEWAY_PATH = "/appos/ai-gateway/v1/language-model";
