// Every example and its files, from the examples/ folder at build time. An example is
// examples/<nn>-<area>/<nn>-<slug>/ (README.md, "Layout"):
//   README.md  its title (the first "# " line) and what it shows
//   app/       the Alto app, a package of its own, packed into /apps/<slug>.wbn by its own build
//   host/      optional: the page that embeds the app, a package of its own: src/host.tsx (a React component as default
//              export, or host.ts exporting mount(el)), and api/, its backend's routes at /api/<route>
//   prompt.md, trajectory.json   optional: what the agent that built it was asked, and its run as a trajectory
//              (written from the agent's session log), for the Agent run tab
//   base.json  optional: the repository folder the agent started from, and its text of each file it changed,
//              so its Code tab highlights exactly what the agent changed
// An example with host/ is a site and an app; without it, an app alone, which the gallery embeds with <AltoApp src>.
import type { TrajectoryDocument } from "@assistant-ui/trajectory";
import type { ComponentType } from "react";
import { exampleHighlights, projectSteps, published } from "./published.ts";
import type { Base } from "../scripts/base.ts";
import { exampleFolders } from "../scripts/examples.ts";
import { readme } from "./doc-pages.ts";
import { ESSENTIALS, changedLines, essentialLines } from "./essentials.ts";

export interface HostModule {
  default?: ComponentType;
  /** A host without React: mounts into `el` and returns its cleanup. */
  mount?: (el: HTMLElement) => () => void;
}

export interface SourceFile {
  /** Relative to the example's folder: "host/src/host.tsx", "app/main.tsx". */
  path: string;
  /** Its text; for an image, its URL. */
  load: () => Promise<string>;
  image?: boolean;
  /** The 1-based lines this example is about in its text, highlighted; none when it has none. */
  highlight?: (text: string) => number[];
}

/** One package of an example: its app, or its site. */
export interface Codebase {
  /** Its folder in the example, the first part of each of its files' paths. */
  dir: "host" | "app";
  label: "Site" | "App";
  files: SourceFile[];
  /** Start with the same file the website uses to explain this example. */
  main: SourceFile;
}

export interface Example {
  slug: string;
  /** Relative to examples/: "01-packing/01-hello". */
  folder: string;
  /** Its feature area's title, from the area folder's README.md. */
  area: string;
  title: string;
  /** README.md after its title. */
  body: string;
  steps: string;
  /** The example's own site; an app alone has none, and the gallery embeds it itself. */
  host?: () => Promise<HostModule>;
  /** The site's, if it has one, then the app's. */
  codebases: Codebase[];
  /** What the agent that built it was asked (prompt.md), when the example keeps it. */
  prompt?: () => Promise<string>;
  /** The agent's run that built it, as a trajectory (trajectory.json), when the example keeps it. */
  trajectory?: () => Promise<TrajectoryDocument>;
  /** What the agent started from (base.json), when it didn't start from nothing. */
  base?: Base;
}

const hosts = import.meta.glob<HostModule>("../examples/*/*/host/src/host.{tsx,ts}");
const readmes = import.meta.glob<string>(["../examples/*/README.md", "../examples/*/*/README.md"], {
  query: "?raw",
  import: "default",
  eager: true,
});
// What the Code tab lists of each codebase: its files but what its .gitignore lists (what install and the builds write;
// the repo's .gitignore adds *.log) and package managers' lockfiles. import.meta.glob takes only literals, so images
// repeat the folders of the list.
const sources = import.meta.glob<string>(
  [
    "../examples/*/*/{app,host}/**/*",
    "!**/node_modules/**",
    "!**/dist/**",
    "!**/public/apps/**",
    "!**/.next/**",
    "!**/out/**",
    "!**/next-env.d.ts",
    "!**/*.tsbuildinfo",
    "!**/*.log",
    "!**/{pnpm-lock.{yaml,json},package-lock.json,yarn.lock,bun.lock{,b}}",
    "!**/*.{png,jpg,webp}",
  ],
  { query: "?raw", import: "default" },
);
// Until a package ships, the Code tab and download can use the same small adapter for npm.
const released = import.meta.glob<string>("../examples/*/*/published/{app,host}/**/*.{ts,tsx}", { query: "?raw", import: "default" });
const images = import.meta.glob<string>(
  [
    "../examples/*/*/{app,host}/**/*.{png,jpg,webp}",
    "!**/node_modules/**",
    "!**/dist/**",
    "!**/public/apps/**",
    "!**/.next/**",
    "!**/out/**",
  ],
  { query: "?url", import: "default" },
);
// Dotfiles take `exhaustive`, which `vite build` needs to see them.
const dotfiles = import.meta.glob<string>("../examples/*/*/{app,host}/.gitignore", {
  query: "?raw",
  import: "default",
  exhaustive: true,
});

