export declare const MIME: Record<string, string>;
export declare function mimeFor(path: string): string;
export interface PackFile {
    /** URL path inside the bundle, e.g. "/index.html". */
    path: string;
    body: Uint8Array | string;
}
/**
 * Normalizes a file path to "/a/b.js". Rejects empty paths, `..`, and
 * paths reserved by the sandbox.
 */
export declare function normalizePath(input: string): string;
/**
 * Builds a .wbn. `/index.html` is also served at `/`, the primary URL, and
 * `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out.
 */
export declare function packFiles(files: PackFile[]): Uint8Array;
