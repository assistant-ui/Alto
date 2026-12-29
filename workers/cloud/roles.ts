// OS roles in the cloud (packages/app-bundle/src/app-roles.ts): which app holds each of a person's roles (Workspace keeps
// it), the checks on picking one, and the way a call reaches the holder.
//
// A call for a role goes from the calling app to the host (this cloud) to the holder's LiveWorker, the person's home
// file of the holder app, never through the shell: the host names the caller in Call.serving, from what it knows
// itself (the app whose server made the call, Gateway's props), and the runner hands it to the holder as
// env.alto.caller().serving. The shell's own AI calls for an app's page name that app, as they did before roles; the
// sign-in work's origin proof is what will prove a page's app (the federation notes).
//
// AI gateway: with no holder, Alto's built-in gateway serves the call (workers/cloud/ai/gateway.ts, the person's key in
// AiAccount, as before). With one, the host still asks AiAccount whether the person allowed the calling app AI at all
// (the same grant and prompt), then sends the call to the holder in the gateway's wire protocol, which keeps its own
// keys and spend.
//
// Where the holder has no key for the provider the app asked for, another of its providers may answer only as the person
// said for this app (AiAccount instead): each call carries that (AI_INSTEAD_HEADER). One the holder refuses for it
// ("other-provider") is noted, for the shell to ask as the call fails, or once the app is next opened (insteadOf).
// Alto's built-in AI, which only has Claude, asks the same way before it answers for another provider (builtInRefuses).
import { appRunner, appStore, storageDid } from "./identity/did/did-alias";
import { fail } from "./answers";
import { readRequestCapped } from "./platform/bodies";
import { isPlatformHeader } from "../../packages/protocol/src/cloud-headers";
import type { Call } from "./runtime/requests";
import { log } from "./platform/log";
import { AI_GATEWAY_PATH, AI_INSTEAD_HEADER, AI_INSTEAD_PATH, OLD_AI_GATEWAY_PATH, ROLES, isRole, lacksHome, mayHoldRole, type RoleName, type RolesState } from "../../packages/app-bundle/src/app-roles";
import { MAX_AI_REQUEST } from "../dashboard/src/lib/ai-call";
import { BUILT_IN, onlyClaude, otherThanClaude, withProvider, type InsteadAnswers, type OtherProvider } from "../../packages/ai/src/providers";
import { parseDid } from "../../packages/app-bundle/src/swbn/identity";
import type { Deployed } from "./apps/deployment/deploy";

/** The person's roles, as their Workspace keeps them. */
export function rolesOf(exports: any, user: string): Promise<RolesState> {
  return exports.Workspace.getByName(user).roles();
}

/**
 * Settings' PUT /roles { role, app } (app null: the built-in one): `app` must be a DID whose newest build in the cloud
 * declares the role (alto.roles), and one that may hold it (mayHoldRole, lacksHome). Answers the roles after, or a
 * refusal.
 */
export async function pickHolder(exports: any, user: string, role: unknown, app: unknown): Promise<RolesState | Response> {
  if (!isRole(role)) return fail("bad-role", "Name a role Alto knows, like ai-gateway.", 400);
  const workspace = exports.Workspace.getByName(user);
  if (app === null) return workspace.setRole(role, null);
  if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID, or null for Alto's own.", 400);
  if (!mayHoldRole(role, app)) return fail("not-allowed", "Only apps Alto lists for this role can hold it.", 403);
  // The store is the shell's alone: the cloud never calls it, and has no build of an app without a server to read this in.
  // Each device reads the app's own manifest before it lets it hold the role (packages/app-bundle/src/app-roles.ts canHoldRole).
  if (role === "store") return workspace.setRole(role, app);
  const latest: Deployed | null = await appStore(exports, await storageDid(exports, app)).latest();
  if (!latest) return fail("not-uploaded", "Open this app in Alto once, signed in, so the cloud has it.", 409);
  if (!latest.roles?.includes(role)) return fail("not-declared", "This app doesn't say it can fill that role (alto.roles).", 403);
  if (lacksHome(role, latest)) return fail("no-home", `This app has no home file, so it can't be the ${ROLES[role].title.toLowerCase()}.`, 403);
  return workspace.setRole(role, app);
}

const NO_FILE = (message: string) =>
  Response.json({ error: { message, type: "invalid_request_error", code: "no-gateway" } }, { status: 403, headers: { "cache-control": "no-store" } });

/**
 * Sends one call the host makes for `serving` (an OS role and the app it serves) to `user`'s home file of `holder`: POST `path` with `headers` and `body`. The holder's answer comes back
 * as it is, but for the platform's headers. With no home file: undefined.
 */
export async function toHome(
  exports: any,
  opts: { user: string; holder: string; serving: Call["serving"] & {}; path: string; headers: Headers; body: Uint8Array<ArrayBuffer>; signal?: AbortSignal },
): Promise<Response | undefined> {
  const { user } = opts;
  // The role's app, by the DID its data is kept under (did-alias.ts).
  const holder = await storageDid(exports, opts.holder);
  const home: { className: string; name: string } | null = await appStore(exports, holder).homeOf(user);
  if (!home) return undefined;
  const call: Call = { app: holder, user, target: { kind: "actor", className: home.className, name: home.name, path: opts.path }, client: {}, serving: opts.serving };
  const headers = new Headers();
  for (const [k, v] of opts.headers) if (!isPlatformHeader(k)) headers.set(k, v);
  headers.set("x-alto-call", JSON.stringify(call));
  const res: Response = await appRunner(exports, holder, home).fetch(
    new Request(`https://cloud.invalid${opts.path}`, { method: "POST", headers, body: opts.body, signal: opts.signal }),
  );
  const out = new Headers();
  for (const k of ["content-type", "cache-control"]) {
    const v = res.headers.get(k);
    if (v !== null) out.set(k, v);
  }
  if (!out.has("cache-control")) out.set("cache-control", "no-store");
  return new Response(res.body, { status: res.status, headers: out });
}

