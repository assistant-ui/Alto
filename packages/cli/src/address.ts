// A copy of assistant-ui/board packages/cli/src/address.ts at 97f774fcbfadc363c1ca5bfca78eac7608db4103: change it there, then pnpm -C packages/cli sync:board.
/**
 * A board by its file's address (AUI-432). Alto gives every file one: its owner's handle, its folders and its name on
 * the host's origin, `https://appos.assistant-ui.workers.dev/simon/Work/Team.board` (the extension is optional; Alto
 * docs/backend.md, "File paths"). The CLI talks to a board at its CLI URL (`<origin>/api/cloud/cli/app/<DID>/actor/<id>`),
 * so `board attach` resolves an address to that first: `GET <origin>/api/cloud/cli/path?p=<path>` with the device
 * login's access token answers `{ app, id, role }` to the file's owner and members, and 404 to anyone else.
 *
 * The CLI URL is the board's permalink (AUI-453): it names the board by its id, which a rename, a move or a new handle
 * never changes, while the address then names nothing (Alto has no redirects). So boards.json keeps the CLI URL, never
 * the address, and the CLI prints a board by its prefix and name.
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";
import { BOARD_APP, SignedOut, deviceHeaders } from "./auth.ts";
import { boards, saveBoards } from "./config.ts";

// An address must name one of the Board's files.
export { BOARD_APP };

export const NO_BOARD_THERE = "No board at that address you can open.";

/**
 * The address in a board URL: a path of a handle and a name at least, outside the host's /api/ (a CLI URL is under it,
 * or under a base path: `/base/api/cloud/cli/…`) and the page's own /a/ (pageCliUrl; "a" is never a handle, which has
 * 2 to 32 characters). A folder named api further in is the file's own: `/simon/Work/api/Plan`.
 */
export function addressOf(url: URL): string | undefined {
  if (url.pathname.startsWith("/api/") || /\/api\/(cloud\/cli|board)(\/|$)/.test(url.pathname) || pageOf(url)) return undefined;
  return url.pathname.split("/").filter(Boolean).length >= 2 ? url.pathname : undefined;
}

/** The app's DID and the LiveWorker's id in the address bar of a file Alto opened: `/a/<DID>/<id>`. */
const pageOf = (url: URL) => /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);

/**
 * The board's CLI URL from its page's URL (AUI-459): Alto opens a file at `<origin>/a/<DID>/<id>` (an invite
 * link adds `?h=…#k=…`), which is `<origin>/api/cloud/cli/app/<DID>/actor/<id>` for the CLI, with no lookup. Not that
 * form: undefined. That form of anything but a board (the person's workspace, another app's file): NO_BOARD_THERE.
 */
export function pageCliUrl(url: URL): string | undefined {
  const page = pageOf(url);
  if (!page) return undefined;
  let did: string;
  let id: string;
  try {
    did = decodeURIComponent(page[1]!);
    id = decodeURIComponent(page[2]!);
  } catch {
    throw new Usage(NO_BOARD_THERE);
  }
  if (!did.startsWith("did:") || !/^[A-Za-z0-9._:-]+$/.test(id) || !/(^|-)Board-./.test(id)) throw new Usage(NO_BOARD_THERE);
  return `${url.origin}/api/cloud/cli/app/${encodeURIComponent(did)}/actor/${id}`;
}

/**
 * The board's CLI URL from its address. Not a board, or not one shared with the person: NO_BOARD_THERE, as Alto
 * answers the same for a path that names nothing. A host that refuses the sign-in: SignedOut, which signs in again.
 */
export async function resolveAddress(url: URL): Promise<string> {
  const path = addressOf(url);
  if (!path) throw new Usage(NO_BOARD_THERE);
  const host = url.origin;
  // The sign-in's headers for this one request: a DPoP proof with them where the login is bound to a key.
  const to = `${host}/api/cloud/cli/path?p=${encodeURIComponent(path)}`;
  const response = await fetch(to, {
    headers: { ...(await deviceHeaders(host, "GET", to)), accept: "application/json" },
  });
  if (response.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: ${cmd(`login ${host}`)}`);
  if (response.status === 404) throw new Usage(NO_BOARD_THERE);
  if (!response.ok) throw new Error(`${host} didn't look the address up (${response.status}).`);
  const file = (await response.json().catch(() => null)) as { app?: unknown; id?: unknown } | null;
  // A board is a LiveWorker of the Board's class Board ("cloud-Board-…"); its workspace is the same app's Workspace.
  const id = file?.id;
  if (file?.app !== BOARD_APP || typeof id !== "string" || !/^[A-Za-z0-9._:-]+$/.test(id) || !/(^|-)Board-./.test(id)) throw new Usage(NO_BOARD_THERE);
  return `${host}/api/cloud/cli/app/${encodeURIComponent(BOARD_APP)}/actor/${id}`;
}

const keptByAddress = (url: string) => {
  try {
    return addressOf(new URL(url)) !== undefined;
  } catch {
    return false;
  }
};

/**
 * A board kept here by its address (a boards.json written by hand; `board attach` keeps the CLI URL) is kept by its CLI
 * URL from the next command on, once, saying nothing. One the host can't look up now (signed out, offline, no such
 * board) stays as it is, for a later command to try again; it never asks for a sign-in.
 */
export async function keepByCliUrl(): Promise<void> {
  const stale = Object.entries(boards()).filter(([, entry]) => entry.dev === undefined && keptByAddress(entry.url));
  if (!stale.length) return;
  const found = await Promise.all(stale.map(async ([prefix, entry]) => ({ prefix, was: entry.url, url: await resolveAddress(new URL(entry.url)).catch(() => undefined) })));
  const all = boards();
  let changed = false;
  for (const { prefix, was, url } of found) {
    // Detached or attached again meanwhile: left as it is now.
    const entry = all[prefix];
    if (!url || entry?.url !== was) continue;
    all[prefix] = { ...entry, url };
    changed = true;
  }
  if (changed) saveBoards(all);
}
// throwaway break
