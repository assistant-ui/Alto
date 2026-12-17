// Per-app permissions: what an app may use beyond its own sandbox. The
// shell holds every grant, keyed by the app's DID, so a reinstall or update
// keeps it and the app can never widen it. An app asks by capability type
// ("ai", "microphone"), never for a provider; which provider serves it is
// the user's choice in Settings (src/lib/capabilities/).
//
// Unset means "ask": the first request shows the shell's own prompt
// (PermissionPrompts in src/components). Grants are revoked in Settings and
// App info. Camera and location slot in as more entries of CAPABILITIES.
//
// "notifications" is the shell's alone: an app's frame can neither ask for it nor read it (sandbox.ts). appOS asks
// as an app that lists it in appos.apis opens, or from its notice in the avatar's menu, and only signed in: the
// account holds the grant, and the cloud pushes only for the apps the person allowed (src/lib/push.ts).
//
// Some grants also go into the app's frame (frameAllowFor): the browser keys
// those on appOS's origin, not the app's, so the frame gets them only once
// the user allowed this app here.
import { authorLine, type PublisherOf } from "./publisher";
import { shownName } from "./shown-name";
import { META, req, store } from "./db";
import { allLimits, clearLimit, onBudgetChanged, setLimit } from "./ai-budget";
import { accountView, enqueue, flush, onOutboxChanged } from "./grant-outbox";
import { DEFAULT_LIMIT } from "./ai-spend";
import { loadAccount } from "./cloud";
import { signedIn } from "./account-resource";
import { utcDay, type SpendLimit } from "./ai-spend";
import { googleScope, APIS, BASE_FRAME_ALLOW, declares, frameAllow, type Api, type ConnectionsInfo, type FramePermission } from "./swbn/manifest";

import type { Capability as AppCapability } from "@assistant-ui/appos";
/** The SDK's capabilities (appos.permissions), what an app may ask the shell for, and the one appOS asks about itself. */
export type Capability = AppCapability | "notifications";
import { promptQueue } from "./prompt-queue";
/** The capabilities that are a provider's connection (src/lib/connections-account.ts): the decision lives in the account. */
export type ProviderCapability = "github" | "atproto" | "google";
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
  google: {
    label: "Google",
    ask: "wants read access to Google",
    detail: "It can't change anything or see your Google sign-in.",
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
  // For an app that lists "notifications" in appos.apis, asked as it opens or from its notice in the avatar's menu.
  notifications: {
    label: "Notifications",
    ask: "wants to send you notifications",
    detail:
      "Its notices reach the devices where you turned notifications on, even with appOS closed, under its name. They show on your lock screen. Every notice also stays in appOS, in the avatar's menu.",
  },
};

/**
 * A provider's words, for every place the shell names it: the prompt, the Connect notice and Settings. The refusals an
 * app's call gets are the cloud's own (PROVIDER_REFUSALS). `name` sits inside a sentence, `title` starts one.
 */
export const PROVIDERS: Record<ProviderCapability, { name: string; title: string; use: string; connect: string }> = {
  google: { name: "Google", title: "Google", use: "read from Google", connect: "Open Connections" },
  github: {
    name: "GitHub",
    title: "GitHub",
    use: "use your GitHub",
    connect: "Connect GitHub",
  },
  atproto: {
    name: "your Atmosphere account",
    title: "Your Atmosphere account",
    use: "publish to your Atmosphere account",
    connect: "Connect account",
  },
};

/** The Atmosphere prompt's words, naming the kinds of records the app declares ("repo:<collection>" each): all it may publish. */
export const atprotoDetail = (scopes: string[]) => CAPABILITIES.atproto.detail.replace("of the kinds it names", `of these kinds: ${scopes.map((s) => s.replace(/^repo:/, "")).join(", ")}`);

/** The prompt's words for an app that may also change things on GitHub (appos.connections.github scopes include "write"). */
export const GITHUB_WRITE_DETAIL =
  "appOS makes GitHub calls for it as you: it can read and change the repositories, pull requests and issues your GitHub account can, as far as appOS's GitHub App allows. It never sees your GitHub sign-in.";

// Own keys only: `in` is also true for what every object inherits ("toString", "constructor").
export const isCapability = (v: unknown): v is Capability => typeof v === "string" && Object.hasOwn(CAPABILITIES, v);
export const isProvider = (v: unknown): v is ProviderCapability => v === "github" || v === "atproto" || v === "google";

