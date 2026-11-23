import { type FramePermission } from "../../../src/lib/swbn/manifest";
import { type ColorSchemePreference } from "../../../src/lib/color-scheme";
import { type AiService, type SpendStore } from "./ai";
import { type SpendLimit } from "../../../src/lib/ai-spend";
/** The hosted sandbox: one origin per app identity. */
export declare const DEFAULT_SANDBOX = "https://{key}.apps.auiusercontent.com";
/** The capabilities a host can serve. */
export type Capability = "ai";
export type PermissionState = "granted" | "denied" | "prompt";
/** Default answers. Missing means "prompt". */
export type Permissions = Partial<Record<Capability, PermissionState>>;
/** What the host provides. A capability with no service is unavailable to the app. */
export interface Services {
    ai?: AiService;
}
/** The app as the host knows it once the bundle's signatures check out. */
export interface EmbeddedApp {
    /** The app's identity: the signed bundle's DID, or an unsigned bundle's URL. */
    id: string;
    /** Signed (.swbn): its keys decide what runs. Unsigned (.wbn): its URL does. */
    signed: boolean;
    name: string;
    /** data: URL, if the bundle has an icon. */
    icon?: string;
    /** The sandbox origin it runs on. */
    origin: string;
}
export interface PermissionRequest {
    capability: Capability;
    app: EmbeddedApp;
}
export declare class EmbedError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export interface EmbedOptions {
    /**
     * The bundle: a signed .swbn (a URL or its bytes), or an unsigned .wbn at
     * a URL on this page's own origin, https or http on localhost.
     */
    src: string | URL | ArrayBuffer | Uint8Array;
    services?: Services;
    permissions?: Permissions;
    /**
     * The app's daily AI spend limit in US dollars, per UTC day, as in appOS:
     * $5 (DEFAULT_LIMIT) when missing, null for none, at most $10,000. Metered in this page per
     * visitor (localStorage, per app), from each call's token usage and the
     * model's list price. It stops a runaway app; it doesn't protect your
     * gateway from callers that skip the page.
     */
    spendLimit?: SpendLimit;
    /** Where spend is kept. Default: localStorage. */
    spendStore?: SpendStore;
    /**
     * Light or dark for the app. "system" (the default) follows this page's
     * prefers-color-scheme. Pass your site's own theme to have the app follow
     * your toggle. Sets the iframe's CSS color-scheme and tells the app, whose
     * page gets the "dark" class on <html> before it paints.
     */
    colorScheme?: ColorSchemePreference;
    /**
     * The sandbox origin template, with `{key}` for the app's label. Default
     * DEFAULT_SANDBOX. The host's origin must be one of the sandbox's allowed
     * parents (sandbox/src/config.ts).
     */
    sandbox?: string;
    /** Answers a "prompt" permission. Without it, "prompt" is a no. */
    onPermissionRequest?: (request: PermissionRequest) => boolean | Promise<boolean>;
    /** The bundle verified; the frame is booting it. */
    onVerified?: (app: EmbeddedApp) => void;
    /** The app's own document has loaded. */
    onLoad?: (app: EmbeddedApp) => void;
    onError?: (error: EmbedError) => void;
    /** The app's console output and errors. */
    onLog?: (entry: {
        level: string;
        text: string;
        time: number;
    }) => void;
}
/** What embedApp's handle can change without reloading the app. */
export type LiveOptions = Omit<EmbedOptions, "src" | "sandbox" | "spendStore">;
export interface Embed {
    /** Swaps services, permissions or callbacks; the app keeps running. */
    update(options: LiveOptions): void;
    /** Stops listening, aborts open calls and blanks the frame. */
    destroy(): void;
}
/** The iframe's sandbox flags: the same as appOS's app frames. */
export declare const SANDBOX_FLAGS = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";
/** The app's origin for a sandbox template. */
export declare function sandboxOrigin(template: string, key: string): string;
export interface LoadedBundle {
    bytes: ArrayBuffer;
    /** SHA-256 of the bytes, hex: what the sandbox stores it under. */
    hash: string;
    /** The DID (signed) or the URL (unsigned). */
    id: string;
    signed: boolean;
    /** The origin label: hash of the DID or URL. */
    key: string;
    name: string;
    icon?: string;
    /** The manifest's appos.permissions: what the frame is delegated. */
    permissions?: FramePermission[];
}
/**
 * Fetches a bundle and checks it as far as the host can. Signed: a valid
 * integrity block, every signature valid, a DID the sandbox runs; the
 * sandbox checks it again, fully (keys for did:web/did:plc, the label,
 * downgrades), before it runs. Unsigned: a .wbn from this page's own
 * origin, whose URL becomes its identity; the sandbox checks that too.
 */
export declare function loadBundle(src: EmbedOptions["src"], signal?: AbortSignal): Promise<LoadedBundle>;
/**
 * Runs the app at `src` in `iframe`. Returns at once; progress and errors
 * come through the callbacks.
 */
export declare function embedApp(iframe: HTMLIFrameElement, options: EmbedOptions): Embed;
