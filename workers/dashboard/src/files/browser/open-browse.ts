// Browse opened at a place of its own, by its address (apps/browse/src/main.tsx placeAt): a folder on Home, where a
// file in the sidebar is, the drafts, and an old link to Library (pages/browse-open.tsx). For a person who removed Browse,
// opening one adds it again. Trash has a page of the shell's own too (pages/trash.tsx).
import { copyOf } from "../../../app-moves";
import { listApps } from "../../apps/records/store";
import { catalogEntry, storeApp } from "../../apps/catalog/catalog";
import { openApp } from "../opening/open-app";
import type { OpenAt } from "../../lib/opening";
import { BROWSE_ENTRY } from "../../lib/public-apps";
import { untilRemoved } from "../../lib/remove-app";
import { looksUp } from "../../platform/telemetry/timing-watch";

/** The path in Browse of a location, or of a folder in it. */
export const browseAt = (host: string, folder = "") => `/?${new URLSearchParams({ host, folder })}`;

/** Browse at `path`, to open as any file is (opening.ts openAt): adds Browse where it isn't here. Undefined as openApp has it. */
export async function openBrowse(path: string): Promise<OpenAt | undefined> {
  const found = looksUp();
  await untilRemoved(BROWSE_ENTRY.id);
  const app = copyOf(await listApps(), BROWSE_ENTRY.id) ?? (await storeApp(catalogEntry(BROWSE_ENTRY)!));
  const id = found(await openApp(app.id));
  return id === undefined ? undefined : { id, path };
}
