import { cpSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SKIP = new Set(["node_modules", "dist"]);

/**
 * The title as a LiveWorker class name (alto.actors wants /^[A-Z][A-Za-z0-9_]{0,63}$/): its words in PascalCase, accents
 * dropped. A title with no Latin letters or digits takes the name's; one starting with a digit gets an App in front, and
 * one that clashes with a name the backend already uses (Store, DurableObject, Response) gets an App after.
 */
function className(title, name, backend) {
  const words = title.normalize("NFKD").replace(/\p{M}/gu, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  let code = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") || name[0].toUpperCase() + name.slice(1);
  if (/^\d/.test(code)) code = `App${code}`;
  if (code !== "Baseline" && new RegExp(`\\b${code}\\b`).test(backend)) code += "App";
  return code;
}

export function writeAppTemplate({ repo, app, name, title, single, description }) {
  cpSync(join(repo, "apps/baseline"), app, { recursive: true, filter: (src) => !SKIP.has(src.split("/").pop()) });
  const code = className(title, name, readdirSync(join(app, "backend/src")).map((f) => readFileSync(join(app, "backend/src", f), "utf8")).join("\n"));
  // Not after a hyphen: a class name such as items-baseline is CSS, not the app.
  const rename = (text, html) =>
    text
      .replace(/(?<=\bclass |\bconst |\bactors\.|\bkind: ")Baseline\b|\bBaseline(?=": \{)/g, code)
      .replace(/(?<!-)\bBaseline\b/g, html ? title.replaceAll("&", "&amp;") : title)
      .replace(/(?<!-)\bbaseline\b/g, name);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else writeFileSync(path, rename(readFileSync(path, "utf8"), entry.endsWith(".html")));
    }
  };
  walk(app);
  const backend = join(app, "backend/src/index.ts");
  if (!new RegExp(`^export (const|class) ${code}\\b`, "m").test(readFileSync(backend, "utf8"))) throw new Error(`app:new: ${backend} doesn't export ${code}.`);
  const manifestFile = join(app, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  manifest.description = description;
  if (single) {
    delete manifest.alto.extension;
    manifest.alto.home = true;
  }
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  // A dev port of its own: the highest free one below the baseline's.
  const config = join(app, "vite.config.ts");
  const taken = new Set(readdirSync(join(repo, "apps")).flatMap((dir) => {
    try {
      return [...readFileSync(join(repo, "apps", dir, "vite.config.ts"), "utf8").matchAll(/\b(10\d{3})\b/g)].map((m) => Number(m[1]));
    } catch {
      return [];
    }
  }));
  const base = Number(/staticApp\([^)]*?(\d{5})/.exec(readFileSync(config, "utf8"))?.[1]);
  let port = base - 1;
  while (taken.has(port)) port--;
  writeFileSync(config, readFileSync(config, "utf8").replace(String(base), String(port)));
}
