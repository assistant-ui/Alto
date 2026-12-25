// A file's address: its owner's handle, then its folders and its name, on its
// host's origin. Pure; the cloud (workers/cloud/worker.ts) and the dashboard worker (git at an address) share it.
import { cleanHandle } from "./handles";

/** The most folders deep an address goes, plus the name. */
const MAX_SEGMENTS = 65;

/** /<handle>/<folders>/<name>, each part percent-encoded. */
export function addressPath(handle: string, segments: readonly string[]): string {
  return `/${[handle, ...segments].map(encodeURIComponent).join("/")}`;
}

/**
 * The parts of a file's address as somebody gives it: its URL, its path as the address bar has it, or its names as they
 * read, where #, ? and % are part of a name ("/ada/Issue #4", "/ada/50% off"). Undefined for a URL that isn't one.
 */
export function typedSegments(address: string): string[] | undefined {
  let path = address;
  if (/^https?:\/\//i.test(address)) {
    try {
      path = new URL(address).pathname;
    } catch {
      return undefined;
    }
  }
  // Escape by escape: beside a bare % new URL() still encodes the rest ("50% off" is "50%%20off" in a URL).
  return path
    .split("/")
    .filter(Boolean)
    .map((s) =>
      s.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
        try {
          return decodeURIComponent(escapes);
        } catch {
          return escapes;
        }
      }),
    );
}

/** Git's smart HTTP routes, as git asks for them under a repository's URL. */
const GIT_ROUTES = ["/info/refs", "/git-upload-pack", "/git-receive-pack"] as const;
type GitRoute = (typeof GIT_ROUTES)[number];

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
