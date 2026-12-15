// Erasing an origin whole: an app's (boot.ts) or its companion's (companion.ts). What the app stored and what the
// sandbox kept go alike, so nothing the app wrote outlives it. A page sweeps what it can reach, then the sandbox's
// server answers CLEAR_PATH with Clear-Site-Data, which also takes what a page can't: a database another page holds
// open, the service worker, the HTTP cache. Whatever is still there after both is an error the person sees.
import { CLEAR_PATH } from "./config";

/** How long a database another page holds open may take to go. */
const DELETE_WAIT_MS = 5000;

/** How long unregistering the service worker, or the Clear-Site-Data request, may take. */
const STEP_MS = 5000;

/** `p`, or nothing once `ms` have passed. */
function within(p: Promise<unknown>, ms: number): Promise<unknown> {
  return Promise.race([p, new Promise((resolve) => setTimeout(resolve, ms))]);
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, DELETE_WAIT_MS);
    const del = indexedDB.deleteDatabase(name);
    // A blocked delete goes once the pages holding it close it, or Clear-Site-Data closes them.
    del.onsuccess = del.onerror = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

export async function eraseOrigin(): Promise<void> {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage blocked: nothing kept there.
  }
  // Neither step may hold the erase up: Clear-Site-Data below takes the service worker too, and the check at the end
  // says what is left.
  const registrations = (await navigator.serviceWorker?.getRegistrations().catch(() => [])) ?? [];
  await within(Promise.all(registrations.map((r) => r.unregister().catch(() => false))), STEP_MS);
  const deleting = ((await indexedDB.databases?.()) ?? []).flatMap((db) => (db.name ? [deleteDatabase(db.name)] : []));
  for (const name of await caches.keys()) await caches.delete(name);
  try {
    const root = await navigator.storage.getDirectory();
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true });
  } catch {
    // No OPFS.
  }
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
  // Offline, or a browser without Clear-Site-Data: the sweep above is all, and the check below says what it missed.
  await fetch(CLEAR_PATH, { method: "POST", cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(STEP_MS) }).catch(() => undefined);
  await Promise.all(deleting);
  const left = [
    ...((await indexedDB.databases?.()) ?? []).map((db) => db.name ?? "a database"),
    ...(await caches.keys()),
    ...(storageLength() ? ["local storage"] : []),
  ];
  if (left.length) {
    console.warn("Not erased:", left.join(", "));
    throw new Error("Some of the app's data couldn't be erased. Close the app wherever it's open, then try again.");
  }
}

function storageLength(): number {
  try {
    return localStorage.length;
  } catch {
    return 0;
  }
}
