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
// "notifications" is the shell's alone: an app's frame can neither ask for it nor read it (sandbox.ts). Alto asks
// as an app that lists it in alto.apis opens, or from its notice in the avatar's menu, and only signed in: the
// account holds the grant, and the cloud pushes only for the apps the person allowed (src/lib/push.ts).
// "agents" is asked by alto.agents' first call alone (sandbox.ts), never through alto.permissions, and kept on this
// device: each start still takes the person's pick in Alto's own sheet (src/lib/agent-start.ts).
//
// Some grants also go into the app's frame (frameAllowFor): the browser keys
// those on Alto's origin, not the app's, so the frame gets them only once
// the user allowed this app here.
import { authorLine, type PublisherOf } from "./publisher";
import { shownName } from "./shown-name";
import { META, committed, done, req, store } from "./db";
import { UNREACHABLE, allLimits, clearLimit, LIMITS, onBudgetChanged, keepDeviceLimit, limitChanged } from "./ai-budget";
import { decide, onDecided, onDone, setKeeper, takesAway, waiting } from "./decisions";
import { accountView, enqueue, flush, onOutboxChanged, settled, whose, LAST_ACCOUNT_KEY, type AccountCap, type Unread } from "./grant-outbox";
import { DEFAULT_LIMIT } from "./ai-spend";
import { loadAccount } from "./cloud";
import { signedIn } from "./account-resource";
import { notice } from "./stale-chunks";
import { utcDay, type SpendLimit } from "./ai-spend";
import { APIS, BASE_FRAME_ALLOW, declares, frameAllow, type Api, type ConnectionsInfo, type FramePermission } from "./swbn/manifest";

import type { Capability as AppCapability } from "@alto-os/sdk";
/** The SDK's capabilities (alto.permissions), what an app may ask the shell for, and the ones Alto asks about itself. */
export type Capability = AppCapability | "notifications" | "agents";
import { promptQueue } from "./prompt-queue";
/** The capabilities that are a provider's connection (src/lib/connections-account.ts): the decision lives in the account. */
export type ProviderCapability = "github" | "atproto";
export type Grant = "granted" | "denied";
/** What is kept of an app's answers, by capability: none for one never asked. */
export type Kept = Partial<Record<Capability, Grant>>;
/** An app's answers now: "unread" for one the account may have but that couldn't be read, so nobody takes it for none. */
export type Grants = Partial<Record<Capability, Grant | Unread>>;

export const CAPABILITIES: Record<Capability, { label: string; ask: string; detail: string }> = {
  ai: {
    label: "AI",
    ask: "wants to use AI",
    detail: "It can send text and files to the AI model set up in Settings. Calls use your key, up to the daily limit you set.",
  },
  microphone: {
    label: "Microphone",
    ask: "wants to use your microphone",
    detail: "It can use your microphone while it's open. Your browser shows when the microphone is on.",
  },
  github: {
    label: "GitHub",
    ask: "wants to use your GitHub",
    detail:
      "Alto makes GitHub calls for it as you: it can read the repositories, pull requests and issues your GitHub account can see. It never sees your GitHub sign-in.",
  },
  atproto: {
    label: "Atmosphere account",
    ask: "wants to publish to your Atmosphere account",
    detail:
      "Alto publishes for it as you: it can add, change and delete records of the kinds it names. Anyone can see what it publishes. It can't read anything in your account, such as your DMs, or change the account itself, and it never sees your sign-in.",
  },
  // For an app that declares clipboard-read (alto.permissions), asked when the app asks; see frameAllowFor.
  clipboard: {
    label: "Clipboard",
    ask: "wants to read your clipboard",
    detail: "It can read what you've copied whenever you're using it. This applies the next time it starts.",
  },
  // For an app that declares local-network (alto.permissions), asked as it opens; see frameAllowFor.
  "local-network": {
    label: "Local network",
    ask: "wants to reach devices on your local network",
    detail: "It can connect to devices and servers on your network or tailnet, like a camera, a printer or a home server. Your browser asks too, the first time.",
  },
  // For an app that lists "agents" in alto.apis, asked at its first alto.agents call.
  agents: {
    label: "Agent sessions",
    ask: "wants to start and manage agent sessions on your computers",
    detail:
      "It can start a coding agent on one of your computers with its file open, after you pick the computer and the folder each time, and end the sessions it started. It sees only sessions with its file open, never what else is on your computers.",
  },
  // For an app that lists "notifications" in alto.apis, asked as it opens or from its notice in the avatar's menu.
  notifications: {
    label: "Notifications",
    ask: "wants to send you notifications",
    detail:
      "Its notices reach the devices where you turned notifications on, even with Alto closed, under its name. They can show on your lock screen. Recent notices also show in Alto, in the avatar's menu.",
  },
};

