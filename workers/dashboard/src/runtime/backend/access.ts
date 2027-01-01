import type { BackendFrame } from "./port";
import { readRefusal } from "../../platform/cloud/refusal";
import { isRole, type Role } from "../../../../../packages/protocol/src/live-workers";
import { ROLE_HEADER } from "../../../../../packages/protocol/src/cloud-headers";
import { BUILD_CHANGED } from "../../../../../packages/protocol/src/screen-calls";
import { DRAFT_ANSWER } from "../../../../../packages/protocol/src/guest-calls";

/** Whether one of the app server's model calls since `since` (the cloud's ms) was refused, and why. */
export async function aiRefusedSince(did: string, since: string): Promise<string | null> {
  const res = await fetch(`/api/cloud/ai/refused?app=${encodeURIComponent(did)}&since=${encodeURIComponent(since)}`, {
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => undefined);
  if (!res?.ok) return null;
  return ((await res.json().catch(() => null)) as { refused?: string | null } | null)?.refused ?? null;
}

export interface Access {
  /** The daily allowance for a guest draft ran out. */
  day?: true;
  /** "refused": the app itself said no to this call, which says nothing of the file but the person's role in it. */
  state: "ok" | "refused" | "signed-out" | "unreachable" | "no-answer" | "not-member" | "missing";
  liveWorker?: string;
  role?: Role;
  server?: true;
  making?: true;
}

export const liveWorkerOf = (path: string) => {
  const m = /^\/actor\/([^/?]+)/.exec(path);
  return m ? decodeURIComponent(m[1]) : undefined;
};

/** What an answer to a frame's backend call at `path` says about the person's access. */
export async function accessOf(res: Response, path: string): Promise<Access | undefined> {
  const liveWorker = liveWorkerOf(path);
  const server = path.startsWith("/server/");
  const making = /^\/actors\/[^/?]/.test(path);
  const at = (state: Access["state"]): Access => ({ state, ...(liveWorker && { liveWorker }), ...(server && { server: true as const }), ...(making && { making: true as const }) });
  const role = res.headers.get(ROLE_HEADER);
  const inIt = isRole(role) && liveWorker ? { role } : undefined;
  if (res.ok || res.status === 101) return { ...at("ok"), ...inIt };
  const refused = inIt && { ...at("refused"), ...inIt };
  if (res.status === 429 && liveWorker && ((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error === DRAFT_ANSWER.day) return { ...at("ok"), day: true };
  if (res.status !== 401 && res.status !== 403 && res.status !== 404 && res.status < 500) return refused;
  const err = (await res.clone().json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && err?.error === "signed-out") return at("signed-out");
  if (res.status === 503 && err?.error === "unreachable") return at("unreachable");
  // Any other failure of the host's, or no answer from it ("no-answer"): but for one not added here ("no-host"), which
  // trying again doesn't change.
  if (res.status >= 500 && !readRefusal(res.status, err).answered && err?.error !== "no-host" && liveWorker) return at("no-answer");
  if (res.status === 403 && err?.error === "not-member" && liveWorker) return at("not-member");
  if (res.status === 404 && err?.error === "no-actor" && liveWorker) return at("missing");
  return refused;
}

/** One of the app's own calls, made straight to its host (@alto-os/sdk ownCall): what its answer said. */
export type Seen = { op: "seen"; id?: undefined; path: string; status: number; error?: string; "x-alto-role"?: string; "x-alto-ai-refused"?: string; "x-alto-ai-since"?: string };

export async function seen(m: Seen, { current, onAccess, onAiRefused, onBuildChanged }: BackendFrame) {
  if (typeof m.path !== "string" || typeof m.status !== "number") return;
  const path = m.path.slice(0, 4096);
  const headers = new Headers();
  const role = m["x-alto-role"];
  if (typeof role === "string") headers.set(ROLE_HEADER, role.slice(0, 32));
  const error = typeof m.error === "string" ? m.error.slice(0, 64) : undefined;
  const status = m.status >= 200 && m.status <= 599 ? m.status : 500;
  const access = await accessOf(new Response(error ? JSON.stringify({ error }) : null, { status, headers }), path);
  if (access) onAccess?.(access);
  if (status === BUILD_CHANGED.status && error === BUILD_CHANGED.error) onBuildChanged?.();
  const since = m["x-alto-ai-since"] ?? (m["x-alto-ai-refused"] !== undefined ? String(Date.now() - 60_000) : undefined);
  if (onAiRefused && typeof since === "string" && /^\d{1,16}$/.test(since)) {
    const app = await current();
    void aiRefusedSince(app.did, since).then((r) => r && onAiRefused(r));
  }
}