const KEY = "permissions";

/**
 * Signed in, the account is the one copy of each app's AI grant (with its limit, src/lib/ai-account.ts) and provider
 * grants (src/lib/connections-account.ts): they're read there with this device's waiting changes on top, and written
 * through the outbox (src/lib/grant-outbox.ts), so a change on one device holds on every other. This device's copy is
 * used signed out; what was made signed out moves into the outbox at the next sign-in (moveSignedOutGrants).
 */
export const inAccount = (cap: Capability): boolean => cap === "ai" || cap === "notifications" || isProvider(cap);

/** The account's grants, by app (with this device's waiting changes); undefined signed out or while it can't be read. */
async function accountGrants(force = false): Promise<{ grants: Record<string, Grants>; scopes: GrantedScopes } | undefined> {
  const view = await accountView(force);
  if (!view) return undefined;
  const grants: Record<string, Grants> = {};
  const scopes: GrantedScopes = {};
  for (const [did, p] of Object.entries(view.ai)) (grants[did] ??= {}).ai = p.allowed ? "granted" : "denied";
  for (const [did, p] of Object.entries(view.notifications)) (grants[did] ??= {}).notifications = p.allowed ? "granted" : "denied";
  for (const cap of ["github", "atproto", "google"] as const) {
    for (const [did, p] of Object.entries(view.providers[cap])) {
      (grants[did] ??= {})[cap] = p.allowed ? "granted" : "denied";
      if (p.allowed) (scopes[did] ??= {})[cap] = p.scopes;
    }
  }
  return { grants, scopes };
}

/** This device's grants, as it keeps them (all of them signed out; signed in, the ones the account doesn't hold). */
export async function deviceGrants(): Promise<Record<string, Grants>> {
  return ((await req((await store("readonly", META)).get(KEY))) as Record<string, Grants> | undefined) ?? {};
}

async function readAll(): Promise<Record<string, Grants>> {
  const [mine, account, inIt] = await Promise.all([deviceGrants(), accountGrants(), signedIn()]);
  if (!inIt) return mine;
  // Signed in, the account's AI and provider grants only (none while it can't be read), this device's others.
  const all: Record<string, Grants> = {};
  for (const did of new Set([...Object.keys(mine), ...Object.keys(account?.grants ?? {})])) {
    const g: Grants = { ...account?.grants[did] };
    for (const [cap, grant] of Object.entries(mine[did] ?? {}) as [Capability, Grant][]) if (!inAccount(cap)) g[cap] = grant;
    if (Object.keys(g).length) all[did] = g;
  }
  return all;
}

const listeners = new Set<(did: string, cap: Capability) => void>();
export function onPermissionsChanged(fn: (did: string, cap: Capability) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// A change taken, dropped or refused by the account: Settings shows where each stands.
onOutboxChanged((did, cap) => listeners.forEach((fn) => fn(did, cap)));

/** Reads the account's grants again (another device may have changed them), and tells listeners of every app's. */
export async function refreshAccountGrants(): Promise<void> {
  const view = await accountView(true);
  if (!view) return;
  void flush();
  const dids = new Set([...Object.keys(view.ai), ...Object.keys(view.notifications), ...Object.values(view.providers).flatMap((p) => Object.keys(p))]);
  for (const did of dids) for (const fn of listeners) fn(did, "ai");
}

// Back in view, the account's answers are read again: a Reset or a new limit on another device holds here too.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshAccountGrants();
  });
}

export async function grantsOf(did: string): Promise<Grants> {
  return (await readAll())[did] ?? {};
}

export async function allGrants(): Promise<Record<string, Grants>> {
  return readAll();
}

/**
 * Each provider grant's scopes, by app and provider: the ones its prompt named as the person said yes (or the account's,
 * copied with its decision). A yes covers these and no others: an app that declares more is asked again, and only
 * these reach the account (src/lib/connections-account.ts).
 */
const SCOPES_KEY = "permission-scopes";
export type GrantedScopes = Record<string, Partial<Record<ProviderCapability, string[]>>>;

/** This device's scopes, by app and provider. */
export async function deviceScopes(): Promise<GrantedScopes> {
  return ((await req((await store("readonly", META)).get(SCOPES_KEY))) as GrantedScopes | undefined) ?? {};
}

