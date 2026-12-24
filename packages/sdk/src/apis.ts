// The Alto APIs an app's code calls, as the build tools see them (vite.ts, next/adapter.ts), for its manifest's
// alto.apis (workers/dashboard/src/lib/swbn/manifest.ts APIS): Alto refuses a call to an API the manifest doesn't
// list. The build adds what it finds and says what it added; a call it can't see (through a package it doesn't read,
// or a name it doesn't know) fails in Alto with "not-declared", naming the entry to add. Node only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { APIS, type Api } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { AI_GATEWAY_HOST } from "../../../workers/dashboard/src/lib/ai-gateway.ts";
import { FILES_CALLS } from "./files-calls.ts";
import { AGENTS_CALLS } from "./agents-calls.ts";
import { DRAFTS_CALLS } from "./drafts-calls.ts";
import { refuseOldKey } from "./default-manifest.ts";

/** env.alto.notify in a LiveWorker's code, as written or minified (`e.alto.notify(`). */
const NOTIFY = /\balto\s*\.\s*notify\s*\(/;
/** env.alto.files.fetch in a LiveWorker's code, as written or minified. alto.files on the page has no fetch (FILES_CALLS). */
const FILE_FETCH = /\balto\s*\.\s*files\s*\.\s*fetch\s*\(/;

/** Each API, the calls that use it, and how the build names them. */
const USES: [Api, RegExp, string][] = [
  ["ai", /\bLanguageModel\b|\baiCall\s*\(/, "alto.LanguageModel"],
  ["microphone", /\bvoice\s*\.\s*transcribe\b/, "alto.voice"],
  [
    "files",
    new RegExp(`\\balto\\s*\\.\\s*files\\s*\\.\\s*(?:${FILES_CALLS.join("|")})\\b|\\b(?:newLiveFile|openLiveFile|shareFile)\\s*\\(`),
    "alto.files",
  ],
  ["install", /\balto\s*\.\s*install\s*\(/, "alto.install"],
  ["agents", new RegExp(`\\balto\\s*\\.\\s*agents\\s*\\.\\s*(?:${AGENTS_CALLS.join("|")})\\b`), "alto.agents"],
  ["drafts", new RegExp(`\\balto\\s*\\.\\s*drafts\\s*\\.\\s*(?:${DRAFTS_CALLS.join("|")})\\b`), "alto.drafts"],
  ["sign-in", /\.\s*oauth\s*\(/, "liveWorker.oauth"],
  // A LiveWorker's notices, pushed once the person allows the app (the build reads its built module too: declare).
  ["notifications", NOTIFY, "env.alto.notify"],
  // A LiveWorker's call to another file of its app (the build reads its built module too: declare).
  ["file-fetch", FILE_FETCH, "env.alto.files.fetch"],
];

/**
 * A model call in the app's server (alto.server), read in its built module, dependencies inside: the AI SDK's
 * gateway provider (model strings, @ai-sdk/gateway, the "ai" package) names its host, where Alto answers it. Not
 * AI_GATEWAY_API_KEY: next/runtime.ts sets it in every server.
 */
const SERVER_AI = new RegExp(`${AI_GATEWAY_HOST.replace(/\./g, "\\.")}|\\bLanguageModel\\b|\\baiCall\\s*\\(`);

/**
 * This package's own folder: its code names every API, and isn't the app's. Not `new URL("..", import.meta.url)`:
 * Vite's library build inlines that as a data: URL, which fileURLToPath rejects. In Alto's repo, where apps import
 * source, the host package and the shell's library both packages import from are Alto's own too (a site that embeds
 * apps imports @alto-os/host; its comments name the APIs). Installed, NOT_APP's node_modules paths say the same.
 */
const OWN = join(dirname(fileURLToPath(import.meta.url)), "../");
const OWN_IN_REPO = [OWN, join(OWN, "../host/"), join(OWN, "../../workers/dashboard/src/")];
const NOT_APP = /[\\/]node_modules[\\/](?:@assistant-ui[\\/]appos(?:-host)?|@alto-os[\\/](?:sdk|host))[\\/]/;

/** A module that runs: JavaScript or TypeScript, or a framework's single-file component. */
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;

/** The APIs an app's code uses, each with where it was first seen. */
export class ApiUses {
  readonly found = new Map<Api, { call: string; file: string }>();
  readonly root: string;

  /** `root`: what the files it names are relative to. */
  constructor(root: string) {
    this.root = root;
  }

  /**
   * Reads one module of the app (`file`, absolute). Skips this package's own, anything not a file, a file taken as
   * text (Vite's `?raw`), and any module that isn't script (JSON, Markdown, CSS: a transcript or doc that names an API
   * doesn't call it). An inline <script>'s module (index.html?html-proxy&index=0.js) is script.
   */
  scan(code: string, file: string): void {
    if (/\?(?:.*&)?raw\b/.test(file) || !(SCRIPT.test(file) || SCRIPT.test(file.split("?")[0]))) return;
    if (file.startsWith("\0") || !isAbsolute(file) || OWN_IN_REPO.some((dir) => file.startsWith(dir)) || NOT_APP.test(file)) return;
    for (const [api, re, call] of USES) {
      if (!this.found.has(api) && re.test(code)) this.found.set(api, { call, file: relative(this.root, file.split("?")[0]) });
    }
  }

  /** "ai for alto.LanguageModel in src/chat.ts", for each of `apis`. */
  why(apis: Api[]): string {
    return apis.map((a) => `${a} for ${this.found.get(a)!.call} in ${this.found.get(a)!.file}`).join(", ");
  }

  /** What the manifest's alto.apis (`listed`) is missing of what the code uses, in APIS order. */
  missing(listed: readonly string[] | undefined): Api[] {
    return (Object.keys(APIS) as Api[]).filter((a) => this.found.has(a) && !listed?.includes(a));
  }

  /**
   * Lists what the code uses in the built manifest's alto.apis (`manifestFile`), keeping what it lists. A manifest
   * without alto.apis gets one, of what was found (even none): every build now declares its APIs. The app's server
   * (alto.server's main, in `bundleDir`, the built app) is read whole, as built: a model call there is "ai", and so
   * is a server the build has no module for, which it can't read. Returns what to tell the developer, or undefined
   * when the manifest already listed everything.
   */
  declare(manifestFile: string, bundleDir: string): string | undefined {
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    refuseOldKey(manifest, manifestFile);
    const alto: Record<string, unknown> = manifest.alto && typeof manifest.alto === "object" ? manifest.alto : {};
    const main: unknown = alto.server && typeof alto.server === "object" ? (alto.server as { main?: unknown }).main : undefined;
    if (typeof main === "string" && !this.found.has("ai")) {
      const file = join(bundleDir, main.replace(/^\/+/, ""));
      if (!existsSync(file)) this.found.set("ai", { call: "alto.server, whose module the build doesn't have to read", file: main });
      else if (SERVER_AI.test(readFileSync(file, "utf8"))) this.found.set("ai", { call: "a model call in the app's server", file: main.replace(/^\/+/, "") });
    }
    // The app's LiveWorkers (alto.actors' main, in the built app), read whole as built: notify() there is
    // "notifications", files.fetch() "file-fetch".
    if (alto.actors && typeof alto.actors === "object") {
      const inActors: [Api, RegExp, string][] = [
        ["notifications", NOTIFY, "env.alto.notify in its LiveWorker"],
        ["file-fetch", FILE_FETCH, "env.alto.files.fetch in its LiveWorker"],
      ];
      for (const actor of Object.values(alto.actors as Record<string, { main?: unknown }>)) {
        const file = typeof actor?.main === "string" ? join(bundleDir, actor.main.replace(/^\/+/, "")) : undefined;
        if (!file || !existsSync(file)) continue;
        const code = readFileSync(file, "utf8");
        for (const [api, re, call] of inActors) {
          if (!this.found.has(api) && re.test(code)) this.found.set(api, { call, file: (actor.main as string).replace(/^\/+/, "") });
        }
      }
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
