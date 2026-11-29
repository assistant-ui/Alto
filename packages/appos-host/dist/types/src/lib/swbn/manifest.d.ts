export { compareVersions, parseVersion } from "./release";
/** appos.actors: { Name: { main } }, the app's LiveWorkers (01-spec/08-live-workers.md). */
export type LiveWorkersInfo = Record<string, {
    main: string;
}>;
/** The code a host runs for this app's LiveWorkers: their one module and its classes. */
export interface BackendInfo {
    /** The LiveWorkers' module, a path inside the bundle ("board.js"). */
    main: string;
    /** The classes it exports, one per LiveWorker name. */
    classes: string[];
}
/**
 * appos.server: one fetch handler (`export default { fetch }`) for the paths
 * it serves, such as a Next.js app's route handlers (docs/nextjs.md). The
 * cloud runs it as the app's server Worker; without a cloud the page runs it.
 */
export interface ServerInfo {
    /** The module, a path inside the bundle ("_appos/server.js"). */
    main: string;
    /** The paths it answers, as Next.js route patterns ("/api/items/[id]"). */
    routes: string[];
}
export interface ManifestInfo {
    /** appos.did; non-strings are stringified so they never match a DID. */
    did?: string;
    /** "version", if present (validated by verifyBundle, see release.ts). */
    version?: string;
    /** appos.build, if present and a positive integer. */
    build?: number;
    /** Why appos.build was refused, when it is present but malformed. */
    buildError?: string;
    /** appos.channels: more update feeds by name (the default is appos.update). */
    channels?: Record<string, string>;
    /** appos.update: the update manifest URL, if it is a string. */
    update?: string;
    /** appos.home: true when the app has a home file (01-spec/01-app-files.md, "Home files"). */
    home?: true;
    /** appos.multiple: true when the app opens several files at once (a workspace). */
    multiple?: true;
    /**
     * appos.extension: what the app's files show after their name ("md", "board"), for show only: a file's app (its
     * DID) is its type, and its path is the same with or without it (docs/backend.md, "File paths").
     */
    extension?: string;
    /**
     * appos.placement "server": the app's files work best on an always-on server host (a git server, an MCP server), so
     * the New dialog warns before one goes on a device. Absent: no preference.
     */
    placement?: "server";
    /** appos.permissions: browser features the app's frame gets (FRAME_PERMISSIONS). */
    permissions?: FramePermission[];
    /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path. */
    embeddable?: string[];
    /** appos.actors as the code to run (module and classes), when well formed. */
    backend?: BackendInfo;
    /** appos.actors. */
    actors?: LiveWorkersInfo;
    /** appos.server, when well formed. */
    server?: ServerInfo;
    /**
     * appos.openWeb: the app may ask its files' owners to open a file to the open web (docs/backend.md, "Open to the
     * web"), with the largest request body such a request may carry. Declaring it opens nothing.
     */
    openWeb?: OpenWebInfo;
    /**
     * appos.mcp: true when each of the app's files serves an MCP server for agents at its address + /mcp, the
     * LiveWorker's onMcp(request) (docs/backend.md, "MCP"). The manifest is the registration.
     */
    mcp?: true;
    /** Why appos.actors, appos.server, appos.network, appos.openWeb or appos.mcp was refused. */
    backendError?: string;
    /**
     * appos.network: the hosts the LiveWorkers may fetch (https only), or "none".
     * Missing means "none": a LiveWorker reaches nothing it did not declare.
     */
    network?: "none" | string[];
}
/** What appos.permissions may list, and the iframe allow feature each delegates. */
export declare const FRAME_PERMISSIONS: {
    readonly "local-network": "local-network-access";
};
export type FramePermission = keyof typeof FRAME_PERMISSIONS;
/** appos.permissions: the known names, once each; anything else is ignored (a newer appOS may know it). */
export declare function parsePermissions(v: unknown): FramePermission[] | undefined;
/** appos.embeddable: the paths it lists, once each, at most 16; anything else is ignored. */
export declare function parseEmbeddable(v: unknown): string[] | undefined;
/**
 * What every app's frame gets: copying (share links and the like) and keeping the screen on while it's in front (a
 * dictation, a recipe). Without screen-wake-lock Chrome refuses navigator.wakeLock in the frame by permissions policy.
 */
/** appos.extension: 1 to 16 lowercase letters or digits, no dot. */
export declare const EXTENSION_RE: RegExp;
export declare const BASE_FRAME_ALLOW: readonly ["clipboard-write", "screen-wake-lock"];
/** The allow features for an app's frame: what it declared (FRAME_PERMISSIONS). */
export declare function frameAllow(permissions: readonly FramePermission[] | undefined): string[];
export declare const MAX_BACKEND_CLASSES = 16;
export declare const MAX_NETWORK_HOSTS = 32;
/**
 * appos.actors: { Name: { main } }. v1 runs one bundled module per app, so
 * every LiveWorker names the same main. Returns the normalized LiveWorkers or an error.
 */
export declare function parseLiveWorkers(v: unknown): {
    actors: LiveWorkersInfo;
    main: string;
} | {
    error: string;
};
export declare const MAX_SERVER_ROUTES = 256;
/** appos.server: { main, routes }. Returns it normalized, or an error. */
export declare function parseServer(v: unknown): ServerInfo | {
    error: string;
};
/** appos.openWeb: { maxBody } in bytes; the default and the most a request from the open web may carry. */
export interface OpenWebInfo {
    maxBody: number;
}
export declare const OPEN_WEB_DEFAULT_BODY: number;
/** The most the platform streams to a LiveWorker in one request from the open web (the Workers runtime's own cap). */
export declare const OPEN_WEB_MAX_BODY: number;
/** appos.openWeb: true, {} or { maxBody: <bytes> }, the body capped at OPEN_WEB_MAX_BODY. */
export declare function parseOpenWeb(v: unknown): OpenWebInfo | {
    error: string;
};
type BackendFields = "backend" | "backendError" | "network" | "actors" | "server" | "openWeb" | "mcp";
/** Validates appos.actors, appos.server, appos.network, appos.openWeb and appos.mcp; never throws. */
export declare function parseBackend(appos: Record<string, unknown>): Pick<ManifestInfo, BackendFields>;
/** A channel name: lowercase, like "beta" or "dev". */
export declare const CHANNEL_NAME: RegExp;
/** The channel appos.update is. */
export declare const DEFAULT_CHANNEL = "stable";
export declare const MAX_CHANNELS = 8;
/**
 * appos.channels: { name: feed URL }. Malformed entries, and "stable" (that
 * is appos.update), are dropped; the URLs are checked when used.
 */
export declare function parseChannels(v: unknown): Record<string, string> | undefined;
/** Reads the app's manifest from a .wbn: the <link rel=manifest>, else
 * /manifest.webmanifest or /manifest.json. */
export declare function readManifest(wbn: Uint8Array): ManifestInfo;
/** One file of a .wbn by path ("/backend.js"), or undefined if it has none. */
export declare function readBundleFile(wbn: Uint8Array, path: string): Uint8Array | undefined;
/** The manifest's appos.did, read from a .wbn. */
export declare function manifestDid(wbn: Uint8Array): string | undefined;
