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
import { META, req, store } from "./db";
import { setLimit } from "./ai-budget";
import type { SpendLimit } from "./ai-spend";
import { ASKED_FRAME_PERMISSIONS, BASE_FRAME_ALLOW, frameAllow, type FramePermission } from "./swbn/manifest";

export type Capability = "ai" | "microphone" | "github" | "clipboard";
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
  // Asked when an app that declares clipboard-read (appos.permissions) opens; see frameAllowFor.
  clipboard: {
    label: "Clipboard",
    ask: "wants to read your clipboard",
    detail: "It can read what you copied when you paste in it. This applies from the next time it opens.",
  },
};

/** The prompt's words for an app that may also change things on GitHub (appos.github scopes include "write"). */
export const GITHUB_WRITE_DETAIL =
  "appOS makes GitHub calls for it as you: it can read and change the repositories, pull requests and issues your GitHub account can, as far as appOS's GitHub App allows. It never sees your GitHub sign-in.";

export const isCapability = (v: unknown): v is Capability => typeof v === "string" && v in CAPABILITIES;

const KEY = "permissions";

async function readAll(): Promise<Record<string, Grants>> {
  return ((await req((await store("readonly", META)).get(KEY))) as Record<string, Grants> | undefined) ?? {};
}

const listeners = new Set<(did: string, cap: Capability) => void>();
export function onPermissionsChanged(fn: (did: string, cap: Capability) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function grantsOf(did: string): Promise<Grants> {
  return (await readAll())[did] ?? {};
}

export async function allGrants(): Promise<Record<string, Grants>> {
  return readAll();
}

/** Sets or clears (undefined: ask again next time) one grant. */
export async function setGrant(did: string, cap: Capability, grant: Grant | undefined): Promise<void> {
  const s = await store("readwrite", META);
  const all = ((await req(s.get(KEY))) as Record<string, Grants> | undefined) ?? {};
  const mine = { ...all[did] };
  if (grant) mine[cap] = grant;
  else delete mine[cap];
  if (Object.keys(mine).length) all[did] = mine;
  else delete all[did];
  await req(s.put(all, KEY));
  for (const fn of listeners) fn(did, cap);
}

// --- Prompts: one at a time, shown by PermissionPrompts.

export interface Prompt {
  id: number;
  did: string;
  appName: string;
  icon?: string;
  appKey: string;
  cap: Capability;
  /** GitHub: the scopes the app's manifest declares (the prompt says when it may write). */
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

/**
 * Whether the app may use `cap`, asking the user if it never has. One
 * question per app and capability at a time; a dismissed prompt is a no for
 * now and asks again next time.
 */
export function requestPermission(
  app: { bundleId: string; name: string; icon?: string; key: string; github?: { scopes: string[] } },
  cap: Capability,
): Promise<boolean> {
  const did = app.bundleId;
  const k = `${did} ${cap}`;
  const inflight = pending.get(k);
  if (inflight) return inflight;
  const p = (async () => {
    const grant = (await grantsOf(did))[cap];
    if (grant) return grant === "granted";
    // GitHub's decisions live in the account (src/lib/github-account.ts): one made on another device holds here too.
    if (cap === "github") {
      const known = await (await import("./github-account")).accountGithubGrant(did);
      if (known) {
        await setGrant(did, cap, known);
        return known === "granted";
      }
    }
    const [answer, limit] = await new Promise<[Grant | undefined, SpendLimit | undefined]>((resolve) => {
      queue.push({ id: ++seq, did, appName: app.name, icon: app.icon, appKey: app.key, cap, ...(cap === "github" && app.github ? { scopes: app.github.scopes } : {}), answer: (g, l) => resolve([g, l]) });
      changed();
    });
    // AI's prompt also sets the app's daily spend limit (src/lib/ai-budget.ts), first, so the grant syncs with it.
    if (answer === "granted" && limit !== undefined) await setLimit(did, limit);
    if (answer) await setGrant(did, cap, answer);
    return answer === "granted";
  })().finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}

/**
 * The allow attribute for an app's frame: copying and the wake lock (BASE_FRAME_ALLOW), the mic once granted, and what
 * the app declared (appos.permissions), the clipboard only once granted. An iframe reads allow when it navigates, so a
 * grant applies from the app's next launch and a running app is never reloaded for it.
 */
export function frameAllowFor(declared: readonly FramePermission[] | undefined, grants: Grants): string {
  const granted = (cap: Capability) => grants[cap] === "granted";
  return [...BASE_FRAME_ALLOW, ...(granted("microphone") ? ["microphone"] : []), ...frameAllow(declared, granted)].join("; ");
}

/** Asks for what the app declared that needs a grant (ASKED_FRAME_PERMISSIONS) and was never answered. */
export function askDeclared(app: { bundleId: string; name: string; icon?: string; key: string }, declared: readonly FramePermission[] | undefined) {
  for (const p of declared ?? []) {
    if (Object.hasOwn(ASKED_FRAME_PERMISSIONS, p)) void requestPermission(app, ASKED_FRAME_PERMISSIONS[p as keyof typeof ASKED_FRAME_PERMISSIONS]);
  }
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
  /** What to set up: AI (the default), or GitHub (connect it, signed in). */
  kind?: "github";
  /** GitHub: appOS isn't signed in, so there is nothing to connect it to yet. */
  signedOut?: boolean;
}

let setup: SetupNotice | undefined;

export function currentSetupNotice(): SetupNotice | undefined {
  return setup;
}

export function askToSetUpAi(app: { name: string; icon?: string; key: string }) {
  if (setup) return;
  setup = { appName: app.name, icon: app.icon, appKey: app.key };
  changed();
}

/** "PR Summaries wants to use your GitHub. Connect GitHub in Settings." An app's GitHub call found none connected. */
export function askToConnectGithub(app: { name: string; icon?: string; key: string }, signedOut = false) {
  if (setup) return;
  setup = { appName: app.name, icon: app.icon, appKey: app.key, kind: "github", ...(signedOut ? { signedOut } : {}) };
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
  limitNotice = { did: app.bundleId, appName: app.name, icon: app.icon, appKey: app.key };
  changed();
}

export function dismissLimitNotice() {
  limitNotice = undefined;
  changed();
}
