// Which addresses of the shell name something, for the shell (src/pages/path-open.tsx) and the worker that answers the
// others with a 404 (worker.ts shellFile). Pure.
import { cleanHandle } from "../lib/handles.ts";
import { miniAt } from "../mini/apps.ts";

/** The first segments of the shell's own pages: every route of src/main.tsx's, in lower case. */
export const SHELL_PAGES = ["a", "f", "apps", "agents", "library", "trash", "explore", "privacy", "terms", "docs", "mac", "whats-new", "chat", "dev", "settings", "accounts", "oauth", "dbcr", "admin"];

/** Those of them that show someone signed out what is on the device: its boards (apps), the assistant, Settings and the lists. */
const GUEST_PAGES = ["apps", "agents", "library", "trash", "docs", "whats-new", "chat", "dev", "settings", "accounts"];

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

/** The handle a path is alone, which is its person's page (src/pages/person.tsx); undefined for any other path. */
export function handleAt(pathname: string): string | undefined {
  const [handle, ...rest] = pathname.split("/").filter(Boolean);
  if (rest.length) return undefined;
  try {
    return cleanHandle(handle);
  } catch {
    return undefined;
  }
}

/**
 * The shell's pages that a link anyone wrote may open. The iPhone apps' rule is made of this list and
 * the handles nobody can have (scripts/link-rule.mjs), and Alto for Mac's of a copy of what that prints:
 * never one that does something by its address alone (Settings, accounts, consent, a sign-in's way back, a dev build).
 */
export const LINKED = ["a", "f", "apps", "agents", "library", "trash", "explore", "privacy", "terms", "docs", "mac", "whats-new", "chat"];

/** `value`, when it is a page of this shell's that a link may open: Home, one of LINKED, a person's page, or a file's address. */
export function linkedPage(value: unknown): string | undefined {
  const url = typeof value === "string" && value.length <= 8192 ? URL.parse(value) : null;
  if (!url || url.origin !== location.origin || url.username || url.password) return undefined;
  const first = url.pathname.split("/").find(Boolean)?.toLowerCase();
  // An encoded dot or backslash is no link's.
  if (/%(2e|5c)/i.test(url.pathname)) return undefined;
  const may = first === undefined || (SHELL_PAGES.includes(first) ? LINKED.includes(first) : isAddress(url.pathname) || handleAt(url.pathname) !== undefined);
  return may ? url.href : undefined;
}

/** Whether nothing can be at a path: none of the shell's pages (which the router finds in any case), no person's, and no file's address. */
export function isNowhere(pathname: string): boolean {
  const first = pathname.split("/").find(Boolean);
  // An app by itself has a page of its own there (mini/main.tsx), not the shell's.
  if (miniAt(pathname)) return false;
  return first !== undefined && !SHELL_PAGES.includes(first.toLowerCase()) && !isAddress(pathname) && handleAt(pathname) === undefined;
}
