// Which of the apps an app says it was forked from (its manifest's alto.heritage) are told to others when it is published:
// the shell sends no more than these (developer/publish-dialog.tsx), and Mint publishes no more (workers/cloud/apps/publishing/mint-core.ts).
import { firstPartyDids } from "../../../app-moves";
import { parseHeritage, type Heritage } from "../../../../../packages/app-bundle/src/swbn/manifest";

/**
 * `heritage` without the apps that are only on their author's own device (a did:key): nobody else has them, so they are no
 * credit, and they aren't ours to tell. But three of Alto's own were a did:key until they moved (app-moves.ts
 * firstPartyDids): those are credited as they are now. Undefined when none is left.
 */
export function publicHeritage(heritage: unknown): Heritage[] | undefined {
  const left = parseHeritage(heritage)
    ?.map((h) => ({ ...h, did: firstPartyDids(h.did)[0]! }))
    .filter((h) => !h.did.startsWith("did:key:"));
  return left?.length ? left : undefined;
}
