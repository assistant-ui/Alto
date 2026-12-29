// Make the downloadable tutorials from their named code blocks. Treat a missing or renamed file as a build error.
import { versions, type Starter } from "../../../apps/examples/gallery/published.ts";
import { starterFiles } from "../src/lib/starter.ts";
import type { Project } from "./projects.ts";

type Files = Record<string, string>;

function blocks(source: string, slug: string): Files {
  const result: Files = {};
  for (const [, path, body] of source.matchAll(/^```[\w-]+ ([\w./-]+)\n([\s\S]*?)^```[ \t]*$/gm)) {
    if (path in result) throw new Error(`docs: two blocks for ${slug}/${path}`);
    result[path] = body;
  }
  return result;
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const sdk = { "@alto-os/sdk": versions.sdk };
const react = { react: "^19.3.1", "react-dom": "^19.3.1" };
const host = { "@alto-os/shell": versions.shell, ...react };
const sync = { ...sdk, ...react, statewire: "0.38.5", "@assistant-ui/tap": "0.9.29" };

function pkg(name: string, dependencies: Files, scripts: Files = { build: "vite build" }, devDependencies: Files = { vite: "^8.4.5" }) {
  return {
    "package.json": json({ name, version: "1.0.0", private: true, type: "module", scripts, dependencies, devDependencies }),
    ".gitignore": "node_modules/\ndist/\n.next/\n*.wbn\n.env*\n*.key\n",
  };
}

function site(name: string, pack: string) {
  return pkg(name, host, { pack, dev: "npm run pack && vite", build: "npm run pack && vite build" }, { ...sdk, vite: "^8.4.5" });
}

export function starterProjects(pages: Map<string, { text: string }>, kit: Files): Record<Starter, Project> {
  function files(slug: string, ...names: string[]) {
    const page = pages.get(slug);
    if (!page) throw new Error(`docs: no page for ${slug}`);
    const all = blocks(page.text, slug);
    return Object.fromEntries(names.map((name) => {
      if (!all[name]) throw new Error(`docs: missing ${name} in ${slug}`);
      return [name, all[name]];
    }));
  }

  const reader = files("local-development", "index.html", "main.js", "vite.config.mjs");
  const arrivalConfig = files("live-files", "vite.config.mjs");
  const statewire = {
    ...arrivalConfig,
    ...files("statewire", "public/manifest.webmanifest", "counter-worker.js", "index.html", "main.jsx"),
  };
  const manifest = JSON.parse(statewire["public/manifest.webmanifest"]);
  manifest.alto.mcp = true;
  const frontDesk = files("embed-an-app", "hello/index.html", "index.html", "main.jsx");

  // Follow the same two edits as in "Suggest a title". The site is the root project and the app is in app/.
  const addition = files("ai-and-permissions", "index.html", "main.js", "public/manifest.webmanifest");
  const html = reader["index.html"].replace(/^    <\/main>/m, addition["index.html"].trimEnd().replace(/^/gm, "      ") + "\n    </main>");
  if (html === reader["index.html"]) throw new Error("docs: couldn't add the AI controls to the reading-time example");

  return {
    // This one goes straight into Developer → Add → Zip file. No npm, build step or extra files in the app.
    "build-in-alto": {
      ...files("build-in-alto", "index.html", "main.js"),
      "manifest.webmanifest": json({ name: "Pocket tally", start_url: "/" }),
      "kit.css": kit["/kit.css"],
      "icons.svg": kit["/icons.svg"],
      "style.css": starterFiles("Pocket tally")["/style.css"],
    },
    "local-development": { ...pkg("reading-time", sdk), ...reader },
    "nextjs-app": {
      ...pkg("temperature", { ...sdk, ...react, next: "16.5.3" }, { dev: "next dev", build: "next build" }, {}),
      ...files("nextjs-app", "next.config.mjs", "app/layout.jsx", "app/page.jsx", "app/api/temperature/route.js"),
    },
    "live-files": {
      ...pkg("arrivals", sdk),
      ...arrivalConfig,
      ...files("live-files", "public/manifest.webmanifest", "public/counter.js", "index.html", "main.js"),
    },
    "move-a-file": {
      ...pkg("meeting-place", sdk),
      ...arrivalConfig,
      ...files("move-a-file", "public/manifest.webmanifest", "public/card.js", "index.html", "main.js"),
    },
    statewire: { ...pkg("arrivals-live", sync), ...statewire },
    mcp: {
      ...pkg("arrivals-tools", { ...sync, "@modelcontextprotocol/server": "2.6.0" }),
      ...statewire,
      "public/manifest.webmanifest": json(manifest),
      ...files("mcp", "counter-worker.js", "tools.js"),
    },
    "agent-results": {
      ...pkg("readme-review", { ...sync, "@modelcontextprotocol/server": "2.6.0" }),
      ...arrivalConfig,
      ...files("agent-results", "public/manifest.webmanifest", "index.html", "main.jsx", "review.js"),
    },
    "embed-an-app": { ...site("front-desk", "alto-sdk pack hello --out public/hello.wbn"), ...frontDesk },
    "provide-ai": {
      ...site("title-demo", "vite build app && node copy.mjs"),
      "copy.mjs": 'import { copyFileSync, mkdirSync } from "node:fs";\nmkdirSync("public", { recursive: true });\ncopyFileSync("app/dist/app.wbn", "public/reader.wbn");\n',
      "index.html": frontDesk["index.html"].replaceAll("Front desk", "Title suggestions"),
      ...files("provide-ai", "main.jsx"),
      "app/index.html": html,
      "app/main.js": reader["main.js"] + "\n" + addition["main.js"],
      "app/public/manifest.webmanifest": addition["public/manifest.webmanifest"],
      "app/vite.config.mjs": reader["vite.config.mjs"],
    },
  };
}
