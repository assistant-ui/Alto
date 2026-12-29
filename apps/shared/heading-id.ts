// A Markdown heading's id as GitHub gives it, so a contents list written for GitHub works:
// "Q & A" is q--a, "Node.js" nodejs, "🚀 Launch" -launch.

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^<>]+>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s_-]+/gu, "")
    .replace(/\s/g, "-") || "section";

/** Gives each heading in a document its unique GitHub id: "Plan", "Plan 1", "Plan" are plan, plan-1, plan-2. */
export function headingIds(): (text: string) => string {
  const used = new Set<string>();
  const ids = new Map<string, number>();
  return (text) => {
    const base = slug(text);
    let id = base;
    for (let n = ids.get(base) ?? 1; used.has(id); n++) {
      id = `${base}-${n}`;
      ids.set(base, n + 1);
    }
    used.add(id);
    return id;
  };
}
