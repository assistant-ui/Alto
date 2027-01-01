import { parseDid } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { openPage } from "../../../../../packages/shell/src/external-link";
import { onAccount, personNow, signOutUnderWay } from "../../account/session";
import { publisherLabel } from "../../apps/catalog/publisher";
import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { alreadyOffered } from "../../apps/install/offered";
import { appForLaunch } from "../../apps/updates/open";
import { fileAtHost } from "../../files/opening/host-file";
import { resolvePath } from "../../files/listing/cloud-tree";
import { pressedInAlto } from "../permissions/first-open";
import { addressPath, linkedFile, type FileAt } from "./embed-file";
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
import type { EmbedShell } from "../../../../../packages/shell/src/embeds";
import { unstable_dataSlot as slot } from "../../../../../packages/shell/src/screens";

const trusted = (app: Pick<AppSummary, "remote" | "bundleId">) => !app.remote && Object.hasOwn(SCREEN_APPS, app.bundleId);
/** Without a file named, a screen opens on its app's home file, of an app the person added. One with many files would be a guess. */
const onlyNamed = (app: AppSummary) => !app.home || !!app.brought;

/**
 * The file a screen is to run on, by its address or its link (/a/<DID>/<id>, the only one a file on another host has), as its
 * host answers the person here. The app's page and anything after "#" or "?" isn't the file and is left off. A link's DID is
 * only its word: the host says which app the file is of. The app comes here if it isn't, as for any file they open.
 */
async function fileAt(address: string) {
  const id = linkedFile(address, location.origin);
  let at: FileAt;
  if (id) {
    const found = await fileAtHost(id);
    if (!("file" in found)) return undefined;
    at = { app: found.file.app.did, id, role: found.file.role };
  } else {
    const path = addressPath(address, location.origin);
    if (!path) return undefined;
    at = await resolvePath(path);
  }
  if (!Object.hasOwn(SCREEN_APPS, at.app)) return undefined;
  const { appForLink } = await import("../../pages/share-open");
  const got = await appForLink(at.app, at.hash, address, alreadyOffered(at), !!at.hash);
  const app = await appForLaunch(got.id);
  return app && trusted(app) ? { app: ready(app), file: at.id, theirs: at.role !== "owner" } : undefined;
}
/** Pin URL installs too. A newer bundle may no longer list this path, type and action. */
const ready = (app: InstalledApp) => ({ ...app, screens: appManifest(app).screens, followsUrl: undefined, onlyNamed: onlyNamed(app) });

export function dataSlot(shell: EmbedShell<InstalledApp>) {
  return slot<AppSummary & { onlyNamed: boolean }, InstalledApp & { onlyNamed: boolean }>({
    async listApps() { return (await listApps()).filter(trusted).map((app) => ({ ...app, onlyNamed: onlyNamed(app) })); },
    async getApp(id) {
      const app = await getApp(id);
      return app && trusted(app) ? ready(app) : undefined;
    },
    fileAt,
    used: (app) => void pressedInAlto(app.id).catch(() => {}),
    invalidateApps, onAppsChanged,
    maker(app) {
      const did = parseDid(app.bundleId);
      return did?.method === "web" ? did.host : publisherLabel(app).text;
    },
    personNow, signOutUnderWay, onAccount,
    chosen, chooseScreen, onChoiceChanged,
    open(app, current, file) {
      const still = stillHere();
      void (file ? import("../../pages/share-open").then(({ fileForLink }) => fileForLink(app, file)).then((f) => f.id) : openApp(app.id)).then((id) => {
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
