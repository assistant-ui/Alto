export interface PackOptions {
    /** The built app: index.html at its root, plus its assets and manifest. */
    dir: string;
    /** Where to write the .wbn. "[hash]" in the name becomes the first 12 hex digits of its SHA-256. */
    out: string;
}
export interface PackResult {
    /** The file written. */
    out: string;
    /** SHA-256 of the .wbn, hex. */
    hash: string;
    size: number;
    files: number;
}
/** Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. */
export declare function pack({ dir, out }: PackOptions): Promise<PackResult>;
