// The script a sandbox's React files run on, in their frame (reactPage writes both into it; sandboxPackages builds
// this one, with the packages inside). It is no part of the app's own page. Each file is a function in `sandbox.files`,
// as CommonJS, called when it is first imported; `sandbox.run` shows the app file's component. What goes wrong is said
// on the page, as nobody has the frame's console open.
import { createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { fromTable } from "alto-ui/from-table";

type Exports = Record<string, unknown>;
type Made = { exports: Exports };
type File = (require: (id: string) => unknown, module: Made, exports: Exports) => void;
declare global {
  var sandbox: { files: Record<string, File>; run: (app: string, icons: Exports) => void };
}

/** A path written in `from`, as the file it names: with its ending left out, or a folder's index. "@/" is src/, or the top where there is none. */
function find(files: Record<string, File>, from: string, id: string): string | undefined {
  const parts = id.startsWith(".") ? from.split("/").slice(0, -1) : [];
  for (const part of id.replace(/^@\//, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const path = parts.join("/");
  return (id.startsWith("@/") ? [`src/${path}`, path] : [path])
    .flatMap((p) => [p, ...["tsx", "ts", "jsx", "js", "json"].flatMap((end) => [`${p}.${end}`, `${p}/index.${end}`])])
    .find((p) => Object.hasOwn(files, p));
}

export function start(given: Record<string, object>) {
  // A package's default is itself where it has none of its own, as a bundler reads one.
  const packages: Record<string, Exports> = Object.fromEntries(Object.entries(given).map(([id, m]) => [id, { default: m, ...m, __esModule: true }]));
  const files: Record<string, File> = {};
  const made = new Map<string, Made>();
  let failed = false;
  const fail = (error: unknown) => {
    // The first is the cause; what React says after it is about the same.
    if (failed) return;
    failed = true;
    const said = document.createElement("pre");
    said.className = "sandbox-error";
    said.textContent = error instanceof Error ? error.message : String(error);
    document.body.replaceChildren(said);
  };
  // A browser says "ResizeObserver loop completed with undelivered notifications" where a size settles a frame later: nothing went wrong.
  addEventListener("error", (e) => e.message.startsWith("ResizeObserver loop") || fail(e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => fail(e.reason));

  const load = (from: string, id: string): unknown => {
    if (/\.css$/.test(id)) return {};
    if (!/^(\.|\/|@\/)/.test(id)) {
      const found = fromTable(packages, id);
      if (found) return found;
      throw new Error(`${from} imports ${id}, which a sandbox doesn't have. It has react, react-dom, @ui-sdk/react and @hugeicons.`);
    }
    const path = find(files, from, id);
    if (!path) throw new Error(`${from} imports ${id}, and there is no such file here.`);
    let module = made.get(path);
    if (!module) {
      made.set(path, (module = { exports: {} }));
      files[path]!((next) => load(path, next), module, module.exports);
    }
    return module.exports;
  };

  globalThis.sandbox = {
    files,
    run(app, icons) {
      if (failed) return;
      packages["@hugeicons/core-free-icons"] = { ...icons, __esModule: true };
      try {
        const all = load("", `/${app}`) as Exports;
        const App = (all.default ?? all.App) as ComponentType | undefined;
        const root = document.getElementById("root")!;
        // How high it is, for a card that is as high (example.tsx): said to the app's page, two frames up.
        new ResizeObserver(() => parent.parent.postMessage({ sandboxHeight: root.offsetHeight + 48 }, "*")).observe(root);
        if (!App) throw new Error(`${app} exports nothing to show. Give it a default export: export default function App() { … }`);
        createRoot(root, { onUncaughtError: fail }).render(createElement(App));
      } catch (e) {
        fail(e);
      }
    },
  };
}