/** The scopes the person allowed `cap` for the app: none for a yes given where no scopes were shown. */
export async function allowedScopes(did: string, cap: ProviderCapability): Promise<string[]> {
  const all = (await signedIn()) ? ((await accountGrants())?.scopes ?? {}) : await deviceScopes();
  return all[did]?.[cap] ?? [];
}

/** True when the scopes allowed include every one of `wanted`. */
export const coversScopes = (allowed: readonly string[], wanted: readonly string[]) => wanted.every((s) => allowed.includes(s));

/**
 * Sets or clears (undefined: ask again next time) one grant: signed in, an AI or provider grant in the account (inAccount),
 * anything else on this device. `scopes`, a provider's: what the person was shown as they said yes (allowedScopes); a
 * provider's yes set without them covers no scope, and only these reach the account. `limit`, AI's: the daily limit
 * that goes with the grant (the prompt's; null is No limit), else the app's limit now. Signed in, it holds here at once
 * and reaches the account through the outbox (grant-outbox.ts), which Settings shows as waiting or refused.
 */
export async function setGrant(did: string, cap: Capability, grant: Grant | undefined, scopes?: string[], limit?: SpendLimit, connectedAt?: number): Promise<void> {
  const account = await loadAccount();
  if (cap === "google" && account.status !== "signed-in") throw new Error("Sign in to appOS to change Google access.");
  if (cap === "notifications" && account.status !== "signed-in") throw new Error("Sign in to appOS to get notifications.");
  if (inAccount(cap) && account.status === "signed-in") {
    const c = cap as "ai" | "notifications" | ProviderCapability;
    if (!grant) await enqueue(account.user.id, { kind: "reset", did, cap: c });
    // A yes names the app: every push from it shows that name as its title (workers/cloud/push.ts).
    else if (c === "notifications") await enqueue(account.user.id, { kind: "set", did, cap: c, policy: { allowed: grant === "granted", ...(grant === "granted" ? { name: await appNameOf(did) } : {}) } });
    else if (c === "ai") await enqueue(account.user.id, { kind: "set", did, cap: c, policy: { allowed: grant === "granted", limit: limit !== undefined ? limit : await (await import("./ai-budget")).limitOf(did) } });
    else await enqueue(account.user.id, { kind: "set", did, cap: c, policy: { allowed: grant === "granted", ...(connectedAt ? { connectedAt } : {}), scopes: grant === "granted" ? [...(scopes ?? [])] : [] } });
  } else await setDeviceGrant(did, cap, grant, scopes, limit);
  // A decision, or "Ask next time": the app may ask again.
  dismissed.delete(`${did} ${cap}`);
  if (cap === "ai") forgetAiNotNow(did);
  for (const fn of listeners) fn(did, cap);
}

/**
 * The AI and provider grants this device holds that were made signed out, by app and capability: each with the account
 * last signed in here when it was made (its user id), or null when none had been. Only a grant tagged with the account
 * now signing in goes to it (moveSignedOutGrants); any other is another person's, or nobody's, and is dropped. One
 * kept from before this list, or made while the sign-in couldn't be read, never goes up either.
 */
const SIGNED_OUT_KEY = "permission-signed-out";
/** The account last signed in on this device (moveSignedOutGrants writes it): what a signed-out grant is tied to. */
const LAST_ACCOUNT_KEY = "permission-last-account";
/** When each signed-out grant was made, by app and capability: an upload is that decision, and as late as it was. */
const SIGNED_OUT_AT_KEY = "permission-signed-out-at";
type SignedOutAt = Record<string, Partial<Record<Capability, number>>>;
type SignedOut = Record<string, Partial<Record<Capability, string | null>>>;

const readSignedOut = async (s: IDBObjectStore): Promise<SignedOut> => ((await req(s.get(SIGNED_OUT_KEY))) as SignedOut | undefined) ?? {};

/**
 * Signed in: this device's signed-out AI and provider grants tied to this account (made while it was the last one
 * signed in here) move into the outbox as uploads (taken where the account has none for the app, and only over an
 * earlier decision), each with when it was made. The rest are another person's or nobody's: they're dropped, and the
 * app asks again. Either way they leave the device. From then on each is the outbox's, so a later Reset or limit
 * replaces or follows it.
 */