/**
 * A provider's words, for every place the shell names it: the prompt, the Connect notice and Settings. The refusals an
 * app's call gets are the cloud's own (PROVIDER_REFUSALS). `name` sits inside a sentence, `title` starts one.
 */
export const PROVIDERS: Record<ProviderCapability, { name: string; title: string; use: string; connect: string }> = {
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

/** The prompt's words for an app that may also change things on GitHub (alto.connections.github scopes include "write"). */
export const GITHUB_WRITE_DETAIL =
  "Alto makes GitHub calls for it as you: it can read and change the repositories, pull requests and issues your GitHub account can, as far as Alto's GitHub App allows. It never sees your GitHub sign-in.";

/** The AI prompt's words while an AI gateway app holds the role (Settings, Roles): its keys and limits apply, not Alto's. */
export const AI_GATEWAY_DETAIL = "It can send text and files to your AI gateway app, which uses its own keys and limits.";

// Own keys only: `in` is also true for what every object inherits ("toString", "constructor").
export const isCapability = (v: unknown): v is Capability => typeof v === "string" && Object.hasOwn(CAPABILITIES, v);
export const isProvider = (v: unknown): v is ProviderCapability => v === "github" || v === "atproto";

const KEY = "permissions";

/**
 * Signed in, the account is the one copy of each app's AI grant (with its limit, src/lib/ai-account.ts) and provider
 * grants (src/lib/connections-account.ts): they're read there with this device's waiting changes on top, and written
 * through the outbox (src/lib/grant-outbox.ts), so a change on one device holds on every other. This device's copy is
 * used signed out; what was made signed out moves into the outbox at the next sign-in (moveSignedOutGrants).
 */
export const inAccount = (cap: Capability): boolean => cap === "ai" || cap === "notifications" || isProvider(cap);

const ACCOUNT_CAPS = ["ai", "github", "atproto", "notifications"] as const satisfies readonly AccountCap[];

/** This device's grants, as it keeps them (all of them signed out; signed in, the ones the account doesn't hold). */
export async function deviceGrants(): Promise<Record<string, Kept>> {
  return ((await req((await store("readonly", META)).get(KEY))) as Record<string, Kept> | undefined) ?? {};
}

interface AllAnswers {
  /** One app's answers. */
  of(did: string): Grants;
  /** Every app's answers that are known. */
  known: Record<string, Kept>;
  /** The capabilities whose answers couldn't be read. */
  unread: Capability[];
  /** The scopes each known provider's yes covers. */
  scopes: GrantedScopes;
}
/**
 * Every app's answers. Signed in, the account has the ones it holds (inAccount), with this device's waiting changes,
 * and this device the others. With the sign-in out of reach nobody knows whose the account's are: unread, but for what
 * waits here and this device's own. A no not kept yet holds over all of it; a yes counts once it is kept.
 */
async function readAll(force = false): Promise<AllAnswers> {
  // One kept while the answers were read may be in neither: read again.
  const before = waiting();
  const [mine, view] = await Promise.all([deviceGrants(), accountView(force)]);
  const still = new Set(waiting().map((d) => d.id));
  if (before.some((d) => !still.has(d.id))) return readAll();
  const outOfReach = !!view && !(await signedIn());
  const scopes: GrantedScopes = !view || outOfReach ? await deviceScopes() : {};
  const refused = new Map(waiting().filter(takesAway).map((d) => [`${d.did} ${d.cap}`, d]));
  const answer = (did: string, cap: Capability): Grant | Unread | undefined => {
    const refusal = refused.get(`${did} ${cap}`);
    if (refusal) return refusal.kind === "no" ? "denied" : undefined;
    const own = mine[did]?.[cap];
    if (!view || !inAccount(cap)) return own;
    const p = view[cap as AccountCap].of(did);
    if (p === "unread") return (outOfReach && own) || "unread";
    return p && (p.allowed ? "granted" : "denied");
  };
  const of = (did: string): Grants =>
    Object.fromEntries((Object.keys(CAPABILITIES) as Capability[]).flatMap((cap) => {
      const a = answer(did, cap);
      return a ? [[cap, a]] : [];
    }));
  if (view)
    for (const cap of ["github", "atproto"] as const)
      for (const [did, p] of view[cap].known) if (p.allowed) (scopes[did] ??= {})[cap] = p.scopes;
  const known: Record<string, Kept> = {};
  for (const did of new Set([...Object.keys(mine), ...[...refused.values()].map((d) => d.did), ...(view ? ACCOUNT_CAPS.flatMap((cap) => view[cap].known.map(([d]) => d)) : [])]))
    for (const [cap, a] of Object.entries(of(did)) as [Capability, Grant | Unread][]) if (a !== "unread") (known[did] ??= {})[cap] = a;
  const unread = view ? ACCOUNT_CAPS.filter((cap) => !view[cap].read) : [];
  noteUnread(unread);
  return { of, known, unread, scopes };
}

/** How often answers that couldn't be read are asked for again, while something shown listens. */
const UNREAD_AGAIN_MS = 10_000;
let lastUnread = "";
let readAgain: ReturnType<typeof setTimeout> | undefined;
/** Tells every listener as answers stop or start reading, and reads again until they all do. */
function noteUnread(unread: Capability[]) {
  if (unread.join() !== lastUnread) {
    lastUnread = unread.join();
    queueMicrotask(() => listeners.forEach((fn) => fn(undefined)));
  }
  if (!unread.length || !listeners.size) return;
  readAgain ??= setTimeout(() => {
    readAgain = undefined;
    readAll().catch((e: unknown) => reportError(e));
  }, UNREAD_AGAIN_MS);
}

/** Hears each app whose answers changed; undefined: any app's may have (answers stopped or started reading). */
type Listener = (did: string | undefined) => void;
const listeners = new Set<Listener>();
export function onPermissionsChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// A change taken, dropped or refused by the account: Settings shows where each stands.
onOutboxChanged((did) => listeners.forEach((fn) => fn(did)));

/** Reads the account's grants again (another device may have changed them), and tells listeners of every app's. */
export async function refreshAccountGrants(): Promise<void> {
  if (!(await whose())) return;
  const { known, unread } = await readAll(true);
  if (unread.length === ACCOUNT_CAPS.length) return;
  void flush();
  for (const [did, kept] of Object.entries(known)) if (ACCOUNT_CAPS.some((cap) => kept[cap])) for (const fn of listeners) fn(did);
}

// Back in view, the account's answers are read again: a Reset or a new limit on another device holds here too.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshAccountGrants();
  });
}

