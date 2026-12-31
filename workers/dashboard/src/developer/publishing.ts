import type { PublishedApp, Publishing } from "../../../cloud/apps/publishing/mint";
import type { InstalledApp } from "../apps/records/model";
import { accountNow } from "../account/session";
import { cloudJson, readSoon } from "../platform/cloud/request";
import { dropCloudTreeCache } from "../files/listing/cloud-cache";

/** What the person published on alto.town, and under which name (workers/cloud/apps/publishing/mint.ts). */
export const publishing = (): Promise<Publishing> => cloudJson("/publish");

/** Which of an account's published apps is this one here: by its DID, or by the number of its first publish, where that went out from another browser (release-key.ts). */
export const publishedHere = (apps: readonly PublishedApp[], { publishedAs, publishing }: Pick<InstalledApp, "publishedAs" | "publishing">): PublishedApp | undefined =>
  apps.find((a) => [publishedAs ?? []].flat().includes(a.did)) ?? apps.find((a) => !!a.once && a.once === publishing);

/**
 * Which of `apps` have a public page of the signed-in person's now (`up`), and which were published from here but can't be
 * asked about (`unsure`): signed out, or the cloud doesn't say soon. Not having a page is neither.
 */
export async function pagesUp<T extends Pick<InstalledApp, "publishedAs" | "publishing">>(apps: T[]): Promise<{ up: T[]; unsure: T[] }> {
  const published = apps.filter((a) => a.publishedAs?.length || a.publishing);
  if (!published.length) return { up: [], unsure: [] };
  const now = accountNow().status === "signed-in" ? await Promise.race([publishing().catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, 3_000))]) : undefined;
  return now ? { up: published.filter((a) => publishedHere(now.apps, a)?.page), unsure: [] } : { up: [], unsure: published };
}

/** Publishes for `as` (Publishing `user`) `bytes` (a .wbn) as the next build of `app` (the name in its address), or as a new app, `once` a random number that stays the same when it is sent again: `published` is its DID. `name`: the public name, the first time. */
export async function publishApp(as: string, bytes: Uint8Array, app: { app: string } | { once: string }, name?: string): Promise<Publishing & { published: string }> {
  const q = new URLSearchParams({ as, ...app, ...(name !== undefined ? { name } : {}) });
  const now = await cloudJson<Publishing & { published: string }>(`/publish?${q}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes as BodyInit });
  // A new name is a new handle, which files' addresses start with.
  if (name !== undefined) dropCloudTreeCache();
  return now;
}

/** Takes the published app `slug` down. An error after which it has no page is one that only lost the answer: it is down. */
export const unpublishApp = (as: string, slug: string): Promise<Publishing> =>
  cloudJson<Publishing>(`/publish?${new URLSearchParams({ as, app: slug })}`, { method: "DELETE" }).catch(async (e: unknown) => {
    const now = await readSoon<Publishing>("/publish").catch(() => undefined);
    if (now?.user !== as || now.apps.some((a) => a.slug === slug && a.page)) throw e;
    return now;
  });