export async function moveSignedOutGrants(userId: string): Promise<void> {
  const meta = await store("readonly", META);
  const [tagged, made, grants, scopes, limits] = await Promise.all([readSignedOut(meta), req(meta.get(SIGNED_OUT_AT_KEY)) as Promise<SignedOutAt | undefined>, deviceGrants(), deviceScopes(), allLimits()]);
  for (const [did, caps] of Object.entries(tagged)) {
    for (const [cap, owner] of Object.entries(caps) as [Capability, string | null][]) {
      const grant = owner === userId ? grants[did]?.[cap] : undefined;
      const allowed = grant === "granted";
      const at = made?.[did]?.[cap];
      if (grant && cap === "ai") await enqueue(userId, { kind: "upload", did, cap, ...(at ? { at } : {}), policy: { allowed, limit: limits[did] === undefined ? DEFAULT_LIMIT : limits[did]! } });
      else if (grant && isProvider(cap)) await enqueue(userId, { kind: "upload", did, cap, ...(at ? { at } : {}), policy: { allowed, scopes: allowed ? scopes[did]?.[cap] ?? [] : [] } });
      await clearDeviceGrant(did, cap);
    }
  }
  const s = await store("readwrite", META);
  await req(s.put(userId, LAST_ACCOUNT_KEY));
  await req(s.delete(SIGNED_OUT_AT_KEY));
}

/** Drops one of this device's AI or provider grants (with its scopes, and AI's limit): the account holds it now. */
export async function clearDeviceGrant(did: string, cap: Capability): Promise<void> {
  await setDeviceGrant(did, cap, undefined);
  if (cap === "ai") await clearLimit(did);
}

async function setDeviceGrant(did: string, cap: Capability, grant: Grant | undefined, scopes?: string[], limit?: SpendLimit): Promise<void> {
  if (cap === "ai" && grant === "granted" && limit !== undefined) await setLimit(did, limit);
  const signedOut = inAccount(cap) && !!grant && (await loadAccount()).status === "signed-out";
  const last = signedOut ? (((await req((await store("readonly", META)).get(LAST_ACCOUNT_KEY))) as string | undefined) ?? null) : null;
  const s = await store("readwrite", META);
  const all = ((await req(s.get(KEY))) as Record<string, Grants> | undefined) ?? {};
  const mine = { ...all[did] };
  if (grant) mine[cap] = grant;
  else delete mine[cap];
  if (Object.keys(mine).length) all[did] = mine;
  else delete all[did];
  await req(s.put(all, KEY));
  if (inAccount(cap)) {
    const tagged = await readSignedOut(s);
    const caps = { ...tagged[did] };
    delete caps[cap];
    if (grant && signedOut) caps[cap] = last;
    if (Object.keys(caps).length) tagged[did] = caps;
    else delete tagged[did];
    await req(s.put(tagged, SIGNED_OUT_KEY));
    const made = ((await req(s.get(SIGNED_OUT_AT_KEY))) as SignedOutAt | undefined) ?? {};
    const when = { ...made[did] };
    delete when[cap];
    if (grant && signedOut) when[cap] = Date.now();
    if (Object.keys(when).length) made[did] = when;
    else delete made[did];
    await req(s.put(made, SIGNED_OUT_AT_KEY));
  }
  if (isProvider(cap)) {
    const granted = ((await req(s.get(SCOPES_KEY))) as GrantedScopes | undefined) ?? {};
    const theirs = { ...granted[did] };
    if (grant === "granted" && scopes) theirs[cap] = [...scopes];
    else delete theirs[cap];
    if (Object.keys(theirs).length) granted[did] = theirs;
    else delete granted[did];
    await req(s.put(granted, SCOPES_KEY));
  }
}

/** The name this device shows for an installed app, as a push from it is titled; throws for an app not installed here. */
async function appNameOf(did: string): Promise<string> {
  const app = (await (await import("./apps")).listApps()).find((a) => a.bundleId === did);
  if (!app) throw new Error("Open the app on this device to allow its notifications.");
  return shownName(app.name);
}

// --- Prompts: one at a time, shown by PermissionPrompts.

