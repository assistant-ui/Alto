import { META, REMOVED_PREFIX, committed, req, store } from "../../lib/db";

/** At most this many removed files wait for an app (the oldest go first): a launch hands them all over. */
const REMOVED_MAX = 5000;

export async function noteRemoved(appId: string, liveFileId: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  await committed(s.put([...new Set([...list, liveFileId])].slice(-REMOVED_MAX), REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran, without clearing them (used by `<head>` `alto:hello` preflight). */
export async function peekRemoved(appId: string): Promise<string[]> {
  const s = await store("readonly", META);
  return ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
}

/** Forgets removed files the app says it deleted the data of (alto:removed-done, from an SDK that says so). */
export async function ackRemoved(appId: string, ids: readonly string[]): Promise<void> {
  const done = new Set(ids);
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  const left = list.filter((id) => !done.has(id));
  if (left.length === list.length) return;
  if (left.length) await committed(s.put(left, REMOVED_PREFIX + appId));
  else await committed(s.delete(REMOVED_PREFIX + appId));
}

/** Live files of this app deleted since it last ran; cleared once the app has them (an older SDK, which says nothing back). */
export async function takeRemoved(appId: string): Promise<string[]> {
  if (!(await peekRemoved(appId)).length) return [];
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  if (list.length) await committed(s.delete(REMOVED_PREFIX + appId));
  return list;
}
