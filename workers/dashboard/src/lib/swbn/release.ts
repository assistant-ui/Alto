// Versions and builds, as on iOS and Android.
//
//   "version": "2.3.1"          what people see in App info; free-form
//   "appos": { "build": 42 }    a positive integer that goes up with every
//                               published build
//
// Ordering (anti-rollback, "is this an update?", the cloud's upgrade
// rules) compares builds, never display versions. Apps published before
// builds existed have only a dot-number version ("1.0.0"); they still
// order among themselves by those numbers. A bundle with a build is newer
// than any bundle without one: adopting builds is a one-way step, so the
// first build-numbered release (say "0.0.1", build 2) updates every
// legacy install, even "1.0.0", and a legacy bundle can never roll an app
// back once a build has run.
//
// No DOM, no network: the dashboard, the sandbox, the cloud and the tests
// share this file.

/** A bundle's place in its app's history. */
export interface Release {
  /** The manifest's "version": display only once `build` is set. */
  version?: string;
  /** appos.build. */
  build?: number;
}

/** Largest build number accepted (fits every store and header). */
export const MAX_BUILD = 2 ** 31 - 1;
/** Longest display version accepted. */
export const MAX_VERSION_LENGTH = 64;

/** "1.2.3" -> [1, 2, 3]. Undefined if it is not 1–4 dot-separated integers. */
export function parseVersion(v: string): number[] | undefined {
  if (!/^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){0,3}$/.test(v)) return undefined;
  return v.split(".").map(Number);
}

/** Compares versions; missing parts are 0 ("1" == "1.0"). */
export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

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
 * Why a bundle's release is not acceptable, or undefined. With a build the
 * version is display text; without one it must be a dot-number (missing
 * counts as "0"), because it is what orders the app.
 */
export function releaseError(r: Release): string | undefined {
  if (r.build !== undefined) {
    if (parseBuild(r.build) === undefined) return `appos.build must be a whole number from 1 to ${MAX_BUILD}.`;
    if (r.version !== undefined && !isDisplayVersion(r.version)) {
      return `The manifest version must be 1 to ${MAX_VERSION_LENGTH} characters.`;
    }
    return undefined;
  }
  const version = r.version ?? "0";
  if (!parseVersion(version)) {
    return `The manifest version "${version}" is not like 1.2.3. Add appos.build to use any version text.`;
  }
  return undefined;
}

/** A stored release: older records kept only the version string. */
export function asRelease(r: Release | string | undefined | null): Release {
  if (typeof r === "string") return { version: r };
  if (!r || typeof r !== "object") return {};
  return {
    ...(typeof r.version === "string" ? { version: r.version } : {}),
    ...(parseBuild(r.build) !== undefined ? { build: r.build } : {}),
  };
}

/**
 * -1, 0 or 1. Both with builds: by build. Neither: by dot-version (one
 * that doesn't parse counts as 0). Mixed: the one with a build is newer.
 */
export function compareReleases(a: Release, b: Release): number {
  const x = parseBuild(a.build);
  const y = parseBuild(b.build);
  if (x !== undefined && y !== undefined) return Math.sign(x - y);
  if (x !== undefined) return 1;
  if (y !== undefined) return -1;
  return compareVersions(parseVersion(a.version ?? "0") ?? [0], parseVersion(b.version ?? "0") ?? [0]);
}

export const releaseLess = (a: Release, b: Release) => compareReleases(a, b) < 0;

/** The same build: equal builds, or (no builds) the same version text. */
export function sameRelease(a: Release, b: Release): boolean {
  if (a.build !== undefined || b.build !== undefined) return a.build === b.build;
  return (a.version ?? "0") === (b.version ?? "0");
}

/** "2.3.1 (42)", or the version alone for apps without builds. */
export function releaseLabel(r: Release): string {
  const version = r.version ?? (r.build === undefined ? "0" : undefined);
  if (r.build === undefined) return version!;
  return version ? `${version} (${r.build})` : `build ${r.build}`;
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
 * `top`, the highest build that ran with the hash of its .wbn, so that build number names one bundle. `legacy`: the
 * highest dot-version that ran, for apps without builds, which keep the old ordering and nothing else.
 */
export interface RanBuilds {
  floor?: number;
  top?: { build: number; hash: string };
  legacy?: string;
}

/** A RanBuilds as stored, or undefined for anything else (an older record's shape among them). */
export function asRanBuilds(raw: unknown): RanBuilds | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { floor?: unknown; top?: { build?: unknown; hash?: unknown } | null; legacy?: unknown };
  const floor = parseBuild(r.floor);
  const top = r.top && parseBuild(r.top.build) !== undefined && typeof r.top.hash === "string" ? { build: r.top.build as number, hash: r.top.hash } : undefined;
  const legacy = typeof r.legacy === "string" && parseVersion(r.legacy) ? r.legacy : undefined;
  if (floor === undefined && !top && legacy === undefined) return undefined;
  return { ...(floor !== undefined ? { floor } : {}), ...(top ? { top } : {}), ...(legacy !== undefined ? { legacy } : {}) };
}

/** Why a copy that ran `ran` refuses `release` (its .wbn's SHA-512, hex, `hash`), with the code; undefined if it may run it. */
export function ranRefuses(ran: RanBuilds | undefined, release: Release, hash: string): { message: string; code: string } | undefined {
  if (!ran) return undefined;
  const build = parseBuild(release.build);
  if (build === undefined) {
    // Any build is newer than a bundle without one (compareReleases).
    if (ran.floor !== undefined || ran.top) {
      return { message: `This is ${releaseLabel(release)}, which has no build: this copy has run builds, and goes back to none of those.`, code: "rollback" };
    }
    if (ran.legacy !== undefined && releaseLess(release, { version: ran.legacy })) {
      return { message: `This is ${releaseLabel(release)}, older than ${ran.legacy}, which already ran here. Downgrades are refused.`, code: "rollback" };
    }
    return undefined;
  }
  if (ran.floor !== undefined && build < ran.floor) {
    return { message: `This is ${releaseLabel(release)}: this copy runs no build below ${ran.floor} now. Downgrades are refused.`, code: "rollback" };
  }
  if (ran.top && ran.top.build === build && ran.top.hash !== hash) {
    return { message: `Build ${build} already ran here as another bundle: a build number names one bundle.`, code: "same-build" };
  }
  return undefined;
}

/** What the copy keeps once it stores `release` (hash `hash`, appos.minimumBuild `minimumBuild`): every part only goes up. */
export function ranAfter(ran: RanBuilds | undefined, release: Release, hash: string, minimumBuild?: number): RanBuilds {
  const build = parseBuild(release.build);
  if (build === undefined) {
    const version = release.version ?? "0";
    const legacy = ran?.legacy !== undefined && releaseLess({ version }, { version: ran.legacy }) ? ran.legacy : version;
    return { ...ran, legacy };
  }
  const floor = Math.max(ran?.floor ?? 0, minimumBuild ?? build);
  const top = ran?.top && ran.top.build > build ? ran.top : { build, hash };
  return { ...ran, floor, top };
}
