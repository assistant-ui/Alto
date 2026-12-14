// Next.js route paths ("/api/items/[id]", "/docs/[...slug]", "/[[...all]]")
// as matchers, shared by the server runtime (next/runtime.ts) and the sandbox's
// service worker (workers/sandbox/src/sw.ts).

type Params = Record<string, string | string[]>;

/** A segment's rank in Next's route order: a literal, then [one], then [...many], then [[...optional]]. */
function rank(seg: string | undefined): number {
  if (seg === undefined) return -1;
  if (seg.startsWith("[[...")) return 3;
  if (seg.startsWith("[...")) return 2;
  if (seg.startsWith("[")) return 1;
  return 0;
}

/** Sorts route paths into the order Next tries them, segment by segment: /a/today before /a/[id] before /a/[...rest]. */
export function byPriority(a: string, b: string): number {
  const x = a.split("/").filter(Boolean);
  const y = b.split("/").filter(Boolean);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = rank(x[i]) - rank(y[i]);
    if (d) return d;
  }
  return 0;
}

export function compile(pathname: string): (path: string) => Params | undefined {
  const names: { name: string; many: boolean }[] = [];
  let source = "";
  for (const seg of pathname.split("/").filter(Boolean)) {
    const optional = /^\[\[\.\.\.(.+)\]\]$/.exec(seg);
    const many = /^\[\.\.\.(.+)\]$/.exec(seg);
    const one = /^\[(.+)\]$/.exec(seg);
    if (optional) {
      names.push({ name: optional[1], many: true });
      source += "(?:/(.*))?";
    } else if (many) {
      names.push({ name: many[1], many: true });
      source += "/(.+)";
    } else if (one) {
      names.push({ name: one[1], many: false });
      source += "/([^/]+)";
    } else source += "/" + seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  const re = new RegExp(`^${source || "/"}/?$`);
  return (path) => {
    const m = re.exec(path);
    if (!m) return undefined;
    const params: Params = {};
    names.forEach(({ name, many }, i) => {
      const v = m[i + 1];
      if (v === undefined) return;
      params[name] = many ? v.split("/").map(decodeURIComponent) : decodeURIComponent(v);
    });
    return params;
  };
}
