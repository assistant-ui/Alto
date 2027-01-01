// Home in the page of a first visit. dist/first-home.html is index.html with Home already in it, as the shell's own
// components draw it (workers/dashboard/src/first-home.tsx); the Worker answers a browser with it that has no sign-in
// (the Worker's firstHome). Every build draws it, so nobody keeps a copy of anything: Home in each look,
// and the rules it uses of the shell's own stylesheet. The whole stylesheet comes after it, so on a slow line
// Home shows some seconds before the shell's scripts and styles are here. Over it is Welcome,
// opened right after Home is drawn, so the first picture has both.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompressSync } from "node:zlib";
import postcss, { type AtRule } from "postcss";
import { scriptHash } from "../../workers/dashboard/csp.ts";
import { build, type Plugin, type Rolldown } from "vite";
import { read, reads } from "./reads.ts";

const LOOKS = [
  { name: "phone", width: 390 },
  { name: "desk", width: 1440 },
];
type Drawn = { html: string; script: string; welcome: string; welcomeScript: string };

/** The shell's modules for Node: what a store gives a component is what it gives the server, and an open popup is nowhere. */
const forNode: Plugin = {
  name: "alto-first-home-node",
  enforce: "pre",
  resolveId(id, from) {
    if (from?.startsWith("\0first-home:")) return;
    if (id === "react" && from && !from.includes("node_modules")) return "\0first-home:react";
    if (id === "react-dom" && !from?.includes("/react-dom/")) return "\0first-home:react-dom";
  },
  // Nothing loaded later is in the first picture.
  resolveDynamicImport: () => ({ id: "node:never", external: true }),
  load(id) {
    if (id === "\0first-home:react") return `import React from "react"; export * from "react"; export default React; export const useSyncExternalStore = (listen, now, first) => React.useSyncExternalStore(listen, now, first ?? now);`;
    if (id === "\0first-home:react-dom") return `import ReactDOM from "react-dom"; export * from "react-dom"; export const createPortal = () => null; export default { ...ReactDOM, createPortal };`;
    if (/\.css$/.test(id)) return "";
  },
};

/**
 * The rules of `css` that `html` can use: those of every selector whose classes, ids and attributes it has. One it only
 * may use stays: a rule too many costs some bytes, one too few a different picture.
 */
