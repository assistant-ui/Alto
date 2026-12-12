// Per-app permissions: what an app may use beyond its own sandbox. The
// shell holds every grant, keyed by the app's DID, so a reinstall or update
// keeps it and the app can never widen it. An app asks by capability type
// ("ai", "microphone"), never for a provider; which provider serves it is
// the user's choice in Settings (src/lib/capabilities/).
//
// Unset means "ask": the first request shows the shell's own prompt
// (PermissionPrompts in src/components). Grants are revoked in Settings and
// App info. Camera, location and notifications slot in as more entries of
// CAPABILITIES.
//
// Some grants also go into the app's frame (frameAllowFor): the browser keys
// those on appOS's origin, not the app's, so the frame gets them only once
// the user allowed this app here.
import { shownName } from "./shown-name";
import { META, req, store } from "./db";
import { setLimit } from "./ai-budget";
import type { SpendLimit } from "./ai-spend";
import { BASE_FRAME_ALLOW, connectionsOf, frameAllow, type ConnectionsInfo, type FramePermission, type GithubInfo } from "./swbn/manifest";

export type Capability = "ai" | "microphone" | "github" | "atproto" | "clipboard" | "local-network";
/** The capabilities that are a provider's connection (src/lib/connections-account.ts): the decision lives in the account. */
export type ProviderCapability = "github" | "atproto";
export type Grant = "granted" | "denied";
export type Grants = Partial<Record<Capability, Grant>>;

export const CAPABILITIES: Record<Capability, { label: string; ask: string; detail: string }> = {
  ai: {
    label: "AI",
    ask: "wants to use AI",
    detail: "It can send text to the AI model set up in Settings. Calls use your key and count toward its bill, up to the limit you set.",
  },
  microphone: {
    label: "Microphone",
    ask: "wants to use your microphone",
    detail: "It can hear you while it records. appOS shows when it is listening.",
  },
  github: {
    label: "GitHub",
    ask: "wants to use your GitHub",
    detail:
      "appOS makes GitHub calls for it as you: it can read the repositories, pull requests and issues your GitHub account can see. It never sees your GitHub sign-in.",
  },
  atproto: {
    label: "Atmosphere account",
    ask: "wants to publish to your Atmosphere account",
    detail:
      "appOS publishes for it as you: it can add, change and delete records of the kinds it names. Anyone can see what it publishes. It can't read anything in your account, such as your DMs, or change the account itself, and it never sees your sign-in.",
  },
  // For an app that declares clipboard-read (appos.permissions), asked when the app asks; see frameAllowFor.
  clipboard: {
    label: "Clipboard",
    ask: "wants to read your clipboard",
    detail: "It can read what you copied when you paste in it. It restarts to apply this.",
  },
  // For an app that declares local-network (appos.permissions), asked as it opens; see frameAllowFor.
  "local-network": {
    label: "Local network",
    ask: "wants to reach devices on your local network",
    detail: "It can connect to devices and servers on your network or tailnet, like a camera, a printer or a nomOS host. Your browser asks too, the first time.",
  },
};

/** The Atmosphere prompt's words, naming the kinds of records the app declares ("repo:<collection>" each): all it may publish. */
export const atprotoDetail = (scopes: string[]) => CAPABILITIES.atproto.detail.replace("of the kinds it names", `of these kinds: ${scopes.map((s) => s.replace(/^repo:/, "")).join(", ")}`);

/** The prompt's words for an app that may also change things on GitHub (appos.github scopes include "write"). */
export const GITHUB_WRITE_DETAIL =
  "appOS makes GitHub calls for it as you: it can read and change the repositories, pull requests and issues your GitHub account can, as far as appOS's GitHub App allows. It never sees your GitHub sign-in.";

export const isCapability = (v: unknown): v is Capability => typeof v === "string" && v in CAPABILITIES;

const KEY = "permissions";

async function readAll(): Promise<Record<string, Grants>> {
  return ((await req((await store("readonly", META)).get(KEY))) as Record<string, Grants> | undefined) ?? {};
}

