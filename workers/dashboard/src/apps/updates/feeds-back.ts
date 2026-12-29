// Remove after Mar 15, 2027, with its call (updates.ts startUpdateChecks) and home-sync.ts accountApps.
import { listApps } from "../records/store";
import type { AppSummary } from "../records/model";
import { awayEntry, catalogEntry, loadCatalog, newestBuild, storeAsked } from "../catalog/catalog";
import { accountApps } from "../../shell/home/home-sync";
import { saveHosted } from "../install/install-hosted";
import { liveFilesOf } from "../../files/livefile/records";
import { FOR_EVERYONE } from "../../lib/public-apps";
import { storeChecked } from "./updates";
import { readBuild } from "../bundles/hosted";

/**
 * Until Dec 27, 2026 one failed read of its feed left an app following its address for good (catalog.ts storeApp): it gets its feed
 * back. Only one that storeApp made so, at the very address its entry names, in the store or on the person's Home in
 * their account. Whoever chose "Open by URL" keeps that: it left a file from a link (remote-apps.ts), or, over an app
 * that was here, its record of update checks, and storeApp's has neither.
 */
export async function giveFeedsBack(): Promise<void> {
  const lost: AppSummary[] = [];
  for (const app of await listApps()) {
    if (app.followsUrl && app.bundleUrl && !app.updates && !(await liveFilesOf(app.id)).some((f) => f.from === "link")) lost.push(app);
  }
  if (!lost.length) return;
  const named = [...FOR_EVERYONE.flatMap((raw) => catalogEntry(raw) ?? []), ...((await storeAsked()) ? await loadCatalog().catch(() => []) : []), ...(await accountApps()).map((a) => awayEntry(a))];
  for (const app of lost) {
    const entry = named.find((c) => c.feed && c.id === app.bundleId && c.bundle === app.bundleUrl);
    if (!entry) continue;
    try {
      const build = await newestBuild(entry);
      const read = build && (await readBuild(build.entry, entry.id));
      if (!read) continue;
      await saveHosted(read, { kind: "url", value: read.url });
      await storeChecked(app.id, build.entry, build.checked);
    } catch {
      // It is as it was, and the next scan tries again.
    }
  }
}