export async function grantsOf(did: string): Promise<Grants> {
  return (await readAll()).of(did);
}

/** Every app's answers that could be read, and the capabilities whose couldn't. */
export async function allGrants(): Promise<Pick<AllAnswers, "known" | "unread">> {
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

/** True when the scopes allowed include every one of `wanted`. */
const coversScopes = (allowed: readonly string[], wanted: readonly string[]) => wanted.every((s) => allowed.includes(s));

/**
 * Sets or clears (undefined: ask again next time) one grant: signed in, an AI or provider grant in the account (inAccount),
 * anything else on this device. `scopes`, a provider's: what the person was shown as they said yes (GrantedScopes); a
 * provider's yes set without them covers no scope, and only these reach the account. `limit`, AI's: the daily limit
 * that goes with the grant (the prompt's; null is No limit); without one the account keeps the app's own. Signed in, it
 * holds here at once and reaches the account through the outbox (grant-outbox.ts), which Settings shows as waiting or refused.
 *
 * The decision takes its time and its place here, in the click (decisions.ts). A no, or an answer taken back, holds
 * from then on. Rejects when it couldn't be kept: say so where the person decided (a no still holds, and is tried again).
 */
export function setGrant(did: string, cap: Capability, grant: Grant | undefined, scopes?: string[], limit?: SpendLimit): Promise<void> {
  return decide(grant === "granted" ? { did, cap, kind: "yes", scopes, limit } : { did, cap, kind: grant ? "no" : "ask-again" });
}

/** Ends every answer the app `did` was given, here and in the account: it asks again for each. They hold no more from this call on. */
export async function endGrants(did: string): Promise<void> {
  await Promise.all((Object.keys(await grantsOf(did)) as Capability[]).map((cap) => setGrant(did, cap, undefined)));
}

/** How long a yes or a limit clicked before the sign-in was read may wait for it: after that, whose it was isn't known. */
const UNSIGNED_MS = 60_000;

/**
 * Keeps one decision where its answer lives, each after the ones before it (decisions.ts): the account of who made it
 * (through the outbox), else this device. With the sign-in out of reach and nobody's name on it, a no goes to both (the
 * account last signed in here), and a yes or a limit is refused, as whose it is isn't known.
 */
setKeeper(async (d) => {
  const { did, cap, at, seq } = d;
  const now = inAccount(cap) && !d.account ? await whose() : undefined;
  const away = takesAway(d);
  if (!away && now) {
    if (!now.reached || Date.now() - at > UNSIGNED_MS) throw new Error(UNREACHABLE);
  }
  const id = inAccount(cap) ? (d.account ?? now?.id) : undefined;
  if (id) {
    const c = cap as AccountCap;
    if (d.kind === "limit") await enqueue(id, { kind: "limit", did, cap: "ai", at, seq, limit: d.limit });
    else if (d.kind === "ask-again") await enqueue(id, { kind: "reset", did, cap: c, at, seq });
    else {
      const allowed = d.kind === "yes";
      const policy =
        c === "ai"
          ? { allowed, ...(d.kind === "yes" && d.limit !== undefined && { limit: d.limit }) }
          : c === "notifications"
            ? // A yes names the app: every push from it shows that name as its title (workers/cloud/push.ts).
              { allowed, ...(allowed && { name: await appNameOf(did) }) }
            : { allowed, scopes: (d.kind === "yes" && d.scopes) || [] };
      await enqueue(id, { kind: "set", did, cap: c, at, seq, policy });
    }
  }
  if (!id || (now && !now.reached)) {
    if (cap === "notifications" && d.kind === "yes") throw new Error("Sign in to Alto to get notifications.");
    if (d.kind === "limit") await keepDeviceLimit(did, d.limit);
    else await setDeviceGrant(did, cap, d.kind === "yes" ? "granted" : d.kind === "no" ? "denied" : undefined, at, d.kind === "yes" ? d.scopes : undefined, d.kind === "yes" ? d.limit : undefined);
  }
});
// In every tab, whichever kept it.
onDone(({ did, cap, kind }) => {
  if (kind === "limit") return limitChanged(did);
  // A decision, or "Ask next time": the app may ask again.
  dismissed.delete(`${did} ${cap}`);
  if (cap === "ai") forgetAiNotNow(did);
  listeners.forEach((fn) => fn(did));
});
onDecided(({ did }) => listeners.forEach((fn) => fn(did)));

/**
 * The AI and provider grants this device holds that were made signed out, by app and capability: each with the account
 * last signed in here when it was made (its user id), or null when none had been. Only a grant tagged with the account
 * now signing in goes to it (moveSignedOutGrants); any other is another person's, or nobody's, and is dropped. One
 * kept from before this list, or made while the sign-in couldn't be read, never goes up either.
 */
const SIGNED_OUT_KEY = "permission-signed-out";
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
      // One without a time is from before they were kept: older than any other.
      const at = made?.[did]?.[cap];
      if (grant && cap === "ai") await enqueue(userId, { kind: "upload", did, cap, at: at ?? 1, seq: at ?? 1, policy: { allowed, limit: limits[did] === undefined ? DEFAULT_LIMIT : limits[did]! } });
      else if (grant && isProvider(cap)) await enqueue(userId, { kind: "upload", did, cap, at: at ?? 1, seq: at ?? 1, policy: { allowed, scopes: allowed ? scopes[did]?.[cap] ?? [] : [] } });
      await clearDeviceGrant(did, cap);
    }
  }
  const s = await store("readwrite", META);
  // One transaction: a put that fails aborts it, and the delete's commit is refused with it.
  s.put(userId, LAST_ACCOUNT_KEY);
  await committed(s.delete(SIGNED_OUT_AT_KEY));
}

