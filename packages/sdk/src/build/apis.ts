// The Alto APIs an app's code calls, as the build tools see them (alto() for Vite, the Next.js adapter), for its manifest's
// alto.apis (APIS): Alto refuses a call to an API the manifest doesn't
// list. The build adds what it finds and says what it added; a call it can't see (through a package it doesn't read,
// or a name it doesn't know) fails in Alto with "not-declared", naming the entry to add. Node only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { APIS, type Api } from "../../../app-bundle/src/swbn/manifest.ts";
import { AI_GATEWAY_HOST } from "../../../protocol/src/ai-gateway.ts";
import { refuseOldKey } from "./default-manifest.ts";

type Client = typeof import("../index.ts").alto;

/** Each group lists exactly the calls on the page. The build reads the names without loading the browser SDK. */
const calls = {
  files: {
    open: true,
    links: true,
    list: true,
    recent: true,
    create: true,
    all: true,
    openInApp: true,
    closeOpenWeb: true,
    rename: true,
    move: true,
    delete: true,
    share: true,
    fork: true,
    trash: true,
    restore: true,
    newFile: true,
    emptyTrash: true,
    addToHome: true,
    folders: true,
  },
  agents: { start: true, watchConversation: true, send: true, interrupt: true, canStart: true, attach: true, list: true, detach: true, end: true, watch: true, show: true },
  drafts: { create: true, read: true, write: true, open: true, logs: true },
} satisfies { [K in "files" | "agents" | "drafts"]: Record<keyof Client[K], true> };