const listeners = new Set<(did: string, cap: Capability, fromAccount: boolean) => void>();
export function onPermissionsChanged(fn: (did: string, cap: Capability, fromAccount: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function grantsOf(did: string): Promise<Grants> {
  return (await readAll())[did] ?? {};
}

export async function allGrants(): Promise<Record<string, Grants>> {
  return readAll();
}

/** Sets or clears (undefined: ask again next time) one grant. `fromAccount`: it is the account's decision, copied to this device. */
export async function setGrant(did: string, cap: Capability, grant: Grant | undefined, fromAccount = false): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(KEY))) as Record<string, Grants> | undefined) ?? {};
  const mine = { ...all[did] };
  if (grant) mine[cap] = grant;
  else delete mine[cap];
  if (Object.keys(mine).length) all[did] = mine;
  else delete all[did];
  await req(s.put(all, KEY));
  // A decision, or "Ask next time": the app may ask again.
  dismissedOnOpen.delete(`${did} ${cap}`);
  dismissed.delete(`${did} ${cap}`);
  for (const fn of listeners) fn(did, cap, fromAccount);
}

// --- Prompts: one at a time, shown by PermissionPrompts.

export interface Prompt {
  id: number;
  did: string;
  appName: string;
  icon?: string;
  appKey: string;
  cap: Capability;
  /** A provider's: the scopes the app's manifest declares (GitHub's prompt says when it may write; the Atmosphere account's names each kind of record). */
  scopes?: string[];
  answer: (grant: Grant | undefined, limit?: SpendLimit) => void;
}

let queue: Prompt[] = [];
let seq = 0;
const promptListeners = new Set<() => void>();
const pending = new Map<string, Promise<boolean>>();

export function currentPrompt(): Prompt | undefined {
  return queue[0];
}

export function onPrompts(fn: () => void): () => void {
  promptListeners.add(fn);
  return () => promptListeners.delete(fn);
}

const changed = () => promptListeners.forEach((fn) => fn());

/** `${did} ${cap}` whose prompt the user dismissed (Escape) in this page: a no, not asked again till they decide. */
const dismissed = new Set<string>();

/**
 * Whether the app may use `cap`, asking the user if it never has. One
 * question per app and capability at a time; a dismissed prompt is a no, and
 * isn't asked again in this page until the user decides (setGrant: Settings,
 * App info), so an app can't ask over and over. `again` asks even after a yes
 * (the app now declares more than the person saw).
 */
export function requestPermission(
  app: { bundleId: string; name: string; icon?: string; key: string; connections?: ConnectionsInfo; github?: GithubInfo },
  cap: Capability,
  again = false,
): Promise<boolean> {
  const did = app.bundleId;
  const k = `${did} ${cap}`;
  const inflight = pending.get(k);
  if (inflight) return inflight;
  const p = (async () => {
    const grant = (await grantsOf(did))[cap];
    if (grant && !(again && grant === "granted")) return grant === "granted";
    if (dismissed.has(k)) return false;
    // A provider's decisions live in the account (src/lib/connections-account.ts): one made on another device holds here too.
    if ((cap === "github" || cap === "atproto") && !again) {
      const known = await (await import("./connections-account")).accountGrant(cap, did);
      if (known) {
        await setGrant(did, cap, known, true);
        return known === "granted";
      }
    }
    const scopes = cap === "github" || cap === "atproto" ? connectionsOf(app)?.[cap]?.scopes : undefined;
    const [answer, limit] = await new Promise<[Grant | undefined, SpendLimit | undefined]>((resolve) => {
      queue.push({ id: ++seq, did, appName: shownName(app.name), icon: app.icon, appKey: app.key, cap, ...(scopes ? { scopes } : {}), answer: (g, l) => resolve([g, l]) });
      changed();
    });
    // AI's prompt also sets the app's daily spend limit (src/lib/ai-budget.ts), first, so the grant syncs with it.
    if (answer === "granted" && limit !== undefined) await setLimit(did, limit);
    if (answer) await setGrant(did, cap, answer);
    else dismissed.add(k);
    return answer === "granted";
  })().finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}

