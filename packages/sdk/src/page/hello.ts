import { type BrokerInfo } from "./dbat.ts";
import { ask, tell } from "./shell-ask.ts";
import { type LiveFile } from "./files.ts";
import { type Handled } from "../../../protocol/src/embed-data.ts";
import { type EmbeddedSelection, shownBy, listenForData } from "./embed.ts";

export interface Hello {
  did: string;
  /** The app's name, as Alto shows it: its manifest's (short_name, name), else its page's <title>. */
  name?: string;
  /** The manifest's display version. */
  version: string;
  /** alto.build, when the app has builds: what orders versions. */
  build?: number;
  /** The live file this frame runs (the wire name is still `grain`). Missing when this frame was opened without a file. */
  grain?: LiveFile;
  /** Local live files of this app deleted since it last ran. */
  removed?: string[];
  /** CSS px of the shell's own chrome over the start of the app's header; absent is 0 (alto.markSpace()). */
  markSpace?: number;
  /**
   * This frame is a page another app shows (alto.embed): which app. `role: "viewer"`: a file it shows
   * (alto.embedFile), read-only, whatever the person's role; this frame's own calls say so too (DirectBackend.cap).
   */
  embedded?: { app: { did: string; name: string }; role?: "viewer" };
  /** What is selected in that app now. */
  selection?: EmbeddedSelection | null;
  /** A site runs this frame (@alto-os/shell's embed), not Alto (alto.onSite). */
  site?: true;
  /** This shell accepts alto.embedData from this page. */
  canEmbedData?: true;
  /** JSON the page embedding this app gave it (alto.onData). */
  data?: unknown;
  /** The id of the card this page is, as the page showing it gave it (alto.card). */
  card?: string;
  /** The card is answered: what it showed then, and the answer. This frame stays locked. */
  handled?: Handled;
  /** Where the host's DBAT broker is (backend.token()): its frame name in the shell and the host's origin. */
  dbat?: BrokerInfo;
}

let hello: Promise<Hello> | undefined;

async function readBootHello(): Promise<Hello | undefined> {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, unknown>;
  const boot = w["alto:hello"];
  if (!boot) return undefined;
  try {
    delete w["alto:hello"];
  } catch {
    // Non-configurable.
  }
  const d = (await Promise.resolve(boot).catch(() => undefined)) as
    | (Partial<Hello> & { error?: unknown; preflightSkipped?: unknown })
    | undefined;
  return d && typeof d.did === "string" && !d.error && !d.preflightSkipped ? (d as Hello) : undefined;
}

export const getHello = () =>
  (hello ??= (async () => (await readBootHello()) ?? (await ask("alto:hello", removedListeners.length ? { acks: true } : {})))().then(
    (h) => {
      if (h.name) appName = h.name;
      if (h.removed?.length) void deliverRemoved(removedListeners, h.removed);
      removedSeen = h.removed ?? [];
      if (h.embedded) {
        // Let an app screen's content size the slot. With the kit's 100% height the body just reports the frame's height, initially zero.
        if ("data" in h) document.documentElement.style.height = "auto";
        shownBy(h.selection ?? null);
      }
      if (h.site || "data" in h) listenForData(h);
      return h;
    },
    (e) => ((hello = undefined), Promise.reject(e)),
  ));

export const removedListeners: ((ids: string[]) => void | Promise<void>)[] = [];
export let removedSeen: string[] | undefined;

/**
 * Hands removed files to the app's listeners, and once each has finished (its deletes done), tells the shell to forget
 * them (alto:removed-done). Until then the shell keeps them, and hands them over again at the next launch.
 */
export async function deliverRemoved(fns: readonly ((ids: string[]) => void | Promise<void>)[], ids: string[]) {
  const done = await Promise.allSettled(fns.map(async (fn) => fn(ids)));
  if (fns.length && done.every((r) => r.status === "fulfilled")) tell("alto:removed-done", { ids });
}

/** "0.0.1 (12)" for apps with builds, else the version. */
export const labelOf = (h: Pick<Hello, "version" | "build">) => (h.build === undefined ? h.version : `${h.version} (${h.build})`);

// Read as the module loads, so guarded: a Next.js client component that imports it is evaluated on the server too.
/** The app's name in the SDK's sheets: Alto's (its manifest's) once a hello answered; until then the page's title. */
export let appName = (typeof document !== "undefined" && document.title) || "this app";