export function rulesFor(css: string, html: string): string {
  const plain = html.replace(/&(?:amp|gt|lt|quot|#x27);/g, (c) => ({ "&amp;": "&", "&gt;": ">", "&lt;": "<", "&quot;": '"', "&#x27;": "'" })[c]!);
  const classes = new Set([...plain.matchAll(/ class="((?:[^"\\]|\\.)*?)"(?=[ >])/g)].flatMap((m) => m[1]!.split(/\s+/)));
  const tags = new Set([...html.matchAll(/<([a-z][\w-]*)/gi)].map((m) => m[1]!.toLowerCase()).concat("html", "body"));
  /** A selector without what is in its brackets of :not(), :is(), :where() and :has(): that may be missing. */
  const outer = (selector: string) => {
    let [out, depth] = ["", 0];
    for (let i = 0; i < selector.length; i++) {
      const c = selector[i]!;
      if (c === "\\") {
        if (!depth) out += c + selector[i + 1];
        i++;
      } else if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (!depth) out += c;
    }
    return out;
  };
  const used = (selector: string) => {
    const s = outer(selector);
    if (/:(?:hover|active|focus|focus-visible|focus-within|checked|open|popover-open|modal)\b|::(?:selection|placeholder|file-selector-button|-webkit-(?!scrollbar))/.test(s.replace(/\\./g, ""))) return false;
    for (const [, name] of s.matchAll(/\.((?:\\[0-9a-f]{1,6}\s?|\\.|[\w-]|[^\x00-\x7f])+)/gi))
      if (!classes.has(name!.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/\\(.)/g, "$1"))) return false;
    // A selector of tags alone (a reset's) goes when none of them is there.
    return !/^[a-z][\w-]*$/i.test(s.trim()) || tags.has(s.trim().toLowerCase());
  };
  const root = postcss.parse(css);
  const inKeyframes = (node: { parent?: unknown }) => /keyframes$/.test((node.parent as AtRule | undefined)?.name ?? "");
  root.walkComments((c) => void c.remove());
  root.walkRules((rule) => {
    if (inKeyframes(rule) || rule.parent?.type === "rule") return;
    const kept = rule.selectors.filter(used);
    if (kept.length) rule.selectors = kept;
    else rule.remove();
  });
  root.walkAtRules("font-face", (at) => void at.remove());
  // What nothing left names: a variable, its @property, an animation. Each may have been the last to name another.
  for (let before = -1, text = ""; before !== text.length; ) {
    before = text.length;
    text = root.toString() + plain;
    root.walkDecls(/^--/, (d) => void (text.includes(`(${d.prop}`) || d.remove()));
    root.walkAtRules("property", (at) => void (text.includes(`(${at.params}`) || at.remove()));
    root.walkAtRules(/keyframes$/, (at) => void (new RegExp(`animation[^;}]*[:\\s]${at.params}\\b`).test(text) || at.remove()));
    root.walkRules((rule) => void (rule.nodes.length || rule.remove()));
    root.walkAtRules((at) => void (at.nodes?.length === 0 && at.remove()));
    text = root.toString() + plain;
  }
  return root.toString();
}

/** A press shows on what was pressed until the shell opens it; the shell itself stays out of the way until it takes over. */
const OWN_CSS = `#first{position:fixed;inset:0;z-index:1}#first [aria-busy]{opacity:.5}#first~#root{visibility:hidden}`;
/** Welcome where no script runs: its words and Sign in, which are plain HTML. */
const NO_SCRIPT = `<noscript><style>#welcome{display:flex;flex-direction:column;position:fixed;inset:0;margin:auto;height:fit-content;padding:0}#welcome :is([type=submit],[data-close]){display:none}</style></noscript>`;
export function firstHome(): Plugin {
  let root = "";
  let define: Record<string, unknown> = {};
  /** Home drawn in each look: begun as the build starts, since it needs none of its output, and taken up when the bundle is there. */
  let drawing: Promise<Drawn[]> | undefined;
  async function drawAll(): Promise<Drawn[]> {
    const dir = mkdtempSync(join(tmpdir(), "alto-first-home-"));
    try {
      await build({
        configFile: false,
        root,
        logLevel: "error",
        define: { ...define, "import.meta.env.ALTO_FIRST_HOME": "true", "process.env.NODE_ENV": '"production"' },
        plugins: [forNode, reads()],
        ssr: { noExternal: true },
        build: { ssr: "src/first-home.tsx", outDir: dir, minify: false, copyPublicDir: false, rolldownOptions: { output: { codeSplitting: false } } },
      });
      read(join(import.meta.dirname, "first-home-draw.mjs"));
      const draw = async (look: (typeof LOOKS)[number]): Promise<Drawn> => {
        const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, "first-home-draw.mjs"), join(dir, "first-home.js"), String(look.width), "light"], { maxBuffer: 1 << 26 });
        return JSON.parse(stdout) as Drawn;
      };
      return await Promise.all(LOOKS.map(draw));
    } finally {
      rmSync(dir, { recursive: true });
    }
  }
  return {
    name: "alto-first-home",
    apply: "build",
    configResolved(config) {
      ({ root, define = {} } = config);
    },
    buildStart() {
      drawing = drawAll();
      // Its failure is said where it is awaited.
      drawing.catch(() => {});
    },
    generateBundle: {
      // After Vite's own plugins have added index.html to the bundle.
      order: "post",
      async handler(_options, bundle) {
        const text = (file: Rolldown.OutputAsset | Rolldown.OutputChunk | undefined) => (file?.type === "asset" ? Buffer.from(file.source).toString() : undefined);
        const shell = bundle["index.html"];
        const index = text(shell);
        // Vite can split the shell's styles across several chunks. Keep their cascade order both times.
        const sheet = /<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/g;
        const links = [...(index ?? "").matchAll(sheet)];
        const css = links.map((link) => text(bundle[link[1]!]));
        if (shell?.type !== "asset" || !index || !links.length || css.some((part) => !part)) throw new Error("first-home: missing stylesheet for index.html");
        const drawn = await drawing!;
        const { script, welcome, welcomeScript } = drawn[0]!;
        // What a part that loads later leaves in its place is for a server that goes on: nothing here does.
        const pages = drawn.map((d) => d.html.replace(/<template\b[^>]*><\/template>|<!--.*?-->/g, ""));
        const rules = rulesFor(css.join("\n"), welcome + pages.join("")) + OWN_CSS;
        // Keep the integrity checked React preload ahead of the inline stylesheet.
        const page = index
          .replace(sheet, "")
          .replace("</head>", () => `<style>${rules}</style></head>`)
          .replace('<div id="root"></div>', () => `${pages.map((html, i) => `<template data-first="${LOOKS[i]!.name}">${html}</template>`).join("")}<div id="root"></div><script data-first-home>${script}</script>${welcome}${NO_SCRIPT}<script data-first-home>${welcomeScript}</script>${links.map((link) => link[0]).join("")}`);
        if (!page.includes("data-first-home") || !page.includes("</head>")) throw new Error("first-home: index.html needs a head and root");
        // The Worker can read the hashes with the shell's preloads without fetching the uncompressed Home.
        const hashes = (await Promise.all([script, welcomeScript].map(scriptHash))).join(" ");
        shell.source = index.replace("</head>", `<meta name="first-home-scripts" content="${hashes}"></head>`);
        this.emitFile({ type: "asset", fileName: "first-home.html", source: page });
        // The Worker answers with it compressed: our pages say no-transform, so Cloudflare compresses none of them.
        this.emitFile({ type: "asset", fileName: "first-home.html.br", source: brotliCompressSync(page) });
      },
    },
  };
}
