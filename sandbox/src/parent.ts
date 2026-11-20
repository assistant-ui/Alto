import { ALLOWED_PARENTS, APP_HOST_SUFFIXES } from "./config";
import { frameParent, type FrameParent } from "./frame-policy";

/** This frame's parent: an appOS shell, an embedding site, or refused (frame-policy.ts). */
export function parentFrame(): FrameParent | undefined {
  if (window.parent === window) return undefined;
  let chain: string[] | undefined;
  try {
    chain = location.ancestorOrigins ? Array.from(location.ancestorOrigins) : undefined;
  } catch {
    chain = undefined;
  }
  return frameParent(chain, document.referrer || undefined, ALLOWED_PARENTS, APP_HOST_SUFFIXES);
}
