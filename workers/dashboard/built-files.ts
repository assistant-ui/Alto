/**
 * A built file's path: named by its contents' hash, under the shell's /assets/ or the landing page's /explore/assets/.
 * Those and nothing else are kept in the bucket alto-built-files (scripts/built-files.mjs) and read from it (worker.ts).
 */
export const HASHED_FILE = /^\/(?:explore\/)?assets\/[\w.-]+-[\w-]{8,64}\.(?:js|css|jpg|png|svg|webp|woff2|wasm|json)$/;
