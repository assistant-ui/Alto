// A sandbox whose files are a React app: made here into the one page its frame can show. The app is App.tsx (or .jsx, at
// the top or in src/), whose default export is what shows; it imports the other files by their paths, and react,
// react-dom, @ui-sdk/react and @hugeicons. Every stylesheet among the files is on the page, imported or not.
//
// TypeScript and JSX are taken out by Sucrase, a file at a time, in this page: that only rewrites text, so nothing of
// theirs runs outside the frame. What they run on is loaded when one is first made.
import type { SandboxFile } from "./files";

/** The file whose component is shown; undefined where the files are no React app. */
export const appOf = (files: SandboxFile[]): SandboxFile | undefined => ["App.tsx", "App.jsx", "src/App.tsx", "src/App.jsx"].map((path) => files.find((f) => f.path === path)).find(Boolean);

const BASE = `<style>
body { box-sizing: border-box; min-height: 100vh; margin: 0; padding: 24px; font: 14px/20px system-ui, sans-serif; }
.sandbox-said { display: grid; place-content: center; min-height: calc(100vh - 48px); margin: 0; text-align: center; opacity: 0.6; }
.sandbox-error { margin: 0; color: light-dark(#b42318, #ff9b8f); font: 12.5px/20px ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>`;
const safe = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** What shows until it runs: with no script there is nothing of a React app to see. */
export const waiting = (app: SandboxFile) => `${BASE}<p class="sandbox-said">Press Run to see ${safe(app.path)}</p>`;

/** Asked for once, and again only after it failed. */
const once = <T>(ask: () => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () =>
    (got ??= ask().catch(() => {
      got = undefined;
      throw new Error("React couldn't be loaded.");
    }));
};
const ours = async (path: string) => {
  const answer = await fetch(path);
  if (!answer.ok) throw new Error(answer.statusText);
  return answer;
};
const packages = once(async () => (await ours("/sandbox-packages.js")).text());
const icons = once(async () => (await ours("/sandbox-icons.json")).json() as Promise<{ icons: unknown[]; names: Record<string, number> }>);
const sucrase = once(() => import("sucrase"));

/** A script's text inside its element: nothing in it may end the element. Both are the same to JavaScript in a string, a pattern or a template. */
const inline = (script: string) => `<script>${script.replace(/<(?=\/script|!--)/gi, "\\x3C")}</script>`;

/** What a file exports, by name, each with the import that brings it. */
function exportsOf({ path, text }: SandboxFile): Map<string, string> {
  const found = new Map<string, string>();
  const from = `from ${JSON.stringify(`/${path}`)}`;
  for (const [, name] of text.matchAll(/^\s*export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)) found.set(name!, `import { ${name} } ${from};`);
  for (const [, names] of text.matchAll(/^\s*export\s*\{([^}]*)\}/gm))
    for (const [, name] of names!.matchAll(/(?:^|,)\s*(?!type\s)(?:[\w$]+\s+as\s+)?([\w$]+)\s*(?=,|$)/g)) if (name !== "default") found.set(name!, `import { ${name} } ${from};`);
  const own = /^\s*export\s+default\s+(?:(?:async\s+)?(?:function|class)\s+)?([A-Za-z_$][\w$]*)/m.exec(text)?.[1];
  if (own && !["function", "class", "async"].includes(own)) found.set(own, `import ${own} ${from};`);
  return found;
}
const isCode = (path: string) => /\.[jt]sx?$/.test(path);
/** The components among the files, each with the file it is in: what an example can show. */
export const componentsOf = (files: SandboxFile[]): { name: string; path: string }[] =>
  files.filter((f) => /\.[jt]sx$/.test(f.path)).flatMap((f) => [...exportsOf(f).keys()].filter((name) => /^[A-Z].*[a-z]/.test(name) && f !== appOf(files)).map((name) => ({ name, path: f.path })));

/** What an example is among the page's files: no path of theirs, which have no spaces. */
const EXAMPLE = "This example.tsx";
/**
 * An example of a sandbox page (example.tsx) as a page that runs: JSX that uses what the files export, by name, or a
 * whole module with a default export of its own.
 */
export function examplePage(files: SandboxFile[], text: string, look = ""): Promise<string> {
  let code = text;
  if (!/^\s*export\s+default\b/m.test(text)) {
    const all = new Map(files.filter((f) => isCode(f.path)).flatMap((f) => [...exportsOf(f)]));
    const words = new Set(text.match(/[A-Za-z_$][\w$]*/g));
    if (!all.has("HugeiconsIcon")) all.set("HugeiconsIcon", 'import { HugeiconsIcon } from "@hugeicons/react";');
    const icons = [...words].filter((word) => /^[A-Z]\w*Icon$/.test(word) && !all.has(word));
    // On the example's own first line, so an error's line is the one the person sees.
    code = `${[...words].map((word) => all.get(word) ?? "").join("")}${icons.length ? `import { ${icons.join(", ")} } from "@hugeicons/core-free-icons";` : ""}export default () => <>${text.trimEnd().replace(/;$/, "")}</>;`;
  }
  const example = { path: EXAMPLE, text: code };
  return reactPage([...files, example], example, MIDDLE + look, look);
}
/** An example stands in the middle of its card, on the card's own ground (the kit's --surface), which is as high as it is. */
const MIDDLE = `<style>html { background: light-dark(#ffffff, #262626); } body { min-height: 0; } #root { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 12px; } #root > * { max-width: 100%; }</style>`;

/** The files as a page that runs, or one that says which file couldn't be read, and where. `look`: styles before the files' own; `wrong`: those of a page that only says so. */
export async function reactPage(files: SandboxFile[], app: SandboxFile, look = "", wrong = ""): Promise<string> {
  const [{ transform }, runs] = await Promise.all([sucrase(), packages()]);
  const scripts: string[] = [];
  for (const { path, text } of files) {
    const json = path.endsWith(".json");
    if (!json && !isCode(path)) continue;
    try {
      const code = json
        ? `module.exports = ${JSON.stringify(JSON.parse(text))};`
        : transform(text, { filePath: path, transforms: [...(/x$/.test(path) || path.endsWith(".js") ? (["jsx"] as const) : []), ...(/\.tsx?$/.test(path) ? (["typescript"] as const) : []), "imports"], jsxRuntime: "automatic", production: true }).code;
      scripts.push(inline(`sandbox.files[${JSON.stringify(path)}] = function (require, module, exports) {${code}\n};`));
    } catch (e) {
      const said = e instanceof Error ? e.message : String(e);
      return `${BASE}${wrong}<pre class="sandbox-error">${safe(said.includes(path) ? said : `${path}: ${said}`)}</pre>`;
    }
  }
  const named: Record<string, unknown> = {};
  if (files.some((f) => f.text.includes("@hugeicons/core-free-icons"))) {
    const all = await icons();
    for (const word of new Set(files.flatMap((f) => f.text.match(/\w+Icon\b/g) ?? []))) if (Object.hasOwn(all.names, word)) named[word] = all.icons[all.names[word]!];
  }
  const styles = files.filter((f) => f.path.endsWith(".css")).map((f) => `<style>${f.text.replace(/<(?=\/style)/gi, "\\3C ")}</style>`);
  return [BASE, look, ...styles, `<div id="root"></div>`, inline(runs), ...scripts, inline(`sandbox.run(${JSON.stringify(app.path)}, ${JSON.stringify(named)});`)].join("\n");
}
