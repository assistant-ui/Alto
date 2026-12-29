// OS roles, like Android's RoleManager: a job the OS hands to one app per person, such as serving every other app's AI
// calls. The shell, the cloud and the App Store's checks share this file.
//
// - An app says it can fill a role in its signed manifest: "alto": { "roles": ["ai-gateway"] }. Saying so grants
//   nothing.
// - One app holds each role per person, or none, and then Alto's built-in one serves it. The person picks it in
//   Alto's Settings, under Roles, and nowhere else: no app can ask for a role or prompt for one.
// - ROLE_APPS says who may hold each role: the apps it lists, by their exact DID, or any app. A holder that may not
//   (one picked while Alto had a developer mode) reads as none: Alto's own serves the role.
//
// "ai-gateway": the app that serves other apps' AI calls with the person's provider keys. The host sends it each call
// in the AI SDK gateway's wire protocol (workers/cloud/ai/gateway.ts), with the calling app's identity, which the host proves
// and the shell never sets (workers/cloud/roles.ts).
//
// "assistant": the app Alto opens from its face, in the panel beside what is open (assistant.ts). The role
// gives it that place, while the panel is open a glance at what is in front, and alto.drafts (app-drafts.ts), which makes
// apps for the person. The cloud never calls it.
//
// "store": the app Alto opens from Explore's places (store-role.ts). It alone may ask Alto to add an app by its DID, and hear
// which of the apps it names are on this device (app-install.ts). The cloud never calls it.

export const ROLES = {
  "ai-gateway": {
    title: "AI gateway",
    /** What serves the role while no app holds it. */
    builtIn: "Alto",
    hint: "Serves every app's AI calls with your provider keys. The apps that call it never see the keys.",
  },
  assistant: {
    /** The one place that names it: every other line that says the word reads it from here. */
    title: "Assistant",
    builtIn: "Alto",
    hint: "Opens from its button and a key (⌘. or Ctrl+.). While it is open, it sees which app and file you have in front, and what you select where the app says it. It can make apps for you, as drafts.",
  },
  store: {
    title: "Store",
    builtIn: "Explore",
    hint: "Opens from a new tab and Search. It sees which of the apps it lists you have here, and may ask you to add one. Alto asks you each time.",
  },
} as const;

/** Alto's own assistant, Chat, by its DID: it serves the role while no app holds it (public-apps.ts CHAT_ENTRY). */
export const OWN_ASSISTANT = "did:web:alto-os.com:apps:chat";

/** An app of Alto's own, by its DID. Mint's are under the same host, and none of them. */
const ALTO_APP = /^did:web:(alto-os\.com|appos\.assistant-ui\.workers\.dev):apps:[a-z0-9-]+$/;
/** Whether `did` is one: only in these does the person's assistant work in files so far (workers/cloud/agents/assistant-files.ts). */
export const isAltoApp = (did: string): boolean => ALTO_APP.test(did);

export type RoleName = keyof typeof ROLES;

export const isRole = (v: unknown): v is RoleName => typeof v === "string" && Object.hasOwn(ROLES, v);

/**
 * Who may hold each role: "any" app that says it can, or only these first-party ones, by exact DID. Not a prefix: Mint
 * gives every store's apps DIDs on Alto's own host (did:web:<host>:mint:<store>:<app>), so a host prefix would let any
 * Mint publisher's app hold a role, and an AI gateway sees every app's prompts. An assistant sees no more than the
 * glance (assistant.ts), so anyone's app may be one.
 */
export const ROLE_APPS: Record<RoleName, readonly string[] | "any"> = {
  "ai-gateway": [
    "did:web:appos.assistant-ui.workers.dev:apps:aigateway",
    "did:web:alto-os.com:apps:aigateway",
  ],
  assistant: "any",
  store: "any",
};

/** Whether `did` may hold `role` (ROLE_APPS). */
export function mayHoldRole(role: RoleName, did: string): boolean {
  const apps = ROLE_APPS[role];
  return apps === "any" || apps.includes(did);
}

/** What a role may need of an app besides naming it: the assistant's panel runs the app's home file. */
export const lacksHome = (role: RoleName, app: { home?: true }): boolean => role === "assistant" && !app.home;

/**
 * Whether this device offers `app` for `role` in Settings, and runs it as the assistant: it says it can, it may, the
 * person added it themselves (nothing else brought it, first-open.ts), and, for the assistant, it has a home file.
 */
export function canHoldRole(role: RoleName, app: { bundleId: string; roles?: RoleName[]; home?: true; fromLink?: string }): boolean {
  return app.bundleId.startsWith("did:") && !!app.roles?.includes(role) && mayHoldRole(role, app.bundleId) && !lacksHome(role, app) && !app.fromLink;
}

/** The holders as stored, but only the ones that may hold their role: any other reads as unset (Alto's own). */
export function listedHolders(stored: unknown): RolesState["holders"] {
  const out: RolesState["holders"] = {};
  if (!stored || typeof stored !== "object") return out;
  for (const [role, did] of Object.entries(stored)) if (isRole(role) && typeof did === "string" && mayHoldRole(role, did)) out[role] = did;
  return out;
}

/** alto.roles: the roles it names that Alto knows, once each; anything else is ignored (a newer Alto may know it). */
export function parseRoles(v: unknown): RoleName[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter(isRole))];
  return out.length ? out : undefined;
}

/** The person's roles, as the cloud keeps them (Workspace) and answers GET /api/cloud/roles. */
export interface RolesState {
  /** Each role's holder by DID; a role that isn't here is the built-in one's. */
  holders: Partial<Record<RoleName, string>>;
  /** Their assistant may read the agents on their computers: experimental, and only where it is switched on (workers/cloud/agents/sessions/assistant-line.ts). */
  hosts?: true;
  /** Their assistant may work in the file in front: only where it is switched on (workers/cloud/shell-entry.ts rolesRoute). */
  files?: true;
}

/**
 * The protocol a role holder serves. "ai-gateway": POST <path> in the AI SDK gateway's wire protocol
 * (workers/cloud/ai/gateway.ts), language models only. The path is versioned so the protocol can grow (a trustedAI call's
 * destination rule, such as "only Anthropic, zero retention", is the next step: reserved, not sent yet).
 */
export const AI_GATEWAY_PATH = "/alto/ai-gateway/v1/language-model";
/** Where the holder says which question the person is to be asked before another provider answers an app (packages/ai/src/providers.ts OtherProvider, or null): POST { asked? }. */
export const AI_INSTEAD_PATH = "/alto/ai-gateway/v1/instead";
/** On each call to the holder: what the person said to that question for the calling app, "google,!openai", or "none" yet. */
export const AI_INSTEAD_HEADER = "ai-gateway-instead";
/** AI_GATEWAY_PATH before the Alto rename, the only one a holder built before it serves: the host's call falls back to it. */
export const OLD_AI_GATEWAY_PATH = "/appos/ai-gateway/v1/language-model";
