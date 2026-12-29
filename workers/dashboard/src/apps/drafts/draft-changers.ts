// Which apps may change a draft (alto.drafts, app-drafts.ts): the one that made it and those the person let in, by the
// DIDs they had then. What an app may do and what Alto calls it to the person go by this one rule (appNamed), on what is
// on this device alone: a draft is only here, and its preview waits for its changers' names before it starts.
import { listApps } from "../records/store";
import type { InstalledApp } from "../records/model";
import type { DevApp } from "../../developer/dev-store";
import { appNamed } from "../updates/identities";
import { shownName } from "../../lib/shown-name";

type Changed = Pick<DevApp, "madeBy" | "letIn">;
type App = Pick<InstalledApp, "bundleId" | "movedFrom" | "formerOrigins">;

const changers = (d: Changed): string[] => [...(d.madeBy ? [d.madeBy] : []), ...(d.letIn ?? [])];

export const madeBy = (app: App, draft: Changed): boolean => !!draft.madeBy && !!appNamed([app], draft.madeBy);
export const mayChange = (app: App, draft: Changed): boolean => changers(draft).some((did) => !!appNamed([app], did));

/** What Alto calls the app that had `did`; one removed since has no name left. */
async function nameOf(did: string): Promise<string> {
  const app = appNamed(await listApps(), did);
  return app ? shownName(app.name, app.bundleId) : "an app you removed";
}
/** The name of the app that made the draft; undefined for one made in Alto itself. */
export const makerName = async (draft: Changed): Promise<string | undefined> => (draft.madeBy ? nameOf(draft.madeBy) : undefined);
/** The names of the apps that may change it, "Chat and Maker"; undefined for none. */
export const changerNames = async (draft: Changed): Promise<string | undefined> => [...new Set(await Promise.all(changers(draft).map(nameOf)))].join(" and ") || undefined;