/** env.alto.notify in a LiveWorker's code, as written or minified (`e.alto.notify(`). */
const NOTIFY = /\balto\s*\.\s*notify\s*\(/;
/** env.alto.files.fetch in a LiveWorker's code, as written or minified. alto.files on the page has no fetch. */
const FILE_FETCH = /\balto\s*\.\s*files\s*\.\s*fetch\s*\(/;

type Use = [Api, RegExp, string];

/** Each API, the calls that use it, and how the build names them. */
const USES: Use[] = [
  ["ai", /\bLanguageModel\b|\baiCall\s*\(/, "alto.LanguageModel"],
  ["microphone", /\bvoice\s*\.\s*transcribe\b/, "alto.voice"],
  [
    "files",
    new RegExp(`\\balto\\s*\\.\\s*files\\s*\\.\\s*(?:${Object.keys(calls.files).join("|")})\\b|\\b(?:newLiveFile|openLiveFile|shareFile)\\s*\\(`),
    "alto.files",
  ],
  ["install", /\balto\s*\.\s*install\s*\(/, "alto.install"],
  ["agents", new RegExp(`\\balto\\s*\\.\\s*agents\\s*\\.\\s*(?:${Object.keys(calls.agents).join("|")})\\b`), "alto.agents"],
  ["drafts", new RegExp(`\\balto\\s*\\.\\s*drafts\\s*\\.\\s*(?:${Object.keys(calls.drafts).join("|")})\\b`), "alto.drafts"],
  ["sign-in", /\.\s*oauth\s*\(/, "liveWorker.oauth"],
  // A LiveWorker's notices, pushed once the person allows the app (the build reads its built module too: declare).
  ["notifications", NOTIFY, "env.alto.notify"],
  // A LiveWorker's call to another file of its app (the build reads its built module too: declare).
  ["file-fetch", FILE_FETCH, "env.alto.files.fetch"],
];

/**
 * A model call in the app's server (alto.server), read in its built module, dependencies inside: the AI SDK's
 * gateway provider (model strings, @ai-sdk/gateway, the "ai" package) names its host, where Alto answers it. Not
 * AI_GATEWAY_API_KEY: the Next.js server runtime sets it in every server.
 */
const SERVER_AI = new RegExp(`${AI_GATEWAY_HOST.replace(/\./g, "\\.")}|\\bLanguageModel\\b|\\baiCall\\s*\\(`);

const SERVER_USES: Use[] = [["ai", SERVER_AI, "a model call in the app's server"]];
const ACTOR_USES: Use[] = [
  ["notifications", NOTIFY, "env.alto.notify in its LiveWorker"],
  ["file-fetch", FILE_FETCH, "env.alto.files.fetch in its LiveWorker"],
];

/**
 * This package's own folder: its code names every API, and isn't the app's. Not `new URL("..", import.meta.url)`:
 * Vite's library build inlines that as a data: URL, which fileURLToPath rejects. In Alto's repo, where apps import
 * source, @alto-os/shell (a site that embeds apps imports it) and the shell's library both packages import from are
 * Alto's own too. Installed, NOT_APP's node_modules paths say the same, also for the names these packages had before.
 */
const OWN = join(dirname(fileURLToPath(import.meta.url)), "../../");
const OWN_IN_REPO = [OWN, join(OWN, "../shell/"), join(OWN, "../../workers/dashboard/src/")];
const NOT_APP = /[\\/]node_modules[\\/](?:@assistant-ui[\\/]appos(?:-host)?|@alto-os[\\/](?:sdk|shell|host))[\\/]/;

/** A module that runs: JavaScript or TypeScript, or a framework's single-file component. */
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;

/**
 * A module's code without its comments, by a parser the build has: a comment that names an API calls nothing. The code
 * as it is when the parser can't read it (a .vue file, say), so that no call is missed.
 */
export type Uncommented = (code: string, file: string) => string | Promise<string>;

/** Plain JavaScript can contain JSX. In TypeScript the same syntax can be a type assertion. */
export function scriptLanguage(file: string) {
  const [path, query = ""] = file.split("?");
  const ext = /\.([cm]?[jt]sx?)$/.exec(path!)?.[1] ?? /\.([cm]?[jt]sx?)$/.exec(query)?.[1];
  if (ext) return ext.endsWith("tsx") ? "tsx" : ext.includes("t") ? "ts" : "jsx";
}

/** The APIs an app's code uses, each with where it was first seen. */
export class ApiUses {
  readonly found = new Map<Api, { call: string; file: string }>();
  readonly root: string;
  readonly uncommented: Uncommented;

  /** `root`: what the files it names are relative to. */
  constructor(root: string, uncommented: Uncommented) {
    this.root = root;
    this.uncommented = uncommented;
  }

  /**
   * Reads one module of the app (`file`, absolute). Skips this package's own, anything not a file, a file taken as
   * text (Vite's `?raw`), and any module that isn't script (JSON, Markdown, CSS: a transcript or doc that names an API
   * doesn't call it). An inline <script>'s module (index.html?html-proxy&index=0.js) is script.
   */
  async scan(code: string, file: string): Promise<void> {
    if (/\?(?:.*&)?raw\b/.test(file) || !(SCRIPT.test(file) || SCRIPT.test(file.split("?")[0]))) return;
    if (file.startsWith("\0") || !isAbsolute(file) || OWN_IN_REPO.some((dir) => file.startsWith(dir)) || NOT_APP.test(file)) return;
    await this.#note(USES, code, file, relative(this.root, file.split("?")[0]));
  }

  /** Notes which of `among` the code of `file`, called `name` to the developer, calls: in its code alone, never in a comment. */
  async #note(among: Use[], code: string, file: string, name: string): Promise<void> {
    const uses = (text: string) => among.filter(([api, re]) => !this.found.has(api) && re.test(text));
    // Few modules name an API at all: only those are parsed.
    if (!uses(code).length) return;
    for (const [api, , call] of uses(await this.uncommented(code, file))) this.found.set(api, { call, file: name });
  }

  /** "ai for alto.LanguageModel in src/chat.ts", for each of `apis`. */
  why(apis: Api[]): string {
    return apis.map((a) => `${a} for ${this.found.get(a)!.call} in ${this.found.get(a)!.file}`).join(", ");
  }

  /** What the manifest's alto.apis (`listed`) is missing of what the code uses, in APIS order. */
  missing(listed: readonly string[] | undefined): Api[] {
    return (Object.keys(APIS) as Api[]).filter((a) => this.found.has(a) && !listed?.includes(a));
  }

  check(manifest: string, listed: readonly string[]) {
    const missing = this.missing(listed);
    if (missing.length) throw new Error(`${manifest}: add ${missing.map((a) => `"${a}"`).join(", ")} to alto.apis (${this.why(missing)}).`);
  }

  async scanBuilt(bundleDir: string, main: string, kind: "server" | "actor") {
    const name = main.replace(/^\/+/, "");
    const file = join(bundleDir, name);
    const rules = kind === "server" ? SERVER_USES : ACTOR_USES;
    if (rules.every(([api]) => this.found.has(api))) return;
    if (!existsSync(file)) {
      if (kind === "server") this.found.set("ai", { call: "alto.server, whose module the build doesn't have to read", file: main });
      return;
    }
    await this.#note(rules, readFileSync(file, "utf8"), file, name);
  }

  /**
   * Lists what the code uses in the built manifest's alto.apis (`manifestFile`), keeping what it lists. A manifest
   * without alto.apis gets one, of what was found (even none): every build now declares its APIs. The app's server
   * (alto.server's main, in `bundleDir`, the built app) is read whole, as built: a model call there is "ai", and so
   * is a server the build has no module for, which it can't read. Returns what to tell the developer, or undefined
   * when the manifest already listed everything.
   */
  async declare(manifestFile: string, bundleDir: string): Promise<string | undefined> {
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    refuseOldKey(manifest, manifestFile);
    const alto: Record<string, unknown> = manifest.alto && typeof manifest.alto === "object" ? manifest.alto : {};
    const main: unknown = alto.server && typeof alto.server === "object" ? (alto.server as { main?: unknown }).main : undefined;
    if (typeof main === "string") await this.scanBuilt(bundleDir, main, "server");
    if (alto.actors && typeof alto.actors === "object") {
      const modules = new Set<string>();
      for (const actor of Object.values(alto.actors as Record<string, { main?: unknown }>)) {
        if (typeof actor?.main === "string") modules.add(actor.main.replace(/^\/+/, ""));
      }
      for (const file of modules) await this.scanBuilt(bundleDir, file, "actor");
    }
    const listed: unknown = alto.apis;
    const had = Array.isArray(listed) ? (listed as unknown[]).filter((a): a is string => typeof a === "string") : undefined;
    const add = this.missing(had);
    if (had && !add.length) return undefined;
    const apis = [...(had ?? []), ...add];
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, alto: { ...alto, apis } }));
    const after = 'A call to an API it doesn\'t list fails in Alto with "not-declared", naming the entry to add.';
    if (!had) {
      return `the manifest has no alto.apis, so the build lists ${JSON.stringify(apis)} (${add.length ? this.why(add) : "the code calls none of them"}). Put it in the manifest to keep it there. ${after}`;
    }
    return `added ${add.map((a) => `"${a}"`).join(", ")} to the manifest's alto.apis (${this.why(add)}). Add ${add.length > 1 ? "them" : "it"} to the manifest's source too.`;
  }
}