export interface Prompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as appOS checked it (publisher.ts authorLine). */
  publisher: string;
  cap: Capability;
  /** A provider's: the scopes the app's manifest declares (GitHub's prompt says when it may write; the Atmosphere account's names each kind of record). */
  scopes?: string[];
  answer: (grant: Grant | undefined, limit?: SpendLimit) => void;
}

const prompts = promptQueue<Prompt>();
const pending = new Map<string, Promise<boolean>>();

export const currentPrompt = prompts.current;
export const onPrompts = prompts.on;
const changed = prompts.changed;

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
  app: PublisherOf & { name: string; icon?: string; key: string; connections?: ConnectionsInfo; apis?: Api[] },
  cap: Capability,
  again = false,
): Promise<boolean> {
  // An API the app's manifest doesn't list (appos.apis) is never asked about: the manifest is the ceiling.
  if (!mayAsk(app.apis, cap)) return Promise.resolve(false);
  const did = app.bundleId;
  const k = `${did} ${cap}`;
  const inflight = pending.get(k);
  if (inflight) return inflight;
  const p = (async () => {
    // Notifications go through the account (src/lib/push.ts): signed out, or with its pushes unreadable, nothing is asked.
    if (cap === "notifications" && !(await (await import("./push")).loadCloudPush())) return false;
    // Signed in with the account out of reach: its answer can't be read, so no yes, and no question that would replace it.
    if (inAccount(cap) && (await signedIn()) && !(await accountView())) return false;
    let connectedAt: number | undefined;
    if (cap === "google") {
      const scope = googleScope(did);
      const declared = app.connections?.google?.scopes;
      if (!scope || declared?.length !== 1 || declared[0] !== scope) return false;
      const google = await (await import("./connections-account")).loadCloudProvider("google", true);
      if (!google?.connected?.scopes?.includes(scope)) {
        askToConnect(app, "google");
        return false;
      }
      connectedAt = google.connected.at;
    }
    const grant = (await grantsOf(did))[cap];
    // A provider's yes covers the scopes its prompt named: one the app declares now beyond them is asked about.
    const scopes = isProvider(cap) ? app.connections?.[cap]?.scopes ?? [] : undefined;
    const covered = async () => !scopes || !isProvider(cap) || coversScopes(await allowedScopes(did, cap), scopes);
    if (grant === "denied") return false;
    if (grant === "granted" && !again && (await covered())) return true;
    if (dismissed.has(k)) return false;
    const [answer, limit] = await prompts.ask({ appName: shownName(app.name), icon: app.icon, appKey: app.key, publisher: authorLine(app), cap, ...(scopes ? { scopes } : {}) });
    // AI's prompt also sets the app's daily spend limit (src/lib/ai-budget.ts), with the grant.
    if (answer) await setGrant(did, cap, answer, scopes, limit, connectedAt);
    else dismissed.add(k);
    if (cap === "google" && answer === "granted") {
      await flush();
      const google = await (await import("./connections-account")).loadCloudProvider("google", true);
      return !!google?.apps[did]?.allowed;
    }
    return answer === "granted";
  })().finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}

/**
 * Whether the manifest's appos.apis (undefined: from before it) leaves `cap` to ask about: "ai", "microphone" and
 * "notifications" are among them, and "notifications" only where listed (declares).
 */
export const mayAsk = (apis: readonly Api[] | undefined, cap: Capability): boolean => !Object.hasOwn(APIS, cap) || declares(apis, cap as Api);

/**
 * The allow attribute for an app's frame: copying and the wake lock (BASE_FRAME_ALLOW), the mic once granted (and
 * listed in appos.apis, for a manifest that has it), and what
 * the app declared (appos.permissions), those appOS asks about (ASKED_FRAME_PERMISSIONS: the clipboard, the local
 * network) only once granted. An iframe reads allow when it navigates, so a grant applies from the app's next launch: a
 * running app is reloaded for it only when it asks (appos.restart()).
 */
export function frameAllowFor(declared: readonly FramePermission[] | undefined, grants: Grants, apis?: readonly Api[]): string {
  const granted = (cap: Capability) => grants[cap] === "granted";
  return [...BASE_FRAME_ALLOW, ...(granted("microphone") && mayAsk(apis, "microphone") ? ["microphone"] : []), ...frameAllow(declared, granted)].join("; ");
}

