import { CloudError } from "../../platform/cloud/request";
import { brokeOff, noAnswer, readRefusal } from "../../platform/cloud/refusal";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { liveWorkerHost, routeLiveWorker } from "./hosts";
import { limited, maybeStill } from "../../platform/cloud/answer-limit";
import { SHELL_CALL_HEADER } from "../../../../../packages/protocol/src/cloud-headers";
import type { FileApp } from "../backend/app";
import { cloudSide, sendByDid } from "../backend/cloud";
import { dropWarmedInfo } from "../backend/warm-info";
import { dropLiveWorkersCache } from "./cache";

/**
 * A JSON call the shell makes to one LiveWorker (`/actor/<id>/<call>`), on the host its id names. `accept`: what the
 * answer may be, for a call whose answer isn't plain JSON (a file's MCP server's).
 */
export async function actorCall(app: FileApp, id: string, call: string, method: string, body?: unknown, signal?: AbortSignal, accept?: string, more?: Record<string, string>): Promise<Response> {
  const path = `/actor/${id}/${call}`;
  const req = {
    method,
    path,
    headers: new Headers({ [SHELL_CALL_HEADER]: "1", ...(body === undefined ? {} : { "content-type": body instanceof ArrayBuffer ? "application/octet-stream" : "application/json" }), ...(accept && { accept }), ...more }),
    ...(body === undefined ? {} : { body: body instanceof ArrayBuffer ? body : (new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer) }),
    ...(signal && { signal }),
  };
  if (!app.bundle) {
    const ref = parseLiveWorkerId(id);
    const other = ref && liveWorkerHost(ref.host);
    return other ? other.fetch(app, ref, { ...req, path: `/${call}` }) : sendByDid(app.did, id, call, method, body, signal);
  }
  const side = cloudSide(app);
  return (await routeLiveWorker(app, req, side)) ?? (await side.fetch(path, req));
}

/**
 * A host's refusal, as a CloudError: its JSON error, else its status, which is in its details either way. `unsent` there:
 * it was said here before the call went out (sendToCloud), so nothing was done. "cloud-unavailable" without it:
 * sendToCloud can't say whether the call got there. `changes`: whether the call changes anything (cloudAnswer).
 */
export function refusal(res: Response, out: { error?: string; message?: string; unsent?: boolean } | null, changes: boolean): CloudError {
  const lost = changes && !out?.unsent && (out?.error === "cloud-unavailable" || brokeOff(res.status, out));
  return new CloudError(out?.error ?? "error", out?.message ?? `Something went wrong (${res.status}). Try again.`, { status: res.status, ...(out?.unsent === true && { unsent: true }) }, readRefusal(res.status, out).answered, lost);
}

/**
 * The shell's call to a cloud file by its app's DID alone: Delete now on a file in Trash (_purge), closing a file to
 * the web (_openweb { open: false }), leaving someone else's (DELETE _members { user: the person }), what a share link
 * gives and joining by it (askLink, joinByLink), or a copy to download (fileCopy). None runs app
 * code (the cloud's runner answers them before it picks a build), so they need no build, no
 * bundle and no app on this device. Nor do sharing a file, copying it, and moving it to Trash and back, which take the
 * app as it is here, or its DID (FileApp). Limited, and throws, as shareCall does; the download alone has no limit.
 */
export async function callByDid(did: string, id: string, call: "_purge", body: { deleted: number }): Promise<void>;
export async function callByDid(did: string, id: string, call: "_openweb" | "_members", body: unknown, method?: "POST" | "DELETE", still?: string): Promise<void>;
export async function callByDid(did: string, id: string, call: "_purge" | "_openweb" | "_members", body: unknown, method: "POST" | "DELETE" = "POST", still?: string): Promise<void> {
  await limitedCall(did, id, "change", still, (signal) => sendByDid(did, id, call, method, body, signal));
}
/**
 * Deletes for good a cloud file Alto made and nobody has yet: half an upload, a file to try an app on. The cloud deletes
 * for good only what is in Trash, as of when it went there, so it goes there first. Stopped between the two, it is in
 * Trash, which empties itself.
 */
export async function discardByDid(did: string, id: string): Promise<void> {
  const { deleted } = await limitedCall<{ deleted: number }>(did, id, "change", undefined, (signal) => sendByDid(did, id, "_delete", "POST", {}, signal));
  await callByDid(did, id, "_purge", { deleted });
}

/** A copy of a file as a .zip, for its owner (GET /actor/<id>/_export), as it starts to come. */
export async function fileCopy(did: string, id: string, signal?: AbortSignal): Promise<Response> {
  const res = await sendByDid(did, id, "_export", "GET", undefined, signal);
  if (!res.ok) throw refusal(res, await res.json().catch(() => null), false);
  return res;
}

const inCloud = (id: string): boolean => (parseLiveWorkerId(id)?.host ?? CLOUD) === CLOUD;
const hostOf = (id: string): string => (inCloud(id) ? "The Alto cloud" : parseLiveWorkerId(id)!.host);
/** What is said when a file's host didn't answer in time. */
export const noWord = (id: string, kind: "read" | "change"): CloudError =>
  new CloudError("unreachable", `${hostOf(id)} didn't answer. ${kind === "read" ? "Try again." : "It may be done all the same: look before you try again."}`, {}, false, kind === "change");
/** A change whose answer was lost, in these words. "unsure": a code of its own, so an app that asked for it (Library, Files) hears them (`told`). */
const unsure = (words: string): CloudError => new CloudError("unsure", words, {}, false, true);
/** noWord for a Delete or a Put back. On another host it stays "unreachable": the words name the host, which an app isn't told (`told`). */
export const mayBeDone = (id: string): CloudError => {
  const said = noWord(id, "change");
  return inCloud(id) ? unsure(said.message) : said;
};

/**
 * The answer of one of the shell's own calls on a file, sent by `send`: limited in how long it is waited for, and the host's refusal
 * thrown. `kind`: whether it changes anything, which its method doesn't say (askLink posts a key). `still`: for a call
 * that takes something away, what may be so all the same when no answer says ("Ada may still have access"); without one
 * it isn't known, and that is what is thrown.
 */
export async function limitedCall<T>(did: string, id: string, kind: "read" | "change", still: string | undefined, send: (signal: AbortSignal) => Promise<Response>): Promise<T> {
  if (kind === "change") dropWarmedInfo(id);
  const from = hostOf(id);
  const asked = still ? "closing" : kind;
  const late = () => (still ? unsure(maybeStill(from, still)) : noWord(id, kind));
  const online = navigator.onLine;
  return limited(asked, late, async (signal, heard) => {
    const res = await send(signal).catch((e: unknown) => {
      // Out of reach: fetch's own words differ by browser. A change may be in all the same, unless this device was offline before.
      throw !(e instanceof TypeError) ? e : still ? late() : new CloudError("unreachable", noAnswer(), {}, false, online && kind === "change");
    });
    heard();
    // Closing to the web, members, links, room: the person's own change, so the file list is read again.
    if (res.ok && kind === "change") dropLiveWorkersCache(did);
    const out = (await res.json().catch(() => null)) as (T & { error?: string; message?: string; unsent?: boolean }) | null;
    if (res.ok && out) return out;
    // Taking away, a failure on the way is no answer either, unless it was never asked.
    if (still && !out?.unsent && out?.error !== "no-host" && (res.ok || (res.status >= 500 && !readRefusal(res.status, out).answered))) throw late();
    throw refusal(res, out, kind === "change");
  });
}