/** Drops one of this device's AI or provider grants (with its scopes, and AI's limit): the account holds it now. */
export async function clearDeviceGrant(did: string, cap: Capability): Promise<void> {
  await setDeviceGrant(did, cap, undefined, Date.now());
  if (cap === "ai") await clearLimit(did);
}

async function setDeviceGrant(did: string, cap: Capability, grant: Grant | undefined, at: number, scopes?: string[], limit?: SpendLimit): Promise<void> {
  if (cap === "ai" && grant === "granted" && limit !== undefined) await keepDeviceLimit(did, limit);
  const signedOut = inAccount(cap) && !!grant && (await loadAccount()).status === "signed-out";
  const last = signedOut ? (((await req((await store("readonly", META)).get(LAST_ACCOUNT_KEY))) as string | undefined) ?? null) : null;
  const s = await store("readwrite", META);
  const all = ((await req(s.get(KEY))) as Record<string, Kept> | undefined) ?? {};
  const mine = { ...all[did] };
  if (grant) mine[cap] = grant;
  else delete mine[cap];
  if (Object.keys(mine).length) all[did] = mine;
  else delete all[did];
  s.put(all, KEY);
  if (inAccount(cap)) {
    const tagged = await readSignedOut(s);
    const caps = { ...tagged[did] };
    delete caps[cap];
    if (grant && signedOut) caps[cap] = last;
    if (Object.keys(caps).length) tagged[did] = caps;
    else delete tagged[did];
    s.put(tagged, SIGNED_OUT_KEY);
    const made = ((await req(s.get(SIGNED_OUT_AT_KEY))) as SignedOutAt | undefined) ?? {};
    const when = { ...made[did] };
    delete when[cap];
    if (grant && signedOut) when[cap] = at;
    if (Object.keys(when).length) made[did] = when;
    else delete made[did];
    s.put(made, SIGNED_OUT_AT_KEY);
  }
  if (isProvider(cap)) {
    const granted = ((await req(s.get(SCOPES_KEY))) as GrantedScopes | undefined) ?? {};
    const theirs = { ...granted[did] };
    if (grant === "granted" && scopes) theirs[cap] = [...scopes];
    else delete theirs[cap];
    if (Object.keys(theirs).length) granted[did] = theirs;
    else delete granted[did];
    s.put(granted, SCOPES_KEY);
  }
  // Its writes are kept once the transaction commits (db.ts committed): a request's success isn't the write.
  await done(s.transaction);
}

