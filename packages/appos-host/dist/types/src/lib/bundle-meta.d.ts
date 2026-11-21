export interface BundleMeta {
    /** Manifest name, else the primary document's <title>. */
    name?: string;
    /** The app icon as a data: URL. */
    icon?: string;
}
/**
 * Reads the app's name and icon from a Web Bundle. The icon comes from, in
 * order: the web app manifest, `<link rel="apple-touch-icon">` or
 * `<link rel="icon">` in the primary document, then `/favicon.*`.
 * Throws if the bytes are not a Web Bundle.
 */
export declare function readBundleMeta(bytes: Uint8Array): BundleMeta;
