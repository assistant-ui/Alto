// The options the page starts the workbench with (create() in workbench.web.main.internal.js, options as in
// src/vs/workbench/browser/web.api.ts). Each concern is a module of its own in options/, whose default export makes its
// part of them from the window's OptionContext; they're collected here and merged, so a change to one concern, or a
// new one, touches one file (README, "VS Code").
import type { DevHost } from "./devhost";

/** The parts of the embedder API the page uses. */
export interface Uri {
  readonly scheme: string;
  readonly path: string;
}
export interface Listenable<T> {
  (listener: (e: T) => unknown): { dispose(): void };
}
export interface WorkbenchApi {
  create(element: HTMLElement, options: Options): { dispose(): void };
  URI: {
    from(components: { scheme: string; path: string }): Uri;
    parse(value: string): Uri;
    joinPath(base: Uri, ...paths: string[]): Uri;
  };
  Emitter: new <T>() => { readonly event: Listenable<T>; fire(value: T): void };
  commands: { executeCommand(id: string, ...args: unknown[]): Promise<unknown> };
}

/** What a window's options depend on. */
export interface OptionContext {
  readonly vscode: WorkbenchApi;
  readonly db: IDBDatabase;
  /** The workspace folder the window opens; none for the runner's Extension Development Host. */
  readonly folder: string | undefined;
  readonly folderUri: Uri;
  readonly devHost: DevHost | undefined;
  /** The command the next Extension Development Host runs once it's up (an embed's seed `run`), once; workbench.ts. */
  readonly takeRun: () => string | undefined;
}

export type Options = Record<string, unknown>;
export type OptionModule = (context: OptionContext) => Options;

const isPlain = (value: unknown): value is Options =>
  typeof value === "object" && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * Merges the modules' parts, in order. An option one part sets is taken as it is (getters and all); one that several
 * set merges when it can: arrays concatenate, Maps and plain objects join, key by key. Two parts setting the same
 * key to anything else, at any depth, is a mistake, which throws naming the option. An undefined option is left out.
 */
export function mergeOptions(parts: readonly Options[], at = ""): Options {
  const merged: Options = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (value === undefined) continue;
      const before = merged[key];
      const name = `${at}${key}`;
      if (before === undefined) merged[key] = value;
      else if (Array.isArray(before) && Array.isArray(value)) merged[key] = [...before, ...value];
      else if (before instanceof Map && value instanceof Map) {
        for (const k of value.keys()) if (before.has(k)) throw new Error(`Two workbench option modules set ${name} "${String(k)}".`);
        merged[key] = new Map([...before, ...value]);
      } else if (isPlain(before) && isPlain(value)) merged[key] = mergeOptions([before, value], `${name}.`);
      else throw new Error(`Two workbench option modules set ${name}.`);
    }
  }
  return merged;
}

const modules = import.meta.glob<OptionModule>("./options/*.ts", { eager: true, import: "default" });

/** Every module's part of the window's options, merged in the modules' name order. */
export const workbenchOptions = (context: OptionContext): Options =>
  mergeOptions(Object.keys(modules).sort().map((path) => modules[path](context)));
