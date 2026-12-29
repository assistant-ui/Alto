// A lazy import whose file isn't there is made again, with growing pauses, for 7.5 s: for some seconds after a deploy
// (or a rollback) some of Cloudflare's machines still run the version without it. One that fails to the end goes to
// stale-chunks.ts, which may file it, and rejects as any import does. The build puts this around every lazy import
// (scripts/build/file-retry.ts), so it imports nothing.

const PAUSES = [500, 1000, 2000, 4000];

/**
 * A failed dynamic import or module preload, in Chromium's, WebKit's or Firefox's words, or Vite's; or WebKit's for a
 * chunk answered with a page (a deploy from before the dashboard Worker answered 404).
 */
export function isStaleChunk(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|'text\/html' is not a valid JavaScript MIME type/i.test(
    message,
  );
}

let failed: (error: unknown) => void = () => {};
/** Who hears of a lazy import that failed every try (stale-chunks.ts). */
export function onChunkFailed(listener: (error: unknown) => void) {
  failed = listener;
}

/** The built files a failed lazy import needed, by its error: WebKit's names none, and no browser says which of several failed. */
const needed = new WeakMap<object, string[]>();
export const filesOf = (error: unknown): string[] => (error instanceof Error && needed.get(error)) || [];

/** What Vite's preload helper is called with: the import itself, whose code names its file, and what that file needs. */
const filesIn = ([load, needs = []]: [load?: unknown, needs?: string[], ...rest: unknown[]]): string[] => {
  const own = /import\(\s*[`'"]\.\/([\w.-]+\.js)[`'"]/.exec(String(load))?.[1];
  // Beside this file: one page's chunks are all in one folder.
  return [...new Set([...(own ? [new URL(own, import.meta.url).pathname] : []), ...needs.map((file) => `/${file}`)])];
};

export async function retried<T>(load: () => Promise<T>, call: Parameters<typeof filesIn>[0] = []): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await load();
    } catch (error) {
      if (!isStaleChunk(error)) throw error;
      if (tries === PAUSES.length) {
        if (error instanceof Error) needed.set(error, filesIn(call));
        failed(error);
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, PAUSES[tries]));
    }
  }
}
