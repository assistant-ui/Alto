// A page's copy of an app, as the boot page (boot.ts) and the erase page (erase-page.ts) both know it: whether this
// origin is that copy for its parent, and erasing it whole.
import { chainOf, labelIn, labelInChain, takesSalt } from "../../dashboard/src/lib/swbn/identity";
import { eraseCompanion } from "./companion";
import { eraseOrigin } from "./erase";
import { fromOldOrigin } from "./move";
import { openStore, writeMoved } from "./store";

/**
 * Whether `label` (this origin's) is `parent`'s copy of `id`: labelIn(id, parent) or, salted with the app's `key` from
 * the parent's salt, labelInChain(id, chainOf(parent, key)), which comes back as `chain`. Undefined when it isn't.
 */
export async function copyOf(label: string | undefined, id: string, parent: string, key: string | undefined): Promise<{ chain?: string } | undefined> {
  if (!label) return undefined;
  if (key && takesSalt(id)) {
    const chain = await chainOf(parent, key);
    if (label === (await labelInChain(id, chain).catch(() => ""))) return { chain };
  }
  return label === (await labelIn(id, parent).catch(() => "")) ? {} : undefined;
}

/** What an erase is doing, in fixed words: the parent names the one it waited on when the erase never ends. */
export type EraseStep = "others" | "origin";

/**
 * Erases this origin whole, the sandbox's own records and the boot page's cache too, its companion origin
 * (companion.ts) and what its origin from before AUI-941 kept, which would otherwise move in later (move.ts). The service
 * worker goes with it: the next app opened here registers it again. The old origin and the companion are asked at once,
 * each given up on in seconds (move.ts, companion.ts), so the whole erase ends well inside the parent's wait.
 */
export async function eraseCopy(onStep?: (step: EraseStep) => void): Promise<void> {
  onStep?.("others");
  const [dropped] = await Promise.all([fromOldOrigin(true).catch(() => false), eraseCompanion(location.origin)]);
  onStep?.("origin");
  await eraseOrigin();
  // The old origin couldn't be reached: this one never takes its data, which stays there unreachable.
  if (!dropped) await openStore().then((db) => writeMoved(db).finally(() => db.close()));
}
