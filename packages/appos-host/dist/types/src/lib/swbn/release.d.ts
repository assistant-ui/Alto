/** A bundle's place in its app's history. */
export interface Release {
    /** The manifest's "version": display only once `build` is set. */
    version?: string;
    /** appos.build. */
    build?: number;
}
/** Largest build number accepted (fits every store and header). */
export declare const MAX_BUILD: number;
/** Longest display version accepted. */
export declare const MAX_VERSION_LENGTH = 64;
/** "1.2.3" -> [1, 2, 3]. Undefined if it is not 1–4 dot-separated integers. */
export declare function parseVersion(v: string): number[] | undefined;
/** Compares versions; missing parts are 0 ("1" == "1.0"). */
export declare function compareVersions(a: number[], b: number[]): number;
/** appos.build: a positive integer, or undefined. */
export declare function parseBuild(v: unknown): number | undefined;
/** A display version: 1–64 characters, no control characters. */
export declare function isDisplayVersion(v: unknown): v is string;
/**
 * Why a bundle's release is not acceptable, or undefined. With a build the
 * version is display text; without one it must be a dot-number (missing
 * counts as "0"), because it is what orders the app.
 */
export declare function releaseError(r: Release): string | undefined;
/** A stored release: older records kept only the version string. */
export declare function asRelease(r: Release | string | undefined | null): Release;
/**
 * -1, 0 or 1. Both with builds: by build. Neither: by dot-version (one
 * that doesn't parse counts as 0). Mixed: the one with a build is newer.
 */
export declare function compareReleases(a: Release, b: Release): number;
export declare const releaseLess: (a: Release, b: Release) => boolean;
/** The same build: equal builds, or (no builds) the same version text. */
export declare function sameRelease(a: Release, b: Release): boolean;
/** "2.3.1 (42)", or the version alone for apps without builds. */
export declare function releaseLabel(r: Release): string;
/** The higher of two releases (ties keep `a`). */
export declare function maxRelease(a: Release, b: Release): Release;