/**
 * Sends one call for `role` to the person's holder `holder`, from `caller` (a DID, or an app from a URL by its URL),
 * to the holder's home file (toHome).
 */
export async function toHolder(
  exports: any,
  opts: { user: string; role: RoleName; holder: string; caller: string; path: string; headers: Headers; body: Uint8Array<ArrayBuffer>; signal?: AbortSignal },
): Promise<Response> {
  const { role, caller, ...rest } = opts;
  return (
    (await toHome(exports, { ...rest, serving: { role, app: caller } })) ??
    NO_FILE("Your AI gateway app isn't set up yet. Open it once, or pick Alto's own in Settings, under Roles.")
  );
}

/** A refusal in the gateway's shape (workers/cloud/ai/gateway.ts Refusal). */
type GatewayRefusal = { status: number; type: string; code: string; message: string };
const refusal = (r: GatewayRefusal) =>
  Response.json({ error: { message: r.message, type: r.type, code: r.code } }, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * One AI call of `caller`'s for `user`, served by their AI gateway app when one holds the role; undefined when none
 * does, and Alto's built-in gateway serves it. `request`: the call in the gateway's wire protocol (its model and
 * streaming headers, its JSON body), read here up to MAX_AI_REQUEST. `grant`: the person's AI grant for the caller
 * (AiAccount), checked first, a refusal in the gateway's shape.
 */
export async function aiByRole(
  exports: any,
  user: string,
  caller: string,
  call: { modelId: string | null; streaming: boolean; body: Uint8Array<ArrayBuffer> | Request; signal?: AbortSignal },
  grant: AiGrant,
): Promise<Response | undefined> {
  const holder = (await rolesOf(exports, user)).holders["ai-gateway"];
  if (!holder) return undefined;
  const granted = await grant.ask();
  if ("code" in granted) return refusal(granted);
  const body = call.body instanceof Request ? await readRequestCapped(call.body, MAX_AI_REQUEST) : call.body;
  if (!body) return refusal({ status: 413, type: "invalid_request_error", code: "too-large", message: "The AI request is over 4 MB." });
  const headers = new Headers({ "content-type": "application/json", "ai-language-model-streaming": String(call.streaming) });
  if (call.modelId) headers.set("ai-language-model-id", withProvider(call.modelId.replace(/[^\x20-\x7e]/g, "?")));
  headers.set(AI_INSTEAD_HEADER, Object.entries(granted.instead).map(([use, { ok }]) => (ok ? use : `!${use}`)).join(",") || "none");
  let res = await toHolder(exports, { user, role: "ai-gateway", holder, caller, path: AI_GATEWAY_PATH, headers, body, signal: call.signal });
  // A holder on a build from before the Alto rename serves only the old path, and answers 404 at the new one.
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    res = await toHolder(exports, { user, role: "ai-gateway", holder, caller, path: OLD_AI_GATEWAY_PATH, headers, body, signal: call.signal });
  }
  if (res.status === 403) {
    const said = (await res.clone().json().catch(() => null)) as { error?: { code?: string; asked?: string } } | null;
    if (said?.error?.code === "other-provider" && said.error.asked) await grant.refusedProvider(said.error.asked);
  }
  log("ai", { app: parseDid(caller) ? caller : "url-app", status: res.status, model: call.modelId, via: "role", holder });
  return res;
}

/**
 * The refusal of a call to Alto's built-in AI for a model that isn't Claude's, unless the person let Claude answer the app
 * instead. A call the grant refuses anyway is left to it (the budget's authorize).
 */
export async function builtInRefuses(model: string | null, grant: AiGrant): Promise<Response | undefined> {
  const asked = otherThanClaude(model);
  if (!asked) return undefined;
  const granted = await grant.ask();
  if ("code" in granted || granted.instead[BUILT_IN]?.ok) return undefined;
  await grant.refusedProvider(asked);
  return refusal({ status: 403, type: "invalid_request_error", code: "other-provider", message: onlyClaude(asked).message });
}

/** The person's AI grant for one app (AiAccount): asked for before a call, and told of a provider its holder has no key for. */
export interface AiGrant {
  ask(): Promise<GatewayRefusal | { instead: InsteadAnswers }>;
  refusedProvider(asked: string): Promise<void>;
}

/**
 * The question the shell is to ask before another provider answers `caller` (packages/ai/src/providers.ts OtherProvider), as the holder has
 * it now: a key added since leaves none. With no holder, Alto's built-in AI's. `answer`: what the person said to it before.
 */
export async function insteadOf(exports: any, user: string, caller: string): Promise<{ question: OtherProvider; answer?: boolean } | null> {
  const holder = (await rolesOf(exports, user)).holders["ai-gateway"];
  const kept: { answers: InsteadAnswers; asked?: string } = await exports.AiAccount.getByName(user).instead(await storageDid(exports, caller));
  if (!holder) {
    const asked = otherThanClaude(kept.asked);
    return asked ? { question: onlyClaude(asked).question, answer: kept.answers[BUILT_IN]?.ok } : null;
  }
  const body = new TextEncoder().encode(JSON.stringify({ asked: kept.asked }));
  const headers = new Headers({ "content-type": "application/json" });
  const res = await toHolder(exports, { user, role: "ai-gateway", holder, caller, path: AI_INSTEAD_PATH, headers, body });
  // A holder on a build from before the question has none.
  const question = res.ok ? ((await res.json()) as OtherProvider | null) : null;
  if (!question) return null;
  return { question, answer: kept.answers[question.use]?.ok };
}