/** The name this device shows for an installed app, as a push from it is titled; throws for an app not installed here. */
async function appNameOf(did: string): Promise<string> {
  const app = (await (await import("./apps")).listApps()).find((a) => a.bundleId === did);
  if (!app) throw new Error("Open the app on this device to allow its notifications.");
  return shownName(app.name, app.bundleId);
}

// --- Prompts: one at a time, shown by PermissionPrompts.

export interface Prompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as Alto checked it (publisher.ts authorLine). */
  publisher: string;
  cap: Capability;
  /** A provider's: the scopes the app's manifest declares (GitHub's prompt says when it may write; the Atmosphere account's names each kind of record). */
  scopes?: string[];
  answer: (grant: Grant | undefined, limit?: SpendLimit) => void;
}

const prompts = promptQueue<Prompt>();
const pending = new Map<string, Promise<{ allowed: boolean; why?: NoReason }>>();

export const currentPrompt = prompts.current;
export const onPrompts = prompts.on;
const changed = prompts.changed;

/** `${did} ${cap}` whose prompt the user dismissed (Escape) in this page: a no, not asked again till they decide. */
const dismissed = new Set<string>();

type Asker = PublisherOf & { name: string; icon?: string; key: string; connections?: ConnectionsInfo; apis?: Api[] };

/**
 * Why a permission is a no (askPermission): not in the manifest's alto.apis ("not-declared"), notifications with no
 * account pushes to send them ("no-push"), the account or the sign-in out of reach, so its answer can't be read
 * ("account-unreadable"), a Don't allow kept ("denied"), a question closed earlier in this page ("dismissed"), or the
 * question asked now and closed ("closed") or its yes not kept ("not-saved"). All but the last two return without asking.
 */
