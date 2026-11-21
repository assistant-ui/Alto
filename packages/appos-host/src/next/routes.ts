// Next.js route paths ("/api/items/[id]", "/docs/[...slug]", "/[[...all]]")
// as matchers, shared by the page shim and the in-page server.

export type Params = Record<string, string | string[]>;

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
