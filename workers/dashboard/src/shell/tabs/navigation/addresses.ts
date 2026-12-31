// What the address bar shows for an open file's tab. A cloud file shows its own address, /<owner's handle>/<folders>/
// <name>[.<extension>] (the Files app's link), so a copied URL opens it on any device it is shared to (PathOpen); the
// app's page follows after "/-" (/simon/plans/q3.board/-/runs/3). Any other file shows /apps/<live file id>[/<page>],
// which only this device knows. A tab's address is learned once its frame opens; a URL of either kind names the tab.
// The cloud's addresses come percent-encoded already (addressPath), and go in the URL as they are:
// encoding them again made a name with a space or a "·" an address nothing is at once reloaded.

import { parseLiveWorkerId } from "../../../../../../packages/protocol/src/live-workers";

type Address = { path: string; shown: string };
const byId = new Map<string, Address>();
/** The addresses an open file had before it was renamed or moved: the page's URL and its history may still name them. A file that has one now goes first. */
const before = new Map<string, Set<string>>();
let byPath: Map<string, string> | undefined;

/** A path's segments decoded, to compare an address however a browser encoded it. */
const decoded = (p: string) => {
  try {
    return p.split("/").map(decodeURIComponent).join("/");
  } catch {
    return p;
  }
};

/** Live file `id` is the cloud file at `path`, shown as `shown` (with its app's extension), both percent-encoded as the cloud gives them; undefined: none. */
export function setFileAddress(id: string, address: Address | undefined): void {
  const was = byId.get(id);
  if (was?.path === address?.path && was?.shown === address?.shown) return;
  if (was && was.path !== address?.path) {
    const paths = before.get(id) ?? new Set<string>();
    paths.add(decoded(was.path)).add(decoded(was.shown));
    before.set(id, paths);
  }
  byPath = undefined;
  if (address) byId.set(id, address);
  else byId.delete(id);
}

function addressIndex(): Map<string, string> {
  const paths = new Map<string, string>();
  const add = (path: string, id: string) => {
    if (!paths.has(path)) paths.set(path, id);
  };
  for (const [id, a] of byId) {
    add(decoded(a.path), id);
    add(decoded(a.shown), id);
  }
  for (const [id, old] of before) for (const path of old) add(path, id);
  return paths;
}

/** The address live file `id`'s tab shows, percent-encoded, if it is a cloud file whose address is known. */
export function fileAddress(id: string): string | undefined {
  return byId.get(id)?.shown;
}

/** The cloud's address of a file as a URL has it: a folder or file named "-" as "%2D", which isn't the "/-" of splitAddress. */
export const addressInUrl = (path: string): string => path.replace(/\/-(?=\/|$)/g, "/%2D");

/** A pathname as a file's address (what the cloud resolves) and the app's page after "/-" ("/runs/3"; none at the root). */
export function splitAddress(pathname: string): { address: string; page?: string } {
  const cut = pathname.search(/\/-(\/|$)/);
  if (cut < 0) return { address: pathname };
  const page = pathname.slice(cut + 2);
  return { address: pathname.slice(0, cut), ...(page && page !== "/" ? { page } : {}) };
}

/**
 * The tab a pathname names and the app's page in it ("/runs/3"; undefined for the file's root): /apps/<id>[/<page>], or
 * an open cloud file's address [/-/<page>].
 */
export function tabAt(pathname: string): { id: string; page?: string } | undefined {
  const m = /^\/apps\/([^/]+)(\/.*)?$/.exec(pathname);
  // A LiveWorker id names a host's file, not a tab: the route opens it. Decoded as the route reads it: the address
  // bar has a host's port as "%3A".
  if (m) return parseLiveWorkerId(decoded(m[1])) ? undefined : { id: m[1], page: m[2] };
  const { address, page } = splitAddress(pathname);
  const id = (byPath ??= addressIndex()).get(decoded(address));
  return id === undefined ? undefined : { id, page };
}

/** The id of the app tab the route points at, if any: /apps/<id>, then the page its app is on. */
export function activeAppId(pathname: string): string | undefined {
  return tabAt(pathname)?.id;
}
