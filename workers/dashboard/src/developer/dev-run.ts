// Dev mode: an app `alto dev` serves on this computer, opened only from the link it prints,
// /dev/run#<port>.<key> (pages/dev-run.tsx), and only while it runs.
//
// The page connects to alto dev itself (dev-server.ts). Where the browser blocks that (Safari), it offers the one
// fallback, dev-safari-bridge.ts, loaded only then, which needs a click. Either way each build must be signed, by a
// did:key, and no app installed here may have its identity; it runs in the ordinary sandbox under that did:key, and is
// never stored, so it isn't on Home and doesn't open without alto dev.
import { DEV_RUN, isDevBuild, manifestFields, type InstalledApp } from "../apps/records/model";
import { appWithBundleId } from "../apps/records/store";
import { readBundleMeta } from "../../../../packages/shell/src/bundle-meta";
import { connectDevServer, type DevEvent, type DevLink, type DevTransport } from "./dev-server";
import { newPlacement } from "../runtime/sandbox/origins";
import { waited } from "../platform/browser/stale-chunks";
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { labelForId } from "../../../../packages/app-bundle/src/swbn/identity";
import { isSigned } from "../../../../packages/app-bundle/src/swbn/integrity";
import { verifySigned } from "../apps/install/install-bundle";

export type { DevLink } from "./dev-server";

/**
 * Where the connection is. connecting; click: the browser blocked the page's own connection, and the fallback needs a
 * click (`ask` says what for); unreachable: alto dev didn't answer; refused: an alto dev answered with another key;
 * connected; stopped: alto dev stopped answering.
 */
export type DevStatus = "connecting" | "click" | "unreachable" | "refused" | "connected" | "stopped";

export interface DevRunState {
  link?: DevLink;
  status: DevStatus;
  /** The fallback's words, while it waits for the click: heading, text and its button. */
  ask?: { heading: string; text: string; button: string };
  /** What the connection said about stopping, in place of the page's own words. */
  said?: string;
  /** A click connects again (stopped for good, or unreachable). */
  again?: boolean;
  /** The build that runs, as the frame launches it. */
  app?: InstalledApp;
  /** Why the newest build doesn't run: alto dev's failed build, or one the shell refused. The last good one runs on. */
  problem?: string;
  /** Why the shell refused the newest build, if it did: the problem again once a failed build after it is over. */
  refused?: string;
}

/** The link the page's #fragment names: `<port>.<key>`. */
export function parseDevLink(hash: string): DevLink | undefined {
  const m = /^#?(\d{1,5})\.([\w-]{43})$/.exec(hash);
  const port = m ? Number(m[1]) : 0;
  return m && port >= 1024 && port <= 65535 ? { port, key: m[2] } : undefined;
}

/** The tab's link, kept for a reload: the address bar doesn't keep the key. */
const KEPT = "alto:dev-run";

let state: DevRunState = { status: "connecting", link: keptLink() };
const listeners = new Set<() => void>();
let transport: DevTransport | undefined;
/** The connection the fallback makes, once the browser blocked the page's own: it needs a click. */
let fallback: ((link: DevLink, emit: (e: DevEvent) => void) => DevTransport) | undefined;
let started = false;

function set(next: Partial<DevRunState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export const devRunState = () => state;

export function onDevRun(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function keptLink(): DevLink | undefined {
  try {
    return parseDevLink(sessionStorage.getItem(KEPT) ?? "");
  } catch {
    return undefined;
  }
}

/** The page opened, with `link` from its address, if any: it connects, unless it is connected to that link already. */
export function openLink(link: DevLink | undefined) {
  if (link) {
    try {
      sessionStorage.setItem(KEPT, `${link.port}.${link.key}`);
    } catch {
      // Not kept: a reload asks for the link again.
    }
  }
  const same = link && state.link?.port === link.port && state.link.key === link.key;
  if (link && !same) {
    transport?.stop();
    transport = undefined;
    fallback = undefined;
    started = false;
    set({ link, status: "connecting", app: undefined, problem: undefined, refused: undefined, ask: undefined, said: undefined, again: undefined });
  }
  if (!started && state.link) {
    started = true;
    connect();
  }
}

/** Connects: the page's own way, or after the browser blocked it, the fallback (from a click: it opens a window). */
export function connect() {
  const link = state.link;
  if (!link) return;
  transport?.stop();
  set({ status: "connecting", said: undefined, again: undefined });
  transport = (fallback ?? connectDevServer)(link, (e) => void on(e));
}

async function on(e: DevEvent) {
  switch (e.type) {
    case "running":
      return state.status !== "connected" && set({ status: "connected", said: undefined, again: undefined });
    case "build":
      return take(e.bytes);
    case "failed":
      return set({ problem: `alto dev couldn't build it: ${e.message}` });
    case "recovered":
      return set({ problem: state.refused });
    case "stopped":
      return set({ status: "stopped", said: e.message, again: e.again });
    case "unreachable":
      return set({ status: "unreachable", again: true });
    case "refused":
      return set({ status: "refused", again: true });
    case "blocked": {
      // The one switch to the fallback: Safari's, loaded only here.
      const bridge = await waited(import("./dev-safari-bridge"));
      fallback = bridge.connectSafariBridge;
      return set({ status: "click", ask: bridge.SAFARI_ASK });
    }
  }
}

/** Builds are taken one at a time, in order. */
let taking = Promise.resolve();

/** A build from alto dev: checked, then it runs in place of the one before. */
function take(bytes: ArrayBuffer) {
  // One checked after the page went to another link is dropped.
  const { link } = state;
  const put = (next: Partial<DevRunState>) => state.link === link && set(next);
  taking = taking.then(async () => {
    try {
      put({ app: await devApp(bytes), problem: undefined, refused: undefined, status: "connected" });
    } catch (e) {
      const refused = e instanceof Error ? e.message : String(e);
      put({ problem: refused, refused });
    }
  });
}

async function devApp(buffer: ArrayBuffer): Promise<InstalledApp> {
  const bytes = new Uint8Array(buffer);
  if (!isSigned(bytes)) throw new Error("alto dev sent a build that isn't signed.");
  const { inner, identity, manifest } = await verifySigned(bytes);
  if (identity.method !== "key") throw new Error(`A dev build runs as its dev key's did:key, not ${identity.id}.`);
  // Not the identity of an app installed here: a dev build would run as that app, on its origin and with its data.
  const installed = await appWithBundleId(identity.id);
  if (installed && !isDevBuild(installed)) throw new Error(`${installed.name} is installed here with this build's identity (${identity.id}), so it can't run in dev mode.`);
  const meta = readBundleMeta(inner);
  const app: InstalledApp = {
    id: DEV_RUN + identity.id,
    key: await labelForId(identity.id),
    bundleId: identity.id,
    name: meta.name ?? "Dev app",
    icon: meta.icon,
    size: buffer.byteLength,
    addedAt: Date.now(),
    bundle: buffer,
    hash: await sha256Hex(buffer),
    ...manifestFields(manifest),
  };
  // Placed up front: a dev build isn't stored, so bootTarget couldn't keep a placement it made.
  return Object.assign(app, await newPlacement(app));
}
