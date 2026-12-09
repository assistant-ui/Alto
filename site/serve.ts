// `pnpm site:dev`: the docs site on http://127.0.0.1:10073, built again on every request, so a reload shows an edit.
import { createServer } from "node:http";
import { buildSite } from "./build.ts";

const port = Number(process.env.PORT ?? 10073);

createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  let site: Map<string, string>;
  try {
    site = buildSite();
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end(String(error));
    return;
  }
  const file = site.get(path.endsWith("/") ? `${path}index.html` : path) ?? site.get(`${path}/index.html`);
  if (file === undefined) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
    return;
  }
  const type = path.endsWith(".css") ? "text/css" : "text/html";
  res.writeHead(200, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(file);
}).listen(port, "127.0.0.1", () => console.log(`site: http://127.0.0.1:${port}`));
