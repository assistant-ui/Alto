// The apps a person hasn't added, as the shell lists them beside their own: Apps and
// Search.
import { useEffect, useMemo, useState } from "react";
import { copiesOf } from "../../../app-moves";
import { getHomeLayout } from "../../shell/home/layout";
import type { AppSummary } from "../records/model";
import { useAssistant } from "../../agents/assistant/assistant";
import { catalogEntry, openStoreApp, storeApp, useStoreAccess } from "./catalog";
import { useAccount } from "../../account/session";
import { addedByPerson } from "../../runtime/permissions/first-open";
import type { OpenAt } from "../../shell/tabs/opening";
import { addOther, openOther, otherLists, othersOf } from "./other-apps";
import { STARTERS, isExploreApp } from "./public-apps";
import { useStorePlace } from "./store-role";

/** An app that isn't the person's yet: the first open adds it, as Home's and Library's do. */
export interface Other {
  did: string;
  name: string;
  icon?: string;
  description?: string;
  open: () => Promise<string | OpenAt | undefined>;
  add: () => Promise<unknown>;
}

/**
 * The ones that aren't among `apps`: what the store lists for this person and what their other devices have, as in Library, or signed out the ones that work so. Not one with no build yet, nor the store itself or the assistant (useApps).
 * Read once `apps` are, and while `on`; `coming`: not all are read yet. `failed`: the store's couldn't be, which the person may have.
 */
export function useOthers(apps: AppSummary[] | undefined, on = true): { others: Other[]; coming: boolean; failed: boolean } {
  const account = useAccount().status;
  const here = useMemo(() => copiesOf(apps ?? []), [apps]);
  const guest = account === "signed-out" || account === "unavailable";
  const store = useStorePlace().did;
  const assistant = useAssistant()?.did;
  const may = useStoreAccess();
  const [others, setOthers] = useState<Other[]>([]);
  const [read, setRead] = useState<boolean | "failed">(false);
  useEffect(() => {
    if (!on || !apps || account === "loading") return;
    if (guest) {
      const starters = STARTERS.flatMap((raw) => catalogEntry(raw) ?? []).filter((c) => !here(c.id));
      setOthers(starters.map((c) => ({ did: c.id, name: c.name, icon: c.icon, description: c.description, open: () => openStoreApp(c), add: () => storeApp(c).then(({ id }) => addedByPerson(id)) })));
      return setRead(true);
    }
    let timer: number | undefined;
    let stale = false;
    const ask = async () => {
      const [{ read: lists, coming }, home] = await Promise.all([otherLists(), getHomeLayout()]);
      if (stale) return;
      setOthers(
        othersOf(lists, apps, home).flatMap(({ key, did, name, icon, description, soon }) =>
          soon || did === store || did === assistant || isExploreApp(did) ? [] : [{ did, name, icon, description, open: () => openOther(key), add: () => addOther(key) }],
        ),
      );
      setRead(coming ? false : lists ? true : "failed");
      if (coming) timer = window.setTimeout(tell, 500);
    };
    const tell = () => void ask().catch(() => !stale && setRead("failed"));
    tell();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [on, apps, account, guest, store, assistant, here]);
  // One added since they were read is the person's.
  return { others: useMemo(() => others.filter((o) => !here(o.did)), [others, here]), coming: on && !!apps && !read, failed: on && may && read === "failed" };
}
