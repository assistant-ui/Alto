// Ship the same React file in the dashboard and each React app. A normal vendor
// split depends on the importing app's tree shaking, chunk names and entry points.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild-wasm";
import type { Plugin } from "vite";

const modules = new Map([
  ["react", "React"],
  ["react-dom", "DOM"],
  ["react/jsx-runtime", "JSX"],
  ["react-dom/client", "Client"],
]);
const prefix = "\0appos-react:";

async function bundleReact(root: string) {
  const contents = [...modules].map(([id, name]) => `export { default as ${name} } from "${id}";`).join("\n");
  const result = await build({
    stdin: { contents, resolveDir: root },
    bundle: true, write: false, format: "esm", target: "es2022", minify: true,
    legalComments: "inline", define: { "process.env.NODE_ENV": '"production"' },
  });
  return result.outputFiles[0];
}

// Keep default and named imports bound to the same React instance within the app.
function facade(root: string, specifier: string, path: string) {
  const names = Object.keys(createRequire(root + "/")(specifier))
    .filter((n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== "default" && n !== "__esModule");
  return `import { ${modules.get(specifier)} as api } from "${path}";
export default api;
export const { ${names.join(", ")} } = api;\n`;
}

/** Build from this app's own dependencies. A version change just gets a different hash. */
export function reactRuntime(): Plugin {
  let root: string;
  let bytes: Uint8Array;
  let path: string;
  let integrity: string;
  let used = false;
  return {
    name: "appos-react-runtime",
    apply: "build",
    enforce: "pre",
    async config(config) {
      root = resolve(config.root ?? ".");
      bytes = (await bundleReact(root)).contents;
      const digest = createHash("sha256").update(bytes).digest();
      const sha256 = digest.toString("hex");
      integrity = `sha256-${digest.toString("base64")}`;
      path = `/assets/appos-react-${sha256}.js`;
      return { define: { "import.meta.env.APPOS_REACT": JSON.stringify({ path, sha256, length: bytes.length }) } };
    },
    resolveId(id) {
      if (modules.has(id)) return prefix + id;
      // Only external to the main chunk. The file lives in this very bundle.
      if (id === path) return { id, external: "absolute" };
    },
    load(id) {
      if (!id.startsWith(prefix)) return;
      used = true;
      return facade(root, id.slice(prefix.length), path);
    },
    generateBundle() {
      if (used) this.emitFile({ type: "asset", fileName: path.slice(1), source: bytes });
    },
    transformIndexHtml() {
      if (used) return [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: "", href: path, integrity }, injectTo: "head" }];
    },
  };
}

/** A new project gets its own copy of the dashboard runtime. Only a dev server has to inline one. */
export function reactTemplate(): Plugin {
  const id = "virtual:react-template";
  let root: string;
  let dev: boolean;
  return {
    name: "appos-react-template",
    configResolved(config) {
      root = config.root;
      dev = config.command === "serve";
    },
    resolveId: (source) => source === id ? "\0" + id : undefined,
    async load(source) {
      if (source !== "\0" + id) return;
      const files = {
        "react.js": facade(root, "react", "./runtime.js"),
        "react-dom-client.js": facade(root, "react-dom/client", "./runtime.js"),
        "runtime.js": dev ? (await bundleReact(root)).text : undefined,
      };
      return `export default ${JSON.stringify(files)};`;
    },
  };
}
