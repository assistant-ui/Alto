// AppData: a cloud file's app data, in a Durable Object apart from its AppRunner, which keeps who may open the file.
// The app's backend runs here as a facet, and AppRunner calls into it through this object (AppRunner #facet) as it
// calls a facet of its own. Apart, so rewinding the app's data (version history, AppRunner #historyCall) never reaches
// the file's owner, grants, links or agents: a Durable Object's history is the whole object's, its facets' included
// (on Cloudflare, Dec 13: a restore a facet scheduled rewound its parent's SQLite too). Files made before this keep
// their facet in their AppRunner, and have no history.
import { DurableObject, type FacetStub } from "cloudflare:workers";
import { sha256Hex } from "../dashboard/src/lib/swbn/digest";
import type { Ran } from "./app-runner";
import type { Deployed } from "./deploy";
import { FACET_BUDGET } from "./facet-budget";
import { COPIER, COPIER_CLASS, type CopierStub } from "./fork-copy";
import { FACET_RESTARTED } from "./runner-reset";
import { COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, backendModules, configVersion, unattached, unattachedResponse } from "./runtime";
import { LIMITS, type Env } from "./worker";

/** What a file's facet runs (AppRunner #facet): its build's code, checked against its hash, its secrets and its network. */
export interface FacetSpec {
  /** The Worker Loader id: the runtime's config, the bundle, the secrets' revision and the file. */
  id: string;
  did: string;
  bundleHash: string;
  codeHash: string;
  classes: string[];
  className: string;
  network: Deployed["network"];
  secrets: Record<string, string>;
}

/** The facet's Worker Loader config without its bindings: the wrapped modules for `code`, and its limits. */
export function facetConfig(classes: string[], code: string) {
  return {
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: [...COMPATIBILITY_FLAGS],
    mainModule: "appos.js",
    modules: backendModules(code, classes, { attachFirst: true, storageBytes: LIMITS.storageBytes }),
    limits: { cpuMs: LIMITS.cpuMs, subRequests: FACET_BUDGET.subRequests },
  };
}

/**
 * The facet's class, from the app's store: its code runs only if it matches the hash its build was verified with. One
 * isolate per file (the file is in spec.id): two files of one build never share one, so nothing one keeps in memory
 * reaches another (another owner's, too).
 */
export function facetClass(env: Env, exports: any, spec: FacetSpec): unknown {
  const worker = env.LOADER.get(spec.id, async () => {
    const stored: { record: Deployed; code: string } | null = await exports.AppStore.getByName(spec.did).code(spec.bundleHash);
    if (!stored || (await sha256Hex(new TextEncoder().encode(stored.code))) !== spec.codeHash) {
      throw new Error("The stored backend does not match its verified hash.");
    }
    return {
      ...facetConfig(spec.classes, stored.code),
      env: { ...spec.secrets },
      globalOutbound: exports.Gateway({ props: { allow: spec.network, app: spec.did } }),
      tails: [exports.Tail({ props: { app: spec.did } })],
    };
  });
  return worker.getDurableObjectClass(spec.className);
}

/** fork-copy.ts's copier: the platform's own class over a file's data, in the app's place, with no app code and no network. */
export function copierClass(env: Env): unknown {
  const worker = env.LOADER.get(`appos-copier:${configVersion({ COPIER })}`, async () => ({
    compatibilityDate: COMPATIBILITY_DATE,
    mainModule: "copier.js",
    modules: { "copier.js": { js: COPIER } },
    globalOutbound: null,
  }));
  return worker.getDurableObjectClass(COPIER_CLASS);
}

/**
 * The facet's supervisor-only calls AppRunner makes through call(): workers/cloud/runtime.ts wrap names each one
 * __appos*, so a new one reaches the facet with no list to keep in step. Attach has its own (attach()).
 */
export const isFacetCall = (method: string) => method.startsWith("__appos") && method !== "__apposAttach";

/**
 * kv: the copier runs as the facet, in the app's place (copy()). Kept in storage, not memory: the facet outlives this
 * object's restarts (workerd, an idle eviction mid-fork), and only this says which class it runs.
 */
const COPYING = "copying";

