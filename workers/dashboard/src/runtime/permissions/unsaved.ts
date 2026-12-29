// A permission answer that couldn't be saved with no page of its own left to say so (closed right after the click, say)
// is told the next time Alto is open, with the way to set it again, and filed (decisions.ts onUnsaved).
import { listApps } from "../../apps/records/store";
import { onUnsaved, takesAway, type Decision } from "../../lib/decisions";
import { CAPABILITIES } from "./permissions";
import { openSettings } from "../../shell/settings/open";
import { shownName } from "../../lib/shown-name";
import { notice } from "../../lib/stale-chunks";

export function tellUnsaved(): void {
  onUnsaved(async (failed) => {
    const apps = await listApps().catch(() => []);
    const what = (d: Decision) => {
      const app = apps.find((a) => a.bundleId === d.did);
      return `${d.kind === "limit" ? "limit" : "answer"} on ${CAPABILITIES[d.cap].label}${app ? ` for ${shownName(app.name, app.bundleId)}` : ""}`;
    };
    for (const d of failed) {
      reportError(new Error(`A permission answer couldn't be saved: ${d ? `${d.kind}, ${d.cap}` : "an older page's"}`));
      const words = !d
        ? "Alto couldn't save one of your permission answers. Check them in Settings."
        : takesAway(d)
          ? `Alto hasn't saved your ${what(d)} yet. It holds in this browser, and Alto keeps trying.`
          : `Alto couldn't save your ${what(d)}. Set it again in Settings.`;
      notice(words, { label: "Settings", run: () => openSettings("permissions") });
    }
  });
}