/** `${did} ${cap}` whose open-time prompt (askOnOpen) the user dismissed in this page: not asked again as the app opens. */
const dismissedOnOpen = new Set<string>();

/**
 * Asks for `cap` as the app opens (the local network, for an app that declares it), unless it has an answer or the
 * user dismissed this prompt already: a dismissal holds until they decide or pick "Ask next time" (setGrant), so other
 * grant changes and later opens don't bring it back.
 */
export async function askOnOpen(app: Parameters<typeof requestPermission>[0], cap: Capability): Promise<void> {
  const did = app.bundleId;
  const k = `${did} ${cap}`;
  if (dismissedOnOpen.has(k) || (await grantsOf(did))[cap]) return;
  await requestPermission(app, cap);
  if (!(await grantsOf(did))[cap]) dismissedOnOpen.add(k);
}

/**
 * The allow attribute for an app's frame: copying and the wake lock (BASE_FRAME_ALLOW), the mic once granted, and what
 * the app declared (appos.permissions), those appOS asks about (ASKED_FRAME_PERMISSIONS: the clipboard, the local
 * network) only once granted. An iframe reads allow when it navigates, so a grant applies from the app's next launch: a
 * running app is reloaded for it only when it asks (appos.restart()).
 */
export function frameAllowFor(declared: readonly FramePermission[] | undefined, grants: Grants): string {
  const granted = (cap: Capability) => grants[cap] === "granted";
  return [...BASE_FRAME_ALLOW, ...(granted("microphone") ? ["microphone"] : []), ...frameAllow(declared, granted)].join("; ");
}

/** The prompt's answer; called by PermissionPrompts. */
export function answerPrompt(id: number, grant: Grant | undefined, limit?: SpendLimit) {
  const p = queue.find((q) => q.id === id);
  if (!p) return;
  queue = queue.filter((q) => q.id !== id);
  p.answer(grant, limit);
  changed();
}

// --- "Set up AI": an app's AI call failed because no provider is set up.
// The shell offers Settings itself, so apps need no button for it. One
// notice at a time; more failures while it shows change nothing.

export interface SetupNotice {
  appName: string;
  icon?: string;
  appKey: string;
  /** What to set up: AI (the default), or a provider (connect it, signed in). */
  kind?: ProviderCapability;
  /** A provider: appOS isn't signed in, so there is nothing to connect it to yet. */
  signedOut?: boolean;
}

let setup: SetupNotice | undefined;

export function currentSetupNotice(): SetupNotice | undefined {
  return setup;
}

export function askToSetUpAi(app: { name: string; icon?: string; key: string }) {
  if (setup) return;
  setup = { appName: shownName(app.name), icon: app.icon, appKey: app.key };
  changed();
}

/** "PR Summaries wants to use your GitHub. Connect GitHub in Settings." An app's call through a provider found none connected. */
export function askToConnect(app: { name: string; icon?: string; key: string }, kind: ProviderCapability, signedOut = false) {
  if (setup) return;
  setup = { appName: shownName(app.name), icon: app.icon, appKey: app.key, kind, ...(signedOut ? { signedOut } : {}) };
  changed();
}

export function dismissSetupNotice() {
  setup = undefined;
  changed();
}

// --- "Draw reached its AI limit": a small notice with "Raise limit". One at a
// time, like the setup notice.

export interface LimitNotice {
  did: string;
  appName: string;
  icon?: string;
  appKey: string;
}

let limitNotice: LimitNotice | undefined;

export function currentLimitNotice(): LimitNotice | undefined {
  return limitNotice;
}

export function askToRaiseLimit(app: { bundleId: string; name: string; icon?: string; key: string }) {
  if (limitNotice) return;
  limitNotice = { did: app.bundleId, appName: shownName(app.name), icon: app.icon, appKey: app.key };
  changed();
}

export function dismissLimitNotice() {
  limitNotice = undefined;
  changed();
}
