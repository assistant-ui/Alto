// The appOS APIs an app's code calls, as the build tools see them (vite.ts, next/adapter.ts), for its manifest's
// appos.apis (workers/dashboard/src/lib/swbn/manifest.ts APIS): appOS refuses a call to an API the manifest doesn't
// list. The build adds what it finds and says what it added; a call it can't see (through a package it doesn't read,
// or a name it doesn't know) fails in appOS with "not-declared", naming the entry to add. Node only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { APIS, type Api } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import { AI_GATEWAY_HOST } from "../../../workers/dashboard/src/lib/ai-gateway.ts";
import { FILES_CALLS } from "./files-calls.ts";

/** env.appos.notify in a LiveWorker's code, as written or minified (`e.appos.notify(`). */
const NOTIFY = /\bappos\s*\.\s*notify\s*\(/;

/** Each API, the calls that use it, and how the build names them. */
const USES: [Api, RegExp, string][] = [
  ["ai", /\bLanguageModel\b|\baiCall\s*\(/, "appos.LanguageModel"],
  ["microphone", /\bvoice\s*\.\s*transcribe\b/, "appos.voice"],
  [
    "files",
    new RegExp(`\\bappos\\s*\\.\\s*files\\s*\\.\\s*(?:${FILES_CALLS.join("|")})\\b|\\b(?:newLiveFile|openLiveFile|shareFile)\\s*\\(`),
    "appos.files",
  ],
  ["install", /\bappos\s*\.\s*install\s*\(/, "appos.install"],
  ["sign-in", /\.\s*oauth\s*\(/, "liveWorker.oauth"],
  // A LiveWorker's notices, pushed once the person allows the app (the build reads its built module too: declare).
  ["notifications", NOTIFY, "env.appos.notify"],
];

/**
 * A model call in the app's server (appos.server), read in its built module, dependencies inside: the AI SDK's
 * gateway provider (model strings, @ai-sdk/gateway, the "ai" package) names its host, where appOS answers it. Not
 * AI_GATEWAY_API_KEY: next/runtime.ts sets it in every server.
 */
const SERVER_AI = new RegExp(`${AI_GATEWAY_HOST.replace(/\./g, "\\.")}|\\bLanguageModel\\b|\\baiCall\\s*\\(`);

/**
 * This package's own folder: its code names every API, and isn't the app's. Not `new URL("..", import.meta.url)`:
 * Vite's library build inlines that as a data: URL, which fileURLToPath rejects.
 */
const OWN = join(dirname(fileURLToPath(import.meta.url)), "../");

/** The APIs an app's code uses, each with where it was first seen. */
export class ApiUses {
  readonly found = new Map<Api, { call: string; file: string }>();
  readonly root: string;

  /** `root`: what the files it names are relative to. */
  constructor(root: string) {
    this.root = root;
  }

  /** Reads one module of the app (`file`, absolute). Skips this package's own, and anything not a file. */
  scan(code: string, file: string): void {
    if (file.startsWith("\0") || !isAbsolute(file) || file.startsWith(OWN) || /[\\/]node_modules[\\/]@assistant-ui[\\/]appos[\\/]/.test(file)) return;
    for (const [api, re, call] of USES) {
      if (!this.found.has(api) && re.test(code)) this.found.set(api, { call, file: relative(this.root, file.split("?")[0]) });
    }
  }

  /** "ai for appos.LanguageModel in src/chat.ts", for each of `apis`. */
  why(apis: Api[]): string {
    return apis.map((a) => `${a} for ${this.found.get(a)!.call} in ${this.found.get(a)!.file}`).join(", ");
  }

  /** What the manifest's appos.apis (`listed`) is missing of what the code uses, in APIS order. */
  missing(listed: readonly string[] | undefined): Api[] {
    return (Object.keys(APIS) as Api[]).filter((a) => this.found.has(a) && !listed?.includes(a));
  }

  /**
   * Lists what the code uses in the built manifest's appos.apis (`manifestFile`), keeping what it lists. A manifest
   * without appos.apis gets one, of what was found (even none): every build now declares its APIs. The app's server
   * (appos.server's main, in `bundleDir`, the built app) is read whole, as built: a model call there is "ai", and so
   * is a server the build has no module for, which it can't read. Returns what to tell the developer, or undefined
   * when the manifest already listed everything.
   */
  declare(manifestFile: string, bundleDir: string): string | undefined {
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    const appos = manifest.appos && typeof manifest.appos === "object" ? manifest.appos : {};
    const main: unknown = appos.server && typeof appos.server === "object" ? appos.server.main : undefined;
    if (typeof main === "string" && !this.found.has("ai")) {
      const file = join(bundleDir, main.replace(/^\/+/, ""));
      if (!existsSync(file)) this.found.set("ai", { call: "appos.server, whose module the build doesn't have to read", file: main });
      else if (SERVER_AI.test(readFileSync(file, "utf8"))) this.found.set("ai", { call: "a model call in the app's server", file: main.replace(/^\/+/, "") });
    }
    // The app's LiveWorkers (appos.actors' main, in the built app), read whole as built: notify() there is "notifications".
    if (!this.found.has("notifications") && appos.actors && typeof appos.actors === "object") {
      for (const actor of Object.values(appos.actors as Record<string, { main?: unknown }>)) {
        const file = typeof actor?.main === "string" ? join(bundleDir, actor.main.replace(/^\/+/, "")) : undefined;
        if (file && existsSync(file) && NOTIFY.test(readFileSync(file, "utf8"))) {
          this.found.set("notifications", { call: "env.appos.notify in its LiveWorker", file: (actor.main as string).replace(/^\/+/, "") });
          break;
        }
      }
    }
    const listed: unknown = appos.apis;
    const had = Array.isArray(listed) ? (listed as unknown[]).filter((a): a is string => typeof a === "string") : undefined;
    const add = this.missing(had);
    if (had && !add.length) return undefined;
    manifest.appos = { ...appos, apis: [...(had ?? []), ...add] };
    writeFileSync(manifestFile, JSON.stringify(manifest));
    const after = 'A call to an API it doesn\'t list fails in appOS with "not-declared", naming the entry to add.';
    if (!had) {
      return `the manifest has no appos.apis, so the build lists ${JSON.stringify(manifest.appos.apis)} (${add.length ? this.why(add) : "the code calls none of them"}). Put it in the manifest to keep it there. ${after}`;
    }
    return `added ${add.map((a) => `"${a}"`).join(", ")} to the manifest's appos.apis (${this.why(add)}). Add ${add.length > 1 ? "them" : "it"} to the manifest's source too.`;
  }
}
