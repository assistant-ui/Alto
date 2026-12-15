// appos-ui's fonts at /__appos/fonts/: every file in ../fonts and their license. fonts.css names Geist's scripts beyond
// Latin there (a page loads one only when it shows it); its Latin files it takes through the bundler (../fonts/), so
// at /__appos/fonts/ they go unread but are served all the same, which keeps "every file, for good" one rule. appOS's sandbox serves them on every app's origin
// (workers/sandbox/vite.config.ts), and so does a host page outside appOS that draws with appos-ui (nomOS's dashboard), so
// Cyrillic, Vietnamese and box drawing show in Geist there too. The dev server answers them from the package; a build
// emits them. Signed apps name these files for good, so the folder only grows and a file never changes: new glyphs
// come under a new name.
//
// Plain JavaScript (types in vite.d.ts): a repo that has appos-ui as a git dependency loads its Vite config's imports
// from node_modules, where Node strips no types.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "fonts");
const PREFIX = "/__appos/fonts/";

/** The file names served, every one in the folder. */
const apposUiFontFiles = () => readdirSync(dir).filter((f) => !f.startsWith(".")).sort();

const type = (name) => (name.endsWith(".woff2") ? "font/woff2" : "text/plain; charset=utf-8");

function serve(req, res, next) {
  const path = (req.url ?? "").split("?")[0];
  const name = path.startsWith(PREFIX) ? path.slice(PREFIX.length) : "";
  if (!apposUiFontFiles().includes(name)) return next();
  res.setHeader("content-type", type(name));
  res.end(readFileSync(join(dir, name)));
}

export function apposUiFonts() {
  return {
    name: "appos-ui-fonts",
    configureServer: (server) => void server.middlewares.use(serve),
    generateBundle() {
      for (const name of apposUiFontFiles()) this.emitFile({ type: "asset", fileName: `__appos/fonts/${name}`, source: readFileSync(join(dir, name)) });
    },
  };
}