export type NoReason = "not-declared" | "no-push" | "account-unreadable" | "denied" | "dismissed" | "closed" | "not-saved";

/**
 * The person pressed something of the shell's own to be asked again (the chat's Allow AI): a question they closed no
 * longer holds it back, as an app's own retries never bring it back. A stored no still stands (Settings changes it).
 */
export function askAgain(app: Asker, cap: Capability): Promise<{ allowed: boolean; why?: NoReason }> {
  dismissed.delete(`${app.bundleId} ${cap}`);
  return askPermission(app, cap);
}

/**
 * Whether the app may use `cap`, asking the user if it never has (askPermission says why not). One question per app
 * and capability at a time; a dismissed prompt is a no, and isn't asked again in this page until the user decides
 * (setGrant: Settings, App info), so an app can't ask over and over. `again` asks even after a yes (the app now
 * declares more than the person saw). It answers no without asking when the manifest doesn't declare `cap`, for
 * notifications without account pushes, signed in with the account unreadable, after a kept Don't allow, and after a
 * question closed in this page (NoReason). Signed in, a yes the account keeps resolves once the account has it
 * (grant-outbox.ts settled), so a call made on it isn't refused for arriving first.
 */
export function requestPermission(app: Asker, cap: Capability, again = false): Promise<boolean> {
  return askPermission(app, cap, again).then((r) => r.allowed);
}

/** requestPermission, with why it is a no. */
export function askPermission(app: Asker, cap: Capability, again = false): Promise<{ allowed: boolean; why?: NoReason }> {
  // An API the app's manifest doesn't list (alto.apis) is never asked about: the manifest is the ceiling.
  if (!mayAsk(app.apis, cap)) return Promise.resolve({ allowed: false, why: "not-declared" });
  const did = app.bundleId;
  const k = `${did} ${cap}`;
  const inflight = pending.get(k);
  if (inflight) return inflight;
  const p = (async (): Promise<{ allowed: boolean; why?: NoReason }> => {
    // Notifications go through the account (src/lib/push.ts): signed out, or with its pushes unreadable, nothing is asked.
    if (cap === "notifications" && !(await (await import("./push")).loadCloudPush())) return { allowed: false, why: "no-push" };
    const all = await readAll();
    const grant = all.of(did)[cap];
    // The account is out of reach: its answer can't be read, so no yes, and no question that would replace it.
    if (grant === "unread") return { allowed: false, why: "account-unreadable" };
    // A provider's yes covers the scopes its prompt named: one the app declares now beyond them is asked about.
    const scopes = isProvider(cap) ? app.connections?.[cap]?.scopes ?? [] : undefined;
    const covered = !scopes || !isProvider(cap) || coversScopes(all.scopes[did]?.[cap] ?? [], scopes);
    if (grant === "denied") return { allowed: false, why: "denied" };
    // A yes is answered once the account has it: the account checks the call that comes next.
    const allowed = async () => {
      if (inAccount(cap)) await settled(did, cap as AccountCap);
      return { allowed: true };
    };
    if (grant === "granted" && !again && covered) return allowed();
    if (dismissed.has(k)) return { allowed: false, why: "dismissed" };
    const [answer, limit] = await prompts.ask({ appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, publisher: authorLine(app), cap, ...(scopes ? { scopes } : {}) });
    // AI's prompt also sets the app's daily spend limit (src/lib/ai-budget.ts), with the grant.
    if (answer) {
      try {
        await setGrant(did, cap, answer, scopes, limit);
      } catch (e) {
        reportError(e);
        notice("Alto couldn't save your answer. Reload and try again.");
        return { allowed: false, why: answer === "denied" ? "denied" : "not-saved" };
      }
    } else dismissed.add(k);
    return answer === "granted" ? allowed() : { allowed: false, why: answer === "denied" ? "denied" : "closed" };
  })().finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}

/**
 * Whether the manifest's alto.apis (undefined: from before it) leaves `cap` to ask about: "ai", "microphone" and
 * "notifications" are among them, and "notifications" only where listed (declares).
 */
export const mayAsk = (apis: readonly Api[] | undefined, cap: Capability): boolean => !Object.hasOwn(APIS, cap) || declares(apis, cap as Api);

