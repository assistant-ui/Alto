// A file's address (docs/backend.md, "File paths"): its owner's handle, then its folders and its name, on its
// host's origin. Pure; the cloud (cloud/worker.ts), the dashboard worker (git at an address) and the shell share it.
import { cleanHandle } from "./handles";

/** The most folders deep an address goes, plus the name. */
const MAX_SEGMENTS = 65;

/** /<handle>/<folders>/<name>, each part percent-encoded. */
export function addressPath(handle: string, segments: readonly string[]): string {
  return `/${[handle, ...segments].map(encodeURIComponent).join("/")}`;
}

/** Git's smart HTTP routes, as git asks for them under a repository's URL. */
export const GIT_ROUTES = ["/info/refs", "/git-upload-pack", "/git-receive-pack"] as const;
export type GitRoute = (typeof GIT_ROUTES)[number];

/**
 * Git at a file's address: /<handle>/<folders>/<name>.git/<git's route>, as git asks for a clone URL that is the
 * address plus ".git". Answers the handle, the folders' and file's names (decoded, ".git" off the last; the
 * resolver still drops a display extension, so <name>.<ext>.git names the same file), and the route; undefined
 * for any other path, so the dashboard serves it as before.
 */
export function parseGitAddress(pathname: string): { handle: string; segments: string[]; route: GitRoute } | undefined {
  const route = GIT_ROUTES.find((r) => pathname.endsWith(`.git${r}`));
  if (!route) return undefined;
  const parts = pathname.slice(0, -(route.length + 4)).split("/");
  if (parts[0] !== "" || parts.length < 3 || parts.length > MAX_SEGMENTS + 2) return undefined;
  let decoded: string[];
  try {
    decoded = parts.slice(1).map((p) => decodeURIComponent(p));
  } catch {
    return undefined;
  }
  if (decoded.some((p) => p === "")) return undefined;
  let handle: string;
  try {
    handle = cleanHandle(decoded[0]);
  } catch {
    return undefined;
  }
  return { handle, segments: decoded.slice(1), route };
}
