import { useEffect, useState } from "react";

/** What Alto Desktop (harness-sdk's apps/alto-desktop, src/alto-desktop.ts) gives this page, in its window only. It can say where the app draws its own part, and prove a request to a host with the app's key, and start nothing. */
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
   * A DPoP proof for one request to a host, by a key the app keeps and never shows (its src/host-keys.ts); undefined when
   * it has none for that host. `tokenHash`: the token's SHA-256, base64url; none on the request that fetches the token.
   * Not there in a copy of the app that can't keep keys.
   */
  hostProof?(ask: { host: string; method: string; url: string; tokenHash?: string }): Promise<string | undefined>;
}

export const altoDesktop = (): AltoDesktop | undefined => (window as Window & { altoDesktop?: AltoDesktop }).altoDesktop;

/** How often the app is asked whether a newer copy of it is ready: it looks for one every hour. */
const ASK_MS = 60_000;
/** Alto Desktop has a newer copy of itself ready: what restarts it into that, from a press. Undefined otherwise, and in a browser. */
export function useAppUpdate(): (() => void) | undefined {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const desktop = altoDesktop();
    if (!desktop?.restartToUpdate) return;
    const ask = () => void desktop.info().then((i) => setReady(i.updateReady === true), () => {});
    ask();
    const timer = setInterval(ask, ASK_MS);
    return () => clearInterval(timer);
  }, []);
  return ready ? () => void altoDesktop()?.restartToUpdate?.() : undefined;
}

/** Where the app draws its own part about this Mac: the Agents tab itself (its src/rules.ts isAgents), in a copy that has one. */
export const THIS_MAC_PATH = "/agents";
export const onThisMac = (pathname: string) => pathname === THIS_MAC_PATH && !!altoDesktop()?.placeThisMac;

const inDesktop = typeof window !== "undefined" && !!altoDesktop();
/** What drags the app's window by its ground: all but what is there to press. */
export const DRAGS = inDesktop ? "[-webkit-app-region:drag] [&_:is(button,a,input,[role=tab],[draggable=true])]:[-webkit-app-region:no-drag]" : "";
/** The window's top at its left: that, and room for macOS's three buttons, which the app tells the page of as browsers do (none in full screen, or under a bar of macOS's own). */
export const windowBar = inDesktop ? `${DRAGS} [&&]:pl-[max(8px,env(titlebar-area-x,0px))]` : "";
