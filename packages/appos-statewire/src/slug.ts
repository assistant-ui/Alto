// appOS's slug rule: Switchboard names its connections with it (apps/switchboard/backend/src/store.ts).

/**
 * `name` in lowercase letters, digits and dashes (accents dropped), at most `max` characters, and unique among
 * `taken` with -2, -3, …. `fallback` when nothing is left of it.
 */
export function slugFor(name: string, taken: ReadonlySet<string>, { max, fallback }: { max: number; fallback: string }): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max)
      .replace(/-+$/, "") || fallback;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const s = `${base.slice(0, max - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(s)) return s;
  }
}
