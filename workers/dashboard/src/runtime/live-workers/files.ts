import type { BackendApp, FileApp } from "../backend/app";
import { limited } from "../../platform/cloud/answer-limit";
import { lostAnswer, noAnswer } from "../../platform/cloud/refusal";
import { CloudError } from "../../platform/cloud/request";
import { actorCall, mayBeDone, refusal } from "./calls";
import { createLiveWorker, type LiveWorkerEntry, type Sending } from "./hosts";
import { cloudSide } from "../backend/cloud";
import { dropWarmedInfo } from "../backend/warm-info";
import { dropLiveWorkersCache } from "./cache";
import { wholeCharacters } from "../../../../../packages/protocol/src/file-names";

/** The build the backend of `app`'s file `id` runs, as its host says; undefined when it doesn't. */
export async function runningBuild(app: BackendApp, id: string): Promise<{ version: string; build?: number } | undefined> {
  const res = await actorCall(app, id, "_info", "GET");
  if (!res.ok) return undefined;
  const { running } = (await res.json()) as { running?: { version?: unknown; build?: unknown } };
  return typeof running?.version === "string" ? { version: running.version, ...(typeof running.build === "number" && { build: running.build }) } : undefined;
}

/**
 * A file's name as the file itself gives it: its LiveWorker's title() method, through the host's RPC route.
 * Undefined when the class has none, the host refuses, or it takes over 5 s. The shell
 * shows it and keeps no copy.
 */
export async function fileTitle(app: BackendApp, id: string): Promise<string | undefined> {
  try {
    const res = await actorCall(app, id, "_rpc", "POST", { method: "title", args: [] }, AbortSignal.timeout(5000));
    if (!res.ok) return undefined;
    const out = (await res.json().catch(() => null)) as { result?: unknown } | null;
    const title = typeof out?.result === "string" ? wholeCharacters(out.result.replace(/\s+/g, " ").trim().slice(0, 120)).trim() : "";
    return title || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The person's conversations in Chat by name, as their file `id` lists them, the last added to first: its LiveWorker's
 * titles(). None when the build it runs has no such method, or no answer comes in 5 s: the rest of what can be linked to
 * doesn't wait on Chat.
 */
export async function chatNames(app: BackendApp, id: string): Promise<{ id: string; title: string }[]> {
  try {
    const res = await actorCall(app, id, "_rpc", "POST", { method: "titles", args: [] }, AbortSignal.timeout(5000));
    const { result } = (res.ok ? await res.json() : {}) as { result?: { id: string; title: string }[] };
    return result ?? [];
  } catch {
    return [];
  }
}

/** How long New waits to hear whether a draft is still blank before it makes another. */
const BLANK_MS = 2_500;

/** Whether the cloud is sure nobody ever changed draft `id`, and that only this browser opened it (#blank); undefined when it didn't say. */
export async function isBlank(app: BackendApp, id: string): Promise<boolean | undefined> {
  try {
    const res = await actorCall(app, id, "_blank", "GET", undefined, AbortSignal.timeout(BLANK_MS));
    const body = (await res.json()) as { blank?: unknown; error?: unknown };
    // Gone, or in Trash: nothing to hand out, and the next draft is asked about.
    return res.ok ? body.blank === true : res.status === 404 && body.error === "no-actor" ? false : undefined;
  } catch {
    return undefined;
  }
}

/** What a change that failed with `e` throws. Its answer lost, it may be done all the same, unless this device was offline before (`online`). */
function changeFailed(id: string, e: unknown, online: boolean): unknown {
  if (!lostAnswer(e)) return e;
  const answered = e instanceof CloudError && e.code !== "cloud-unavailable";
  return online || answered ? mayBeDone(id) : new CloudError("unreachable", noAnswer());
}

/** A shell call on one LiveWorker, on the host its id names. Limited, and throws the host's refusal, as a CloudError. */
export async function liveWorkerCall(app: FileApp, id: string, call: "_delete" | "_restore", body?: unknown): Promise<{ title?: string } | null> {
  dropWarmedInfo(id);
  const online = navigator.onLine;
  // Its answer counts for the lists however late it comes.
  return limited("change", () => mayBeDone(id), async () => {
    const res = await actorCall(app, id, call, "POST", body ?? {});
    const said = await res.json().catch(() => null);
    if (!res.ok) throw refusal(res, said, true);
    dropLiveWorkersCache(app.did);
    // Put back, but the name it has by now was lost on the way.
    if (!said && call === "_restore") throw mayBeDone(id);
    return said;
  }).catch((e: unknown) => {
    dropLiveWorkersCache(app.did);
    throw changeFailed(id, e, online);
  });
}

/** What the shell puts in a file it made for the person: a call of its LiveWorker's as JSON, or bytes. Its answer's JSON, if any. Throws its refusal. */
export async function liveWorkerRequest(app: BackendApp, id: string, path: string, body: { json: unknown } | { bytes: ArrayBuffer }, signal?: AbortSignal): Promise<unknown> {
  const res = await ("bytes" in body ? actorCall(app, id, path, "PUT", body.bytes, signal) : actorCall(app, id, path, "POST", body.json, signal));
  const out = await res.json().catch(() => null);
  if (res.ok) return out;
  throw refusal(res, out, true);
}

/**
 * One step of forking a file (POST /actor/<id>/_fork): the shell's own call, made once the
 * file's owner said yes. `more`: the copy isn't whole yet, and the next step goes on with it.
 */
export async function forkStep(app: FileApp, id: string, body: { app?: string; hash?: string; fork?: string }): Promise<{ more: string } | { id: string; title: string }> {
  const online = navigator.onLine;
  const changed = () => [app.did, ...(body.app ? [body.app] : [])].forEach(dropLiveWorkersCache);
  try {
    const res = await actorCall(app, id, "_fork", "POST", body);
    const out = (await res.json().catch(() => null)) as { fork?: string; id?: string; title?: string; error?: string; message?: string } | null;
    if (!res.ok) throw refusal(res, out, true);
    if (res.status === 202 && out?.fork) return { more: out.fork };
    // Made, but which file it is was lost on the way.
    if (!out?.id) throw mayBeDone(id);
    changed();
    return { id: out.id, title: out.title ?? "" };
  } catch (e) {
    changed();
    throw changeFailed(id, e, online);
  }
}

/** A new LiveWorker of this app on the default host, made by the shell (`home`: its home file there; `draft`: unsaved draft; `once`: createLiveWorker; `sending`: Sending). Throws the host's refusal. */
export async function newLiveWorker(
  app: BackendApp,
  name: string,
  { home = false, host, title, appTitle, folder, draft = false, exact = false, named = false, once, sending }: { home?: boolean | "if-free"; host?: string; title?: string; appTitle?: string; folder?: string; draft?: boolean; exact?: boolean; named?: boolean; once?: string; sending?: Sending } = {},
): Promise<LiveWorkerEntry & { host: string }> {
  const res = await createLiveWorker(app, name, cloudSide(app), { home, host, title, appTitle, folder, draft, exact, named, once, sending });
  const body = (await res.json().catch(() => null)) as (LiveWorkerEntry & { host: string; error?: string; message?: string }) | null;
  if (!res.ok || !body) throw refusal(res, body, true);
  dropLiveWorkersCache(app.did);
  return body;
}
