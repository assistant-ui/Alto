// A first Store install knows the DID before it knows the build or live file. Boot can start the publisher
// lookup (never the worker: this frame may still be dropped). It receives neither app bytes nor a connection to the shell until launch() takes it.
import type { InstalledApp } from "../apps/records/model";
import { BOOT_PATH } from "../../../sandbox/src/config";
import { getSalt, runsOn } from "./origins";
import { frameAllowFor } from "../runtime/permissions/permissions";
import { sandboxOrigin } from "../runtime/sandbox/origin";
import { createSandboxFrame, type SandboxFrame, type SandboxFrameOptions } from "../runtime/sandbox/sandbox-frame";
import { chainOf, copyKey, labelInChain } from "../../../../packages/app-bundle/src/swbn/identity";

export interface StoreBoot {
  iframe: HTMLIFrameElement;
  frame: SandboxFrame;
  /** Transfer the same controller, including an in-flight navigation or an already received alto:ready. */
  attach(options: SandboxFrameOptions, sameOrigin: boolean): boolean;
}

const waiting = new Map<string, { cancel(): void; boot?: StoreBoot }>();

/**
 * Only on Open. A failed install, a second click or a file picker left open must not leave hidden frames.
 */
export function startStoreBoot(did: string): () => void {
  if (typeof document.body.moveBefore !== "function") return () => {};
  waiting.get(did)?.cancel();
  const item: { cancel(): void; boot?: StoreBoot } = { cancel };
  waiting.set(did, item);
  const expiry = setTimeout(cancel, 30_000);
  function cancel() {
    clearTimeout(expiry);
    if (waiting.get(did) !== item) return;
    waiting.delete(did);
    item.boot?.frame.dispose();
    item.boot?.iframe.remove();
  }
  void (async () => {
    const key = await copyKey(await getSalt(), did);
    const label = await labelInChain(did, await chainOf(location.origin, key));
    if (waiting.get(did) !== item) return;
    const origin = sandboxOrigin(label);
    if (new URL(origin).hostname.split(".")[0] !== label) return cancel();
    const iframe = document.createElement("iframe");
    iframe.hidden = true;
    let ready = false;
    let failed = false;
    const fail = () => { failed = true; cancel(); };
    const handlers: SandboxFrameOptions = {
      onBootReady: (post) => {
        ready = true;
        post({ type: "alto:prepare", did, key });
      },
      onBootLoaded: fail,
      onBootError: fail,
      onStuck: fail,
    };
    const frame = createSandboxFrame(iframe, handlers);
    item.boot = {
      iframe, frame,
      attach(options, sameOrigin) {
        clearTimeout(expiry);
        Object.assign(handlers, options);
        if (failed || !sameOrigin) return false;
        if (ready) options.onBootReady(frame.post);
        return true;
      },
    };
    frame.setOrigin(origin);
    frame.openBoot(`${origin}${BOOT_PATH}`, { allow: frameAllowFor(undefined, {}) });
    document.body.append(iframe);
  })().catch(cancel);
  return cancel;
}

/** A normal DOM reparent reloads an iframe. Only take it when we can preserve its browsing context and policy. */
export function takeStoreBoot(slot: HTMLElement, app: InstalledApp, allow: string): StoreBoot | undefined {
  const item = waiting.get(app.bundleId);
  if (!item) return;
  const boot = item.boot;
  if (boot && !app.sandbox && boot.frame.origin === sandboxOrigin(runsOn(app)) && boot.iframe.allow === allow) {
    try {
      if (boot.iframe.parentNode !== slot) slot.moveBefore(boot.iframe, null);
      waiting.delete(app.bundleId);
      boot.iframe.hidden = false;
      return boot;
    } catch {
      // The pane or frame was disconnected. A normal launch still works.
    }
  }
  item.cancel();
  return;
}
