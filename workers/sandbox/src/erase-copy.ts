// A page's copy of an app, as the boot page (boot.ts) and the erase page (erase-page.ts) both know it: whether this
// origin is that copy for its parent, and erasing it whole.
import { chainOf, labelIn, labelInChain, legacyChainOf, legacyLabelInChain, takesSalt } from "../../../packages/app-bundle/src/swbn/identity";
import { eraseCompanion } from "./companion";
import { eraseOrigin } from "./erase";

/**
 * Whether `label` (this origin's) is `parent`'s copy of `id`: labelIn(id, parent) or, salted with the app's `key` from
 * the parent's salt, labelInChain(id, chainOf(parent, key)), which comes back as `chain`. Undefined when it isn't.
 */
export async function copyOf(label: string | undefined, id: string, parent: string, key: string | undefined): Promise<{ chain?: string } | undefined> {
  if (!label) return undefined;
  if (key && takesSalt(id)) {
    const chain = await chainOf(parent, key);
    if (label === (await labelInChain(id, chain).catch(() => ""))) return { chain };
    // A copy Alto hasn't carried to its new origin yet, or a page on @alto-os/host 0.0.4 or older (identity.ts legacy tags).
    const legacy = await legacyChainOf(parent, key);
    if (label === (await legacyLabelInChain(id, legacy).catch(() => ""))) return { chain: legacy };
  }
  return label === (await labelIn(id, parent).catch(() => "")) ? {} : undefined;
}

/** What an erase is doing, in fixed words: the parent names the one it waited on when the erase never ends. */
export type EraseStep = "others" | "origin";

/**
 * Erases this origin whole, the sandbox's own records and the boot page's cache too, and its companion origin
 * (companion.ts). The service worker goes with it: the next app opened here registers it again. Both at once: the
 * companion erase is given up on in seconds (companion.ts), so the whole erase ends well inside the parent's wait.
 * The steps say what is still awaited: the companion origin, then this one.
 */
export async function eraseCopy(onStep?: (step: EraseStep) => void): Promise<void> {
  onStep?.("others");
  const here = eraseOrigin();
  // Awaited with the companion, so its failure isn't left unhandled while it finishes.
  await Promise.all([eraseCompanion(location.origin), here.catch(() => {})]);
  onStep?.("origin");
  await here;
}
