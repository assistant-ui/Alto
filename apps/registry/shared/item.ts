// What a team's component is: what may be in one, and the shadcn item it installs as. Read by the host and the page.
import { pathProblem, SANDBOX, type SandboxFile } from "../../shared/sandbox/files";

export type { SandboxFile };
/** A component as people write it. Its files are the code; one named example.tsx is what shows it, and isn't installed. */
export type Draft = { title: string; about: string; files: SandboxFile[] };
/** A component of the file. `name` is what it installs as, and stays when its title changes. `version` goes up by one with each save, and starts above any that an earlier one of its name had. */
export type Component = Draft & { id: string; name: string; version: number };

/** The most components a file holds, the most characters of code in one and in all, and how long its words are. */
export const MAX = { components: 200, code: 100_000, all: 2_000_000, title: 60, about: 500 };
export const EXAMPLE = "example.tsx";
export const sizeOf = (files: readonly SandboxFile[]) => files.reduce((sum, f) => sum + f.text.length, 0);

/** What may stand before its svg: comments also after the DOCTYPE (Graphviz), which may have names of its own in brackets (Illustrator). */
const SVG = /^\s*(<\?xml[^>]*>\s*)?(<!--(?:(?!-->)[\s\S])*-->\s*)*(<!DOCTYPE[^>[]*(\[[^\]]*\]\s*)?>\s*(<!--(?:(?!-->)[\s\S])*-->\s*)*)?<svg[\s>]/i;
/** The picture a component is, where all it has is one SVG: an icon. It is shown as it is, with nothing to run. */
export const svgOf = (files: readonly SandboxFile[]): string | undefined => (files.length === 1 && SVG.test(files[0]!.text) ? files[0]!.text : undefined);

const line = (value: unknown, most: number, what: string): string => {
  if (typeof value !== "string") throw new Error(`Send ${what} as text.`);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length > most) throw new Error(`${what[0]!.toUpperCase()}${what.slice(1)} is at most ${most} characters.`);
  return text;
};

/** What was sent as a component, checked. Throws, in words for whoever wrote it. */
export function draftOf(given: unknown): Draft {
  const { title, about = "", files } = (given ?? {}) as Record<string, unknown>;
  const named = line(title, MAX.title, "the name");
  if (!named) throw new Error("Give the component a name.");
  if (!Array.isArray(files) || !files.every((f) => typeof f?.path === "string" && typeof f?.text === "string")) throw new Error("Send its files as a list of { path, text }.");
  if (files.length > SANDBOX.files) throw new Error(`A component has at most ${SANDBOX.files} files.`);
  const made = files.map(({ path, text }: SandboxFile) => ({ path, text }));
  for (const [i, f] of made.entries()) {
    const problem = pathProblem(f.path);
    if (problem) throw new Error(problem);
    if (made.findIndex((other) => other.path === f.path) !== i) throw new Error(`There are two files at ${f.path}.`);
  }
  if (!made.some((f) => f.path !== EXAMPLE && f.text.trim())) throw new Error("Add the component's code first.");
  // An SVG pasted over the file a new component starts with.
  if (svgOf(made)) made[0]!.path = made[0]!.path.replace(/(\.\w+)?$/, ".svg").replace(/^component\.svg$/, "icon.svg");
  if (sizeOf(made) > MAX.code) throw new Error(`A component's code is at most ${MAX.code.toLocaleString("en-US")} characters.`);
  return { title: named, about: line(about, MAX.about, "the note"), files: made };
}

/** The name a title installs as: its words in lowercase with dashes, and a number where that is taken. */
export function nameFor(title: string, taken: readonly string[]): string {
  const name = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || "component";
  // registry.json is the list of them all in a registry.
  for (let i = name === "registry" ? 2 : 1; ; i++) if (!taken.includes(i === 1 ? name : `${name}-${i}`)) return i === 1 ? name : `${name}-${i}`;
}

/** What a file of code imports, as written. */
const importsOf = ({ path, text }: SandboxFile): string[] =>
  /\.[jt]sx?$/.test(path) ? [...text.matchAll(/^[ \t]*(?:import|export)\b(?:[^"';]*?\bfrom\b)?\s*["']([^"']+)["']/gm)].map(([, id]) => id!) : [];

/** The npm packages code imports, by name. React is the project's own. */
export function packagesOf(files: readonly SandboxFile[]): string[] {
  const found = new Set<string>();
  for (const id of files.flatMap(importsOf)) {
    const name = /^(@[a-z0-9-][\w.-]*\/[\w.-]+|[a-z0-9][\w.-]*)(\/|$)/.exec(id)?.[1];
    if (name && name !== "react" && name !== "react-dom") found.add(name);
  }
  return [...found].sort();
}

/** What a component imports by a relative path that none of the files it installs is at. A path out of its folder is the project's own. */
function lostIn(files: readonly SandboxFile[]): string[] {
  const own = files.filter((f) => f.path !== EXAMPLE);
  const there = new Set(own.flatMap(({ path }) => {
    const bare = path.replace(/(\.d)?\.([jt]sx?|json)$/, "");
    return [path, bare, bare.replace(/(^|\/)index$/, "")];
  }));
  return own.flatMap((file) =>
    importsOf(file)
      .filter((id) => {
        const at = id.startsWith(".") && /^\/own\/(.*?)(\.jsx?|\/)?$/.exec(new URL(id, `file:///own/${file.path}`).pathname);
        return at && !there.has(at[1]!) && !there.has(at[1]! + (at[2] ?? ""));
      })
      .map((id) => `${id} (in ${file.path})`),
  );
}

export function lostNote(files: readonly SandboxFile[]): string | undefined {
  const lost = lostIn(files);
  return lost.length ? `Not among its files: ${lost.join(", ")}. Add what it imports or take the import out: where it is installed, it may not build.` : undefined;
}

/** The component as shadcn's command reads it: its files land together in components/<name>. */
export function itemOf({ name, title, about, files }: Component) {
  const own = files.filter((f) => f.path !== EXAMPLE);
  return {
    $schema: "https://ui.shadcn.com/schema/registry-item.json",
    name,
    type: "registry:block",
    title,
    ...(about && { description: about }),
    dependencies: packagesOf(own),
    files: own.map(({ path, text }) => ({ path, type: "registry:file", target: `@components/${name}/${path}`, content: text })),
  };
}