/** What the restore ends this object with: AppRunner reads the outcome from the bookmarks, never from this message. */
const RESTORED = "appos: this file's data was restored.";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class AppData extends DurableObject<Env> {
  /** What the facet runs, as AppRunner last said (start). Only in memory: this object started again waits for it. */
  #spec?: FacetSpec;
  /** A restore is scheduled: nothing reaches the facet until this object starts again with the data restored. */
  #restoring = false;
  #facet(): FacetStub | undefined {
    const spec = this.#spec;
    if (!spec || this.#restoring || this.#copying()) return undefined;
    return this.ctx.facets.get("app", () => ({ class: facetClass(this.env, this.ctx.exports, spec) }));
  }

  /** AppRunner starts its facet on `spec`; one running on another spec (another build, other secrets) ends first. */
  start(spec: FacetSpec): void {
    if (this.#restoring) throw new Error(FACET_RESTARTED);
    // AppRunner starts the app only when no copy of its is under way: a copier still here (its fork's call ended
    // without endCopy) ends.
    this.endCopy();
    if (this.#spec && this.#spec.id !== spec.id) this.end(FACET_RESTARTED);
    this.#spec = spec;
    this.#facet();
  }

  /** __apposAttach (AppRunner #attach), with this file's InstanceApi: its env.appos calls reach its AppRunner, `name`. */
  async attach(name: string, info: unknown): Promise<unknown> {
    const facet = this.#facet();
    if (!facet) return unattached();
    return facet.__apposAttach(this.ctx.exports.InstanceApi({ props: { name } }), info);
  }

  /** One of the facet's supervisor-only calls, as AppRunner makes it; unattached when no facet runs here yet. */
  async call(method: string, args: unknown[]): Promise<unknown> {
    if (!isFacetCall(method)) throw new Error(`AppData: no call ${method}.`);
    const facet = this.#facet();
    if (!facet) return unattached();
    return facet[method](...args);
  }

  /** A request into the facet, with its body and its WebSocket. */
  fetch(request: Request): Promise<Response> | Response {
    const facet = this.#facet();
    return facet ? facet.fetch(request) : unattachedResponse();
  }

  /** Ends the facet (AppRunner #endFacet); the next start() runs a new one. */
  end(reason: string): void {
    try {
      this.ctx.facets.abort("app", new Error(reason));
    } catch {
      // Not running.
    }
  }

  /**
   * One call into fork-copy.ts's copier over this file's data (AppRunner #copier: a fork reads it, or a fork's copy is
   * written into it). The app ends first, and doesn't start again until endCopy().
   */
  async copy(method: keyof CopierStub, args: unknown[]): Promise<unknown> {
    if (this.#restoring) throw new Error(FACET_RESTARTED);
    if (!this.#copying()) {
      this.end(FACET_RESTARTED);
      this.ctx.storage.kv.put(COPYING, true);
    }
    const copier = this.ctx.facets.get("app", () => ({ class: copierClass(this.env) })) as unknown as CopierStub;
    return (copier[method] as (...a: unknown[]) => Promise<unknown>)(...args);
  }

  /** The copy is done: the copier ends, and the app starts on the next start(). */
  endCopy(): void {
    if (!this.#copying()) return;
    this.end(FACET_RESTARTED);
    this.ctx.storage.kv.delete(COPYING);
  }

  #copying(): boolean {
    return this.ctx.storage.kv.get<boolean>(COPYING) === true;
  }

  /** Deletes the file's data for good (AppRunner platformPurge). */
  async purge(): Promise<void> {
    this.#spec = undefined;
    this.end("deleted");
    try {
      this.ctx.facets.delete("app");
    } catch {
      // It never ran.
    }
    await this.ctx.storage.deleteAll();
  }

  /**
   * The build whose onUpgrade last ran on this data (AppRunner #upgraded). Kept with the data, so a restore takes it
   * back too, and the hook runs again on data from before it.
   */
  ran(): Ran | null {
    return this.ctx.storage.kv.get<Ran>("ran") ?? null;
  }
  setRan(ran: Ran): void {
    this.ctx.storage.kv.put("ran", ran);
  }

  /** The data's history: where it is now. */
  bookmark(): Promise<string> {
    return this.ctx.storage.getCurrentBookmark();
  }

  /** Where it was at `at` (ms), or why Cloudflare has no such moment (before the file existed, past 30 days). */
  async bookmarkAt(at: number): Promise<{ bookmark: string } | { refused: string }> {
    try {
      return { bookmark: await this.ctx.storage.getBookmarkForTime(at) };
    } catch (e) {
      return { refused: message(e) };
    }
  }

  /**
   * Rewinds the data, the facet's and this object's, to `bookmark`, and starts this object again with it, which ends
   * this call: it answers only when Cloudflare refused the bookmark, and then nothing changed. Whatever else reached
   * the facet meanwhile was refused (#restoring), and what was running ended.
   */
  async restore(bookmark: string): Promise<{ refused: string }> {
    this.#restoring = true;
    this.end(FACET_RESTARTED);
    try {
      await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
    } catch (e) {
      this.#restoring = false;
      return { refused: message(e) };
    }
    this.ctx.abort(new Error(RESTORED));
  }
}
