// `next/cache` for route handlers built for Alto, where Next caches nothing:
// a page is a file of the bundle until the next update, and a handler runs for
// every request. So there is nothing to clear (the build says so), and what
// would be cached runs each time. esbuild doesn't compile `"use cache"`: a
// function with it runs as it is, so what it calls must not throw.

export function revalidatePath(): void {}
export function revalidateTag(): void {}
export function unstable_noStore(): void {}
export function cacheLife(): void {}
export function cacheTag(): void {}
export { cacheLife as unstable_cacheLife, cacheTag as unstable_cacheTag };

/** Calls `fn` each time. The answer is a promise whatever `fn` returns, as Next's is. */
export function unstable_cache(fn: (...args: unknown[]) => unknown) {
  return async function (this: unknown, ...args: unknown[]) {
    return fn.apply(this, args);
  };
}

// These resolve at once in a request to a route handler under Next too.
export async function io(): Promise<void> {}
export async function navigation(): Promise<void> {}
export async function prefetch(): Promise<void> {}

// These throw in a route handler under Next too.
export function updateTag(): never { throw new Error("updateTag can only be called from within a Server Action."); }
export function refresh(): never { throw new Error("refresh can only be called from within a Server Action."); }
