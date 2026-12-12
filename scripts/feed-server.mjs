#!/usr/bin/env node
// A tiny static server for a local update feed (updates.json and .swbn
// files), e.g. Riff's dev feed from `pnpm app publish riff`, in
// ~/.appos/docs-feed/riff (the folder keeps the name of the Docs app it was
// first made for).
//
//   node scripts/feed-server.mjs [dir] [--port 10061] [--host 127.0.0.1]
//
// GET and HEAD only, no directory listings, nothing outside `dir`, no
// caching, CORS open (the files are signed; trust comes from the signature).
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { extname, join, resolve, sep } from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : fallback;
};
const port = Number(flag("--port", process.env.PORT ?? 10061));
const host = flag("--host", "127.0.0.1");
const root = resolve(args[0] ?? process.env.APPOS_DOCS_FEED_DIR ?? join(homedir(), ".appos/docs-feed"));
mkdirSync(root, { recursive: true });

const TYPES = { ".json": "application/json", ".swbn": "application/webbundle", ".wbn": "application/webbundle" };

createServer((req, res) => {
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, headers).end();
    return;
  }
  let path;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  } catch {
    res.writeHead(400, headers).end();
    return;
  }
  const file = resolve(root, `.${path}`);
  const type = TYPES[extname(file)];
  if (!file.startsWith(root + sep) || !type || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { ...headers, "Content-Type": "text/plain" }).end("not found\n");
    return;
  }
  res.writeHead(200, { ...headers, "Content-Type": type, "Content-Length": statSync(file).size });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
}).listen(port, host, () => {
  console.log(`Serving ${root} at http://${host}:${port}/updates.json`);
});
