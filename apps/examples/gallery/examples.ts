// Every example and its files, from the examples/ folder at build time. An example is
// examples/<nn>-<area>/<nn>-<slug>/ (README.md, "Layout"):
//   README.md  its title (the first "# " line) and what it shows
//   app/       the appOS app, a package of its own, packed into /apps/<slug>.wbn by its own build (scripts/build-apps.ts)
//   host/      optional: the page that embeds the app, a package of its own: src/host.tsx (a React component as default
//              export, or host.ts exporting mount(el)), and api/, its backend's routes at /api/<route> (gallery/server.ts)
//   prompt.md, trajectory.atif.json   optional: what the agent that built it was asked, and its run as ATIF
//              (scripts/trajectory.ts writes it from the agent's session log), for the Source tab
//   base.json  optional: the repository folder the agent started from, and its text of each file it changed
//              (scripts/base.ts), so its Code tab highlights exactly what the agent changed
// An example with host/ is a host and an app; without it, an app alone, which the gallery embeds with <AppOSApp src>.
import type { AtifTrajectoriesDocument } from "atif-ui/atif";
import type { ComponentType } from "react";
import { version as appVersion } from "../../../packages/appos/package.json";
import { version as hostVersion } from "../../../packages/appos-host/package.json";
import type { Base } from "../scripts/base.ts";
import { exampleFolders } from "../scripts/examples.ts";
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
  /** The 1-based lines this example is about in its text, highlighted (gallery/essentials.ts); none when it has none. */
  highlight?: (text: string) => number[];
}

/** One package of an example: its app, or its host page. */
export interface Codebase {
  /** Its folder in the example, the first part of each of its files' paths. */
  dir: "host" | "app";
  label: "Host" | "App";
  files: SourceFile[];
  /** The file its tab opens on: the first with highlighted lines, else the first. */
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
  /** The example's own host page; an app alone has none, and the gallery embeds it itself. */
  host?: () => Promise<HostModule>;
  /** The host's, if it has one, then the app's. */
  codebases: Codebase[];
  /** What the agent that built it was asked (prompt.md), when the example keeps it. */
  prompt?: () => Promise<string>;
  /** The agent's run that built it, as ATIF (trajectory.atif.json), when the example keeps it. */
  trajectory?: () => Promise<AtifTrajectoriesDocument>;
  /** What the agent started from (base.json), when it didn't start from nothing. */
  base?: Base;
}

const hosts = import.meta.glob<HostModule>("../examples/*/*/host/src/host.{tsx,ts}");
const readmes = import.meta.glob<string>(["../examples/*/README.md", "../examples/*/*/README.md"], {
  query: "?raw",
  import: "default",
  eager: true,
});
// What a fresh copy of each codebase holds: not what install and the builds write (its .gitignore lists them).
const sources = import.meta.glob<string>(
  [
    "../examples/*/*/{app,host}/**/*",
    "!**/node_modules/**",
    "!**/dist/**",
    "!**/public/apps/**",
    "!**/*.wbn",
    "!**/.next/**",
    "!**/next-env.d.ts",
    "!**/*.{png,jpg,webp}",
  ],
  { query: "?raw", import: "default" },
);
const images = import.meta.glob<string>(["../examples/*/*/{app,host}/**/*.{png,jpg,webp}", "!**/node_modules/**", "!**/dist/**"], {
  query: "?url",
  import: "default",
});
// Dotfiles take `exhaustive`, which `vite build` needs to see them.
const dotfiles = import.meta.glob<string>("../examples/*/*/{app,host}/.gitignore", {
  query: "?raw",
  import: "default",
  exhaustive: true,
});

const prompts = import.meta.glob<string>("../examples/*/*/prompt.md", { query: "?raw", import: "default" });
const trajectories = import.meta.glob<AtifTrajectoriesDocument>("../examples/*/*/trajectory.atif.json", { import: "default" });
const bases = import.meta.glob<Base>("../examples/*/*/base.json", { import: "default", eager: true });

const PREFIX = "../examples/";

/**
 * A package.json as a copy of the example has it: in this repo it takes appOS's packages from the workspace
 * ("workspace:*"), so the gallery runs main's; a copy takes them from npm, at main's versions.
 */
const published = (text: string) =>
  text.replace(/"(@assistant-ui\/appos(-host)?)": "workspace:\*"/g, (_, name: string, host?: string) => `"${name}": "^${host ? hostVersion : appVersion}"`);

/** The order of the phone's file picker: the code that embeds or is the app first, then the rest. */
function rank(path: string): number {
  if (/^host\/src\/host\.tsx?$/.test(path) || /^app\/(main\.tsx?|src\/app\/page\.tsx)$/.test(path)) return 0;
  if (path.startsWith("host/src/") || path.startsWith("app/src/")) return 1;
  if (path.startsWith("host/api/")) return 2;
  return 3;
}

/** A README's title (its first line, a "# " heading) and the rest up to its first "## " section (Notes, for its readers). */
function readme(text: string): { title: string; body: string } {
  const [first, ...rest] = text.split("\n");
  const end = rest.findIndex((l) => l.startsWith("## "));
  return { title: first.replace(/^#\s*/, ""), body: (end < 0 ? rest : rest.slice(0, end)).join("\n").trim() };
}

function build(): Example[] {
  const paths = Object.keys(readmes).map((k) => k.slice(PREFIX.length, -"/README.md".length));
  const all = Object.entries({ ...sources, ...dotfiles, ...images });
  return exampleFolders(paths).map(({ folder, slug }) => {
    const { title, body } = readme(readmes[`${PREFIX}${folder}/README.md`]);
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
            load: path.endsWith("package.json") ? () => load().then(published) : load,
            image: k in images,
            highlight: k in images ? undefined : highlight(path),
          };
        })
        .sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
      return { dir, label, files, main: files.find((f) => f.highlight) ?? files[0] };
    };
    const hostKey = Object.keys(hosts).find((k) => k.startsWith(`${PREFIX}${folder}/`));
    return {
      slug,
      folder,
      area: readme(readmes[`${PREFIX}${folder.split("/")[0]}/README.md`]).title,
      title,
      body,
      host: hostKey ? hosts[hostKey] : undefined,
      codebases: hostKey ? [codebase("host", "Host"), codebase("app", "App")] : [codebase("app", "App")],
      prompt: prompts[`${PREFIX}${folder}/prompt.md`],
      trajectory: trajectories[`${PREFIX}${folder}/trajectory.atif.json`],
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
