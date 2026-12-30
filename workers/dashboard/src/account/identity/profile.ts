import type { StorageUse } from "../../../../cloud/files/storage/person-storage";
import { cloudJson, readSoon } from "../../platform/cloud/request";
import { dropCloudTreeCache } from "../../files/listing/cloud-cache";
import { likeAnId } from "../../../../../packages/protocol/src/handles";

/** The person's handle, claimed the first time; null signed out. */
export async function myHandle(): Promise<string | null> {
  return (await cloudJson<{ handle?: string }>("/me")).handle ?? null;
}

export async function setMyHandle(handle: string): Promise<string> {
  const next = (await cloudJson<{ handle: string }>("/me/handle", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }) })).handle;
  dropCloudTreeCache();
  return next;
}

/** What to know before a handle in the form of an id is changed: nobody can take it again, its own person neither. Undefined for any other. */
export const noWayBack = (handle: string): string | undefined => (likeAnId(handle) ? "You can change your handle once in 30 days, but never back to this one: handles like it are no longer given out." : undefined);

/** What the person's files take in the Alto cloud, in bytes, and the most they may (null: no limit), and the same of the builds they uploaded (none from a cloud a version behind). */
export const myStorage = (): Promise<StorageUse & { builds?: StorageUse }> => cloudJson("/storage");

/** Who a handle names, to invite them: their id and what Alto shows of them. With its "@", if it was typed with one: a handle of 32 letters and digits is found only so. Throws CloudError "no-person". */
export function personByHandle(handle: string): Promise<{ id: string; handle: string; name?: string; image?: string }> {
  return readSoon(`/people/${encodeURIComponent(handle.trim())}`, "Try again.");
}

/** Whose page a handle is, as personByHandle has them. One they had before answers with the `handle` they have now, if they made it public or it is the asker's own. */
export const personAt = (handle: string): ReturnType<typeof personByHandle> => readSoon(`/people/${encodeURIComponent(handle)}?past`, "Try again.");