/**
 * An app frame's allow, with the local network when the file it opened is on a host the person connected here whose
 * metadata says it is on their own network (saved-hosts.ts fileOnLocalNetwork): its own calls to that host (appos.dbat) are local-network requests, which Chrome
 * makes only from a frame the local network was delegated to, every frame up to the shell. Chrome asks the person once
 * for the shell's origin, and that grant then covers every such frame: the app can reach the person's network as the
 * shell may, its home server and whatever else is on it. So only apps the person opened on such a host's file get it,
 * never one on an appOS cloud file or none (AUI-942: Simon chose this over a public endpoint for those calls).
 */
export function withFileNetwork(allow: string, onLocalNetwork: boolean): string {
  if (!onLocalNetwork || allow.split(";").some((f) => f.trim() === "local-network-access")) return allow;
  return allow ? `${allow}; local-network-access` : "local-network-access";
}

/** The prompt's answer; called by PermissionPrompts. */
export const answerPrompt = prompts.answer;

// --- "Set up AI": an app's AI call failed because no provider is set up; or
// "Connect GitHub": its call through a provider found none connected.
// The shell offers Settings itself, so apps need no button for it. One
// notice at a time; more failures while it shows change nothing.

/**
 * `${did} setup`, `${did} limit` and `${did} ${provider}`: AI and Connect notices the person closed ("Not now",
 * "Dismiss", Escape) in this page. Like a dismissed permission prompt, an app's retries don't bring one back; it shows
 * again once the person acts: opens the app again or brings it into view (forgetAiNotNow, from AppView), or changes the
 * app's AI grant or limit. A limit notice's holds for the UTC day it was closed on (the value), since limits reset at
 * midnight UTC.
 */
const aiNotNow = new Map<string, string>();

/** The person opened the app, or changed its AI: its AI and Connect notices may show again. */
export function forgetAiNotNow(did: string) {
  aiNotNow.delete(`${did} setup`);
  aiNotNow.delete(`${did} limit`);
  for (const kind of Object.keys(PROVIDERS)) aiNotNow.delete(`${did} ${kind}`);
}

onBudgetChanged((did, what) => {
  if (what !== "limit") return;
  forgetAiNotNow(did);
  // The limit notice's own Raise limit: closing it after a save isn't a "Not now".
  if (limitNotice?.did === did) limitChanged = true;
});

export interface SetupNotice {
  /** The app's DID: a notice closed is remembered for it (aiNotNow). */
  did?: string;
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

export function askToSetUpAi(app: { bundleId: string; name: string; icon?: string; key: string }) {
  if (setup || aiNotNow.has(`${app.bundleId} setup`)) return;
  setup = { did: app.bundleId, appName: shownName(app.name), icon: app.icon, appKey: app.key };
  changed();
}

/** "PR Summaries wants to use your GitHub. Connect GitHub in Settings." An app's call through a provider found none connected. */
export function askToConnect(app: { bundleId: string; name: string; icon?: string; key: string }, kind: ProviderCapability, signedOut = false) {
  if (setup || aiNotNow.has(`${app.bundleId} ${kind}`)) return;
  setup = { did: app.bundleId, appName: shownName(app.name), icon: app.icon, appKey: app.key, kind, ...(signedOut ? { signedOut } : {}) };
  changed();
}

/**
 * The setup notice closed: Not now, Escape, Set up AI or Connect (Settings opens over the app, whose retries stay quiet
 * under it). It is remembered for its app (aiNotNow).
 */
export function dismissSetupNotice() {
  if (setup?.did) aiNotNow.set(`${setup.did} ${setup.kind ?? "setup"}`, "");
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
/** The app's limit changed while its notice showed. */
let limitChanged = false;

export function currentLimitNotice(): LimitNotice | undefined {
  return limitNotice;
}

export function askToRaiseLimit(app: { bundleId: string; name: string; icon?: string; key: string }) {
  if (limitNotice || aiNotNow.get(`${app.bundleId} limit`) === utcDay()) return;
  limitChanged = false;
  limitNotice = { did: app.bundleId, appName: shownName(app.name), icon: app.icon, appKey: app.key };
  changed();
}

export function dismissLimitNotice() {
  if (limitNotice && !limitChanged) aiNotNow.set(`${limitNotice.did} limit`, utcDay());
  limitNotice = undefined;
  changed();
}