const prompts = import.meta.glob<string>("../examples/*/*/prompt.md", { query: "?raw", import: "default" });
const trajectories = import.meta.glob<TrajectoryDocument>("../examples/*/*/trajectory.json", { import: "default" });
const bases = import.meta.glob<Base>("../examples/*/*/base.json", { import: "default", eager: true });

const PREFIX = "../examples/";

/** The order of the phone's file picker: the code that embeds or is the app first, then the rest. */
function rank(path: string): number {
  if (/^host\/src\/host\.tsx?$/.test(path) || /^app\/(main\.tsx?|src\/app\/page\.tsx)$/.test(path)) return 0;
  if (path.startsWith("host/src/") || path.startsWith("app/src/")) return 1;
  if (path.startsWith("host/api/")) return 2;
  return 3;
}


function build(): Example[] {
  const paths = Object.keys(readmes).map((k) => k.slice(PREFIX.length, -"/README.md".length));
  const all = Object.entries({ ...sources, ...dotfiles, ...images });
  return exampleFolders(paths).map(({ folder, slug }) => {
    const source = readmes[`${PREFIX}${folder}/README.md`];
    const { title, body } = readme(source);
    const base = bases[`${PREFIX}${folder}/base.json`];
    // With a base, the app's files it doesn't have are the agent's whole, and those it changed, the lines that differ.
    const highlight = (path: string): SourceFile["highlight"] => {
      if (!base) {
        const essentials = ESSENTIALS[folder]?.[path];
        return essentials && ((text) => essentialLines(text, essentials));
      }
      if (!path.startsWith("app/")) return undefined;
      const own = path.slice("app/".length);
      if (own in base.changed) return (text) => changedLines(base.changed[own], text);
      return base.unchanged.includes(own) ? undefined : (text) => text.replace(/\n$/, "").split("\n").map((_, i) => i + 1);
    };
    const codebase = (dir: Codebase["dir"], label: Codebase["label"]): Codebase => {
      const files = all
        .filter(([k]) => k.startsWith(`${PREFIX}${folder}/${dir}/`))
        .map(([k, load]) => {
          const path = k.slice(`${PREFIX}${folder}/`.length);
          return {
            path,
            load: path.endsWith("package.json") ? () => load().then(published) : (released[`${PREFIX}${folder}/published/${path}`] ?? load),
            image: k in images,
            highlight: k in images ? undefined : highlight(path),
          };
        })
        .sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
      const lesson = exampleHighlights(slug).find((path) => path.startsWith(`${dir}/`));
      const main = files.find((f) => f.path === lesson) ?? files.find((f) => f.highlight) ?? files[0];
      return { dir, label, files, main };
    };
    const hostKey = Object.keys(hosts).find((k) => k.startsWith(`${PREFIX}${folder}/`));
    return {
      slug,
      folder,
      area: readme(readmes[`${PREFIX}${folder.split("/")[0]}/README.md`]).title,
      title,
      body,
      steps: projectSteps(slug, !!hostKey, source),
      host: hostKey ? hosts[hostKey] : undefined,
      codebases: hostKey ? [codebase("host", "Site"), codebase("app", "App")] : [codebase("app", "App")],
      prompt: prompts[`${PREFIX}${folder}/prompt.md`],
      trajectory: trajectories[`${PREFIX}${folder}/trajectory.json`],
      base,
    };
  });
}

export const examples = build();

/**
 * Where a README link goes in the gallery: a file of the example opens in its Code tab ("app/main.tsx"), a file of
 * another example opens in that one's ("../../04-ai/01-ai/app/main.tsx"). Anything else (a URL, "#…") is left as written.
 */
export function linkHref(example: Example, href: string): string {
  if (/^([a-z]+:|#)/.test(href)) return href;
  const path = new URL(href, `https://x/${example.folder}/`).pathname.slice(1);
  const [area, folder, ...rest] = path.split("/");
  const target = examples.find((e) => e.folder === `${area}/${folder}`);
  return target ? `#/${target.slug}/${rest.join("/")}` : href;
}
