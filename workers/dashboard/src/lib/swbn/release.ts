// Versions and builds, as on iOS and Android.
//
//   "version": "2.3.1"          what people see in App info; free-form
//   "appos": { "build": 42 }    a positive integer that goes up with every
//                               published build
//
// Ordering (anti-rollback, "is this an update?", the cloud's upgrade
// rules) compares builds, never display versions. A bundle or record from
// before builds reads as build 0, below every build; publishing stamps one.
//
// No DOM, no network: the dashboard, the sandbox and the cloud share this
// file.

/** A bundle's place in its app's history. */
export interface Release {
  /** The manifest's "version": display only. */
  version?: string;
  /** appos.build. */
  build?: number;
}

/** Largest build number accepted (fits every store and header). */
export const MAX_BUILD = 2 ** 31 - 1;
/** Longest display version accepted. */
const MAX_VERSION_LENGTH = 64;

/** appos.build: a positive integer, or undefined. */
export function parseBuild(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_BUILD ? v : undefined;
}

/** A display version: 1–64 characters, no control characters. */
export function isDisplayVersion(v: unknown): v is string {
  // eslint-disable-next-line no-control-regex
  return typeof v === "string" && v.length >= 1 && v.length <= MAX_VERSION_LENGTH && !/[\u0000-\u001f\u007f]/.test(v);
}

/**
 * Why a bundle's release is not acceptable, or undefined. Its version is display text. A bundle without appos.build
 * (signed before builds) still opens and orders as build 0; publishing stamps one (appos publish, Mint, the Store).
 */
export function releaseError(r: Release): string | undefined {
  if (r.build !== undefined && parseBuild(r.build) === undefined) return `appos.build must be a whole number from 1 to ${MAX_BUILD}.`;
  if (r.version !== undefined && !isDisplayVersion(r.version)) {
    return `The manifest version must be 1 to ${MAX_VERSION_LENGTH} characters.`;
  }
  return undefined;
}

/** A stored release, as far as it is one (anything else reads as none: build 0). */
export function asRelease(r: unknown): Release {
  if (!r || typeof r !== "object") return {};
  const { version, build } = r as Release;
  return { ...(typeof version === "string" ? { version } : {}), ...(parseBuild(build) !== undefined ? { build } : {}) };
}

/** -1, 0 or 1, by build; none counts as 0. */
export function compareReleases(a: Release, b: Release): number {
  return Math.sign((parseBuild(a.build) ?? 0) - (parseBuild(b.build) ?? 0));
}

export const releaseLess = (a: Release, b: Release) => compareReleases(a, b) < 0;

/** The same build. */
export const sameRelease = (a: Release, b: Release): boolean => a.build === b.build;

/** "2.3.1 (42)", or "build 42" with no version. */
export function releaseLabel(r: Release): string {
  if (r.build === undefined) return r.version ?? "no build";
  return r.version ? `${r.version} (${r.build})` : `build ${r.build}`;
}

/** The higher of two releases (ties keep `a`). */
export function maxRelease(a: Release, b: Release): Release {
  return compareReleases(b, a) > 0 ? b : a;
}

// --- appos.minimumBuild, and the builds a copy ran
//
//   "appos": { "build": 50, "minimumBuild": 45 }
//
// A copy that has run build 50 may be replaced by any build from 45 up:
// the publisher's way to roll a bad build back. Without it the floor is
// the build itself. It is signed with the rest of the manifest. Only
// builds have it: a bundle without appos.build may not carry one.

/** Why a manifest's appos.minimumBuild is refused, or undefined: a whole number from 1 up to its own appos.build. */
export function minimumBuildError(minimumBuild: unknown, build: number | undefined): string | undefined {
  if (minimumBuild === undefined) return undefined;
  if (build === undefined) return "appos.minimumBuild needs appos.build: only builds have a floor.";
  if (parseBuild(minimumBuild) === undefined || (minimumBuild as number) > build) {
    return `appos.minimumBuild must be a whole number from 1 up to the bundle's own appos.build (${build}).`;
  }
  return undefined;
}

/**
 * What a copy's origin keeps of the builds that ran there (workers/sandbox/src/store.ts, boot.ts), which only goes up:
 * `floor`, the lowest build it may run now (the highest of each stored build's appos.minimumBuild, or its build), and
 * `top`, the highest build that ran; `hashes`, the hash of the .wbn of every build at or above `floor` that ran, so that
 * a build number names one bundle, below `top` too (after a rollback). Entries below `floor` go as it rises.
 */
