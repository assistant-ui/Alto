import { parseDid } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { openPage } from "../../../../../packages/shell/src/external-link";
import { onAccount, personNow, signOutUnderWay } from "../../account/session";
import { publisherLabel } from "../../apps/catalog/publisher";
import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { appManifest } from "../../apps/bundles/manifest";
import { getApp, invalidateApps, listApps, onAppsChanged } from "../../apps/records/store";
import { chooseScreen, chosen, onChoiceChanged } from "../../apps/records/screen-choices";
import { openApp } from "../../files/opening/open-app";
import { fileShellCount } from "../../platform/telemetry/error-filing";
import { failed as openFailed } from "../../shell/panels/say";
import { OPEN_LIVE_FILE } from "../../shell/shell-actions";
import { stillHere } from "../../shell/tabs/navigation/still-here";
import { SCREEN_APPS } from "./app-screen-hosts";
import { pushLog } from "./logs";
import type { EmbedShell } from "./embeds";
import { dataSlot as slot } from "./screens";

function allowed(app: AppSummary) {
  return !app.brought && !app.remote && Object.hasOwn(SCREEN_APPS, app.bundleId);
}

export function dataSlot(shell: EmbedShell<InstalledApp>) {
  return slot<AppSummary, InstalledApp>({
    async listApps() { return (await listApps()).filter(allowed); },
    async getApp(id) {
      const app = await getApp(id);
      // Pin URL installs too. A newer bundle may no longer list this path, type and action.
      return app && allowed(app) ? { ...app, screens: appManifest(app).screens, followsUrl: undefined } : undefined;
    },
    invalidateApps, onAppsChanged,
    maker(app) {
      const did = parseDid(app.bundleId);
      return did?.method === "web" ? did.host : publisherLabel(app).text;
    },
    personNow, signOutUnderWay, onAccount,
    chosen, chooseScreen, onChoiceChanged,
    open(app, current) {
      const still = stillHere();
      void openApp(app.id).then((id) => {
        if (id && current() && still()) window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
      }, (e) => { if (current() && still()) openFailed(e); });
    },
    offer(wish) {
      const did = parseDid(wish)?.id;
      if (did && Object.hasOwn(SCREEN_APPS, did)) return { name: SCREEN_APPS[did], get: () => openPage("/a/" + encodeURIComponent(did)) };
    },
    warn: (id, text) => pushLog(id, { level: "warn", text, time: Date.now() }),
    count: (event) => fileShellCount(event, 1),
    mount: shell.mount,
  });
}
