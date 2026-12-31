import { useSyncExternalStore } from "react";

/** What Alto Desktop (of harness-sdk) gives this page, in its window only. It can say where the app draws its own part, and prove a request to a host with the app's key, and start nothing. */
interface AltoDesktop {
  info(): Promise<{ version: string; host?: { id: string; name: string }; updateReady?: true }>;
  /** Restarts the app into the newer copy it has ready, from a press. Not there in a copy that doesn't update itself. */
  restartToUpdate?(): Promise<void>;
  /** Not there in a copy whose own part is in the Agents tab (placeThisMac). */
  openThisComputer?(section?: "sessions" | "settings"): Promise<void>;
  /**
   * Where the app draws its own part about this Mac (its sessions, terminals, accounts, folders): over this page, in
   * this rectangle of it, at /agents alone; null while something of Alto's is over it. The page learns nothing from it,
   * and can't draw over it.
   */
  placeThisMac?(place: { x: number; y: number; width: number; height: number } | null): Promise<void>;
  /**
   * A DPoP proof for one request to a host, by a key the app keeps and never shows; undefined when
   * it has none for that host. `tokenHash`: the token's SHA-256, base64url; none on the request that fetches the token.
   * Not there in a copy of the app that can't keep keys.
   */
  hostProof?(ask: { host: string; method: string; url: string; tokenHash?: string }): Promise<string | undefined>;
}

export const altoDesktop = (): AltoDesktop | undefined => (window as Window & { altoDesktop?: AltoDesktop }).altoDesktop;

const ASK_MS = 60_000;
const updates = new Set<() => void>();
const restart = async () => altoDesktop()?.restartToUpdate?.();
let ready = false;
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function ask() {
  clearTimeout(timer);
  const turn = ++asked;
  const desktop = altoDesktop();
  if (!desktop?.restartToUpdate || document.hidden) return;
  timer = setTimeout(ask, ASK_MS);
  void desktop.info().then((info) => {
    if (turn !== asked || ready === !!info.updateReady) return;
    ready = !!info.updateReady;
    for (const changed of updates) changed();
  }, () => {});
}

const watchUpdate = (changed: () => void) => {
  if (!altoDesktop()?.restartToUpdate) return () => {};
  updates.add(changed);
  if (updates.size === 1) {
    document.addEventListener("visibilitychange", ask);
    ask();
  }
  return () => {
    updates.delete(changed);
    if (updates.size) return;
    asked++;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", ask);
  };
};

/** Restarts into the version Alto Desktop has ready, from a press. */
export const useAppUpdate = () => useSyncExternalStore(watchUpdate, () => ready ? restart : undefined);

/** Where the app draws its own part about this Mac: the Agents tab itself, in a copy that has one. */
export const THIS_MAC_PATH = "/agents";
export const onThisMac = (pathname: string) => pathname === THIS_MAC_PATH && !!altoDesktop()?.placeThisMac;

const inDesktop = typeof window !== "undefined" && !!altoDesktop();
/** Alto installed from Chrome or Edge, with the browser's title bar put away (public/manifest.webmanifest display_override): the page reaches the window's top. The person puts it away and back as they like, with a button in it. */
const OVERLAY = "(display-mode: window-controls-overlay)";
const watchOverlay = (changed: () => void) => {
  const query = matchMedia(OVERLAY);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** The header is the window's own title bar: in Alto Desktop, and in Alto installed from a browser that lets it be. */
export const useTitleBar = () => useSyncExternalStore(watchOverlay, () => inDesktop || matchMedia(OVERLAY).matches);
/**
 * A row at the window's top as its title bar: its ground drags the window, all but what is there to press. The first and
 * the last of them keep room for the window's own buttons. Where those are the app or the browser tells the page: macOS's
 * three at the left (titlebar-area-x; none in full screen, or under a bar of macOS's own), a browser's menu at the right (`windowEnd`).
 */
export const windowDrag = "[-webkit-app-region:drag] [&_:is(button,a,input,[role=tab],[draggable=true])]:[-webkit-app-region:no-drag]";
export const windowEnd = "[&&]:pr-[max(8px,calc(100vw_-_env(titlebar-area-x,0px)_-_env(titlebar-area-width,100vw)))]";