export interface RanBuilds {
  floor?: number;
  top?: { build: number; hash: string };
  hashes?: Record<string, string>;
}

/** A RanBuilds as stored, or undefined for anything else (an older record's shape among them). */
export function asRanBuilds(raw: unknown): RanBuilds | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  type Pin = { build?: unknown; hash?: unknown } | null | undefined;
  const r = raw as { floor?: unknown; top?: Pin; last?: Pin; hashes?: unknown };
  const pin = (p: Pin) => (p && parseBuild(p.build) !== undefined && typeof p.hash === "string" ? { build: p.build as number, hash: p.hash } : undefined);
  const floor = parseBuild(r.floor);
  const top = pin(r.top);
  // A record from before `hashes` kept the build stored last as `last`.
  const kept: Record<string, string> = {};
  if (r.hashes && typeof r.hashes === "object") {
    for (const [b, h] of Object.entries(r.hashes as Record<string, unknown>)) {
      if (parseBuild(Number(b)) !== undefined && String(Number(b)) === b && typeof h === "string") kept[b] = h;
    }
  }
  for (const p of [pin(r.last), top]) if (p && !(String(p.build) in kept)) kept[String(p.build)] = p.hash;
  const hashes = Object.keys(kept).length ? kept : undefined;
  if (floor === undefined && !top) return undefined;
  return { ...(floor !== undefined ? { floor } : {}), ...(top ? { top } : {}), ...(hashes ? { hashes } : {}) };
}

/** Why a copy that ran `ran` refuses `release` (its .wbn's SHA-512, hex, `hash`), with the code; undefined if it may run it. */
export function ranRefuses(ran: RanBuilds | undefined, release: Release, hash: string): { message: string; code: "rollback" | "same-build" } | undefined {
  if (!ran) return undefined;
  const build = parseBuild(release.build);
  if (build === undefined) {
    if (ran.floor === undefined && !ran.top) return undefined;
    return { message: `This is ${releaseLabel(release)}, which has no build: this copy has run builds, and goes back to none of those.`, code: "rollback" };
  }
  if (ran.floor !== undefined && build < ran.floor) {
    return { message: `This is ${releaseLabel(release)}: this copy runs no build below ${ran.floor} now. Downgrades are refused.`, code: "rollback" };
  }
  const ranAs = Object.hasOwn(ran.hashes ?? {}, String(build)) ? ran.hashes![String(build)] : ran.top?.build === build ? ran.top.hash : undefined;
  if (ranAs !== undefined && ranAs !== hash) {
    return { message: `Build ${build} already ran here as another bundle: a build number names one bundle.`, code: "same-build" };
  }
  return undefined;
}

/** What the copy keeps once it stores `release` (hash `hash`, appos.minimumBuild `minimumBuild`): every part only goes up. */
export function ranAfter(ran: RanBuilds | undefined, release: Release, hash: string, minimumBuild?: number): RanBuilds {
  const build = parseBuild(release.build);
  if (build === undefined) return ran ?? {};
  const floor = Math.max(ran?.floor ?? 0, minimumBuild ?? build);
  const top = ran?.top && ran.top.build > build ? ran.top : { build, hash };
  const hashes: Record<string, string> = {};
  for (const [b, h] of Object.entries(ran?.hashes ?? {})) if (Number(b) >= floor) hashes[b] = h;
  if (top.build >= floor) hashes[String(top.build)] = top.hash;
  hashes[String(build)] = hash;
  const { last: _last, ...rest } = (ran ?? {}) as RanBuilds & { last?: unknown };
  return { ...rest, floor, top, hashes };
}

/**
 * `ran` with its floor raised to `floor`, the DID document's (identity.ts buildFloorFromDidDocument), when that is
 * higher: one record for a copy that has none yet. Entries below the new floor go, as in ranAfter.
 */
export function withFloor(ran: RanBuilds | undefined, floor: number | undefined): RanBuilds | undefined {
  if (parseBuild(floor) === undefined || floor! <= (ran?.floor ?? 0)) return ran;
  const { hashes: kept, ...rest } = ran ?? {};
  const hashes = Object.fromEntries(Object.entries(kept ?? {}).filter(([b]) => Number(b) >= floor!));
  return { ...rest, floor, ...(Object.keys(hashes).length ? { hashes } : {}) };
}
