import { FILE_KEY_HEADER } from "./protocol";
import { cloudJson } from "../../platform/cloud/request";

// --- Live files: /f/<id>#k=<key> (src/files/livefile/protocol.ts)
//
// Opening one takes no sign-in: the link is the capability. Making one does. The key stays on this device and
// in the link's #fragment; requests carry it in a header, never in a URL.

/** Makes an ownerless live file of app `did` holding `data`. */
export async function createLiveText(did: string, data: string, hash?: string): Promise<{ id: string; key: string }> {
  return cloudJson<{ id: string; key: string }>("/files", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app: did, data, ...(hash ? { hash } : {}) }),
  });
}

/** A live file's app and build hint (and its text), checked with its key. */
export async function liveFileInfo(id: string, key: string): Promise<{ app: string; hash: string | null; rev: number; data: string }> {
  return cloudJson(`/files/${id}`, { credentials: "omit", headers: { [FILE_KEY_HEADER]: key } });
}