/**
 * The allow attribute for an app's frame: copying and the wake lock (BASE_FRAME_ALLOW), the mic once granted (and
 * listed in alto.apis, for a manifest that has it), and what
 * the app declared (alto.permissions), those Alto asks about (ASKED_FRAME_PERMISSIONS: the clipboard, the local
 * network) only once granted. An iframe reads allow when it navigates, so a grant applies from the app's next launch: a
 * running app is reloaded for it only when it asks (alto.restart()).
 */
export function frameAllowFor(declared: readonly FramePermission[] | undefined, grants: Grants, apis?: readonly Api[]): string {
  const granted = (cap: Capability) => grants[cap] === "granted";
  return [...BASE_FRAME_ALLOW, ...(granted("microphone") && mayAsk(apis, "microphone") ? ["microphone"] : []), ...frameAllow(declared, granted)].join("; ");
}

/**
 * An app frame's allow, with the local network when the file it opened is on a host the person connected here whose
 * metadata says it is on their own network (saved-hosts.ts fileOnLocalNetwork): its own calls to that host (backend.fetch) are local-network requests, which Chrome
 * makes only from a frame the local network was delegated to, every frame up to the shell. Chrome asks the person once
 * for the shell's origin, and that grant then covers every such frame: the app can reach the person's network as the
 * shell may, its home server and whatever else is on it. So only apps the person opened on such a host's file get it,
 * never one on an Alto cloud file or none (AUI-942: Simon chose this over a public endpoint for those calls).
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
  if (limitNotice?.did === did) noticeLimitChanged = true;
});

export interface SetupNotice {
  /** The app's DID: a notice closed is remembered for it (aiNotNow). */
  did?: string;
  appName: string;
  icon?: string;
  appKey: string;
  /** What to set up: AI (the default), or a provider (connect it, signed in). */
  kind?: ProviderCapability;
  /** A provider: Alto isn't signed in, so there is nothing to connect it to yet. */
  signedOut?: boolean;
}

let setup: SetupNotice | undefined;

export function currentSetupNotice(): SetupNotice | undefined {
  return setup;
}

export function askToSetUpAi(app: { bundleId: string; name: string; icon?: string; key: string }) {
  if (setup || aiNotNow.has(`${app.bundleId} setup`)) return;
  setup = { did: app.bundleId, appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key };
  changed();
}

/** "PR Summaries wants to use your GitHub. Connect GitHub in Settings." An app's call through a provider found none connected. */
export function askToConnect(app: { bundleId: string; name: string; icon?: string; key: string }, kind: ProviderCapability, signedOut = false) {
  if (setup || aiNotNow.has(`${app.bundleId} ${kind}`)) return;
  setup = { did: app.bundleId, appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, kind, ...(signedOut ? { signedOut } : {}) };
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
let noticeLimitChanged = false;

export function currentLimitNotice(): LimitNotice | undefined {
  return limitNotice;
}

export function askToRaiseLimit(app: { bundleId: string; name: string; icon?: string; key: string }) {
  if (limitNotice || aiNotNow.get(`${app.bundleId} limit`) === utcDay()) return;
  noticeLimitChanged = false;
  limitNotice = { did: app.bundleId, appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key };
  changed();
}

export function dismissLimitNotice() {
  if (limitNotice && !noticeLimitChanged) aiNotNow.set(`${limitNotice.did} limit`, utcDay());
  limitNotice = undefined;
  changed();
}

/**
 * An app moved to another DID (src/lib/did-moves.ts): this device's grants, their scopes, signed-out tags and AI limit go from
 * `from` to `to`, unless `to` has its own already. The account's (AI, notifications, providers) follow in the cloud,
 * which keeps them for the app under either DID (workers/cloud/did-alias.ts).
 */
export async function moveDeviceGrants(from: string, to: string): Promise<void> {
  const s = await store("readwrite", META);
  for (const key of [KEY, SCOPES_KEY, SIGNED_OUT_KEY, SIGNED_OUT_AT_KEY, LIMITS]) {
    const byApp = (await req(s.get(key))) as Record<string, unknown> | undefined;
    if (!byApp || !(from in byApp)) continue;
    const next = { ...byApp };
    if (!(to in next)) next[to] = next[from];
    delete next[from];
    s.put(next, key);
  }
  await done(s.transaction);
}
