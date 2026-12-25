// Which addresses of the shell name something, for the shell (src/pages/PathOpen.tsx) and the worker that answers the
// others with a 404 (worker.ts shellFile). Pure.
import { cleanHandle } from "./handles";

/** The first segments of the shell's own pages: every route of src/main.tsx's, in lower case. */
export const SHELL_PAGES = ["a", "f", "apps", "agents", "library", "trash", "explore", "privacy", "terms", "docs", "mac", "chat", "dev", "settings", "accounts", "oauth", "dbcr"];

/** Those of them that show someone signed out what is on the device: its boards (apps), the assistant, Settings and the lists. */
const GUEST_PAGES = ["apps", "agents", "library", "trash", "docs", "chat", "dev", "settings", "accounts"];

/** Whether a path is one of GUEST_PAGES, or under it. */
export const isGuestPage = (pathname: string): boolean => GUEST_PAGES.includes(pathname.split("/").find(Boolean)?.toLowerCase() ?? "");

/** Whether a path can be a file's address: a handle, then at least a name. */
export function isAddress(pathname: string): boolean {
  const [handle, ...rest] = pathname.split("/").filter(Boolean);
  if (!rest.length) return false;
  try {
    cleanHandle(handle);
    return true;
  } catch {
    return false;
  }
}

/** Whether nothing can be at a path: none of the shell's pages (which the router finds in any case), and no file's address. */
export function isNowhere(pathname: string): boolean {
  const first = pathname.split("/").find(Boolean);
  return first !== undefined && !SHELL_PAGES.includes(first.toLowerCase()) && !isAddress(pathname);
}
