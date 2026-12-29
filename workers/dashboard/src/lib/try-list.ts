// The temporary cloud files this browser made to try apps on (try-files.ts), until each is deleted. No list here shows
// one while it is a draft. Kept on this device alone: anywhere else it is a draft like any other, so one that is never
// cleaned up here is still there to see and delete.

export interface TryFile {
  /** Its LiveWorker. */
  id: string;
  /** Its app's DID. */
  did: string;
  /** Whose it is: only their sign-in deletes it. */
  user: string;
  /** When it was made (ms). */
  at: number;
}

const KEPT = "alto:try-files";
/** The list while the browser keeps nothing: for this page only. */
let unkept: TryFile[] = [];

/** Read afresh each time: every window of Alto writes it. */
export function tryFiles(): TryFile[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((f): f is TryFile => !!f && typeof f.id === "string" && typeof f.did === "string" && typeof f.user === "string" && typeof f.at === "number") : [];
  } catch {
    return unkept;
  }
}

function keep(files: TryFile[]): void {
  unkept = files;
  try {
    localStorage.setItem(KEPT, JSON.stringify(files));
  } catch {
    // For this page only.
  }
}

export const noteTryFile = (file: TryFile): void => keep([...tryFiles().filter((f) => f.id !== file.id), file]);
export const dropTryFile = (id: string): void => keep(tryFiles().filter((f) => f.id !== id));
export const isTryFile = (id: string): boolean => tryFiles().some((f) => f.id === id);

/** A list of files without the ones made to try an app on. */
export function withoutTryFiles<T extends { id: string }>(files: T[]): T[] {
  const ids = new Set(tryFiles().map((f) => f.id));
  return ids.size ? files.filter((f) => !ids.has(f.id)) : files;
}
