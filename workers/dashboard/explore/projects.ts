// Runnable projects under /explore/docs/projects/. Use the files displayed in the gallery, with npm dependencies.
// No repository checkout, package registry for Alto itself, local configuration or agent history goes in a download.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { exampleHighlights, projectSteps, published } from "../../../apps/examples/gallery/published.ts";

export type Project = Record<string, string>;

export function archive(slug: string, files: Project) {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, source] of Object.entries(files)) {
    if (path.startsWith("/") || path.includes("..") || !/^[\w./-]+$/.test(path)) throw new Error(`docs: bad project path ${path}`);
    entries[`alto-${slug}/${path}`] = strToU8(source);
  }
  // Identical builds yield identical bytes.
  return zipSync(entries, { mtime: new Date(2000, 0, 1) });
}

// Explicit names because the gallery tree can contain private working files, generated output and dependencies.
const APP = [
  ".gitignore", "package.json", "tsconfig.json", "index.html", "vite.config.ts", "next.config.ts",
  "main.js", "style.css", "main.tsx", "main.ts", "mail.tsx", "open.tsx", "screens.ts", "reply.html", "drafts.html", "use-match-media.ts", "public/icon.svg", "public/manifest.webmanifest",
  "backend/index.ts", "src/main.tsx", "src/app/layout.tsx", "src/app/page.tsx",
];
const HOST = [
  ".gitignore", "package.json", "tsconfig.json", "index.html", "vite.config.ts", "src/main.ts", "src/main.tsx",
  "src/host.ts", "src/host.tsx", "src/mail.ts", "src/screen.ts", "src/index.css", "src/echo-model.ts", "api/ai.ts", "api/reports.ts",
];

export function exampleProject(slug: string, dir: string, read: (path: string) => string, readme: string) {
  const files: Project = {};
  for (const [folder, names] of [["app", APP], ["host", HOST]] as const) {
    for (const name of names) {
      const path = `${folder}/${name}`;
      if (!existsSync(join(dir, path))) continue;
      const released = join(dir, "published", path);
      const text = read(existsSync(released) ? released : join(dir, path));
      files[path] = name === "package.json" ? published(text) : text;
      if (name === "package.json" && files[path].includes("workspace:")) throw new Error(`docs: unpublished dependency in ${slug}/${path}`);
    }
  }
  const highlights = exampleHighlights(slug).map((path) => {
    if (!files[path]) throw new Error(`docs: missing ${slug}/${path}`);
    const lang = path.endsWith(".webmanifest") ? "json" : path.split(".").pop();
    return `\`\`\`${lang} ${path}\n${files[path].trimEnd()}\n\`\`\``;
  });
  const steps = projectSteps(slug, !!files["host/package.json"], readme);
  return { files, body: [steps, "## Inside the project", ...highlights].join("\n\n") };
}
