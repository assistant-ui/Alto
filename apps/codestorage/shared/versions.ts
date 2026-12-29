// Two versions of one file, for the page and the backend: whether they are the same, and what the second one is called.

/** The same bytes, or both deleted. By what is in them: what comes from storage is a new copy each time. */
export const same = (a: Uint8Array | null | undefined, b: Uint8Array | null | undefined): boolean => a === b || (!!a && !!b && a.byteLength === b.byteLength && a.every((x, i) => x === b[i]));

/** `path` with `label` before its ending, "notes (earlier).md", or the next such name that isn't `taken`. */
export function beside(path: string, label: string, taken: { has(path: string): boolean }): string {
  const [, start, end] = /^(.*?[^/])(\.[^./]*)?$/s.exec(path)!;
  for (let n = 1; ; n++) {
    const to = `${start} (${label}${n > 1 ? ` ${n}` : ""})${end ?? ""}`;
    if (!taken.has(to)) return to;
  }
}
