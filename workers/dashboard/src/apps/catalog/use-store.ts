import { KindIcon } from "alto-ui/kit/file-kind";
import { createElement, useEffect, useMemo, useState } from "react";
import { copiesOf } from "../../../app-moves";
import type { InShell } from "../../../explore/explore";
import type { App } from "../../../explore/app-details";
import { listApps, onAppsChanged } from "../records/store";
import type { AppSummary } from "../records/model";
import { mine as added } from "../records/brought";
import { loadCatalog, loadUnpublished, storeApp, type CatalogApp } from "./catalog";
import { useAccount } from "../../account/session";
import { addedByPerson } from "../../runtime/permissions/first-open";
import { failed } from "../../shell/panels/say";
import { useRemovals } from "../records/remove-app";
import { rowsBeside } from "./store-lists";
import type { useAdding } from "./use-adding";
import { useOpenApp } from "../../files/opening/use-open-app";

/**
 * The store behind the page's list, signed in: an app's + adds it to the person's apps, right there, and says so; one that
 * is here has a menu. Undefined for a guest, whose + goes to Home or to sign-in as on the landing page.
 * `add`: useAdding's, which the page shares with a guest's +. The page's own list is everyone's. What only the team sees is among it for whoever may read it, marked.
 */
export function useStore(add: ReturnType<typeof useAdding>["add"]): (NonNullable<InShell["store"]> & { /** The person's own copy of it. */ copy: (app: Pick<App, "did">) => AppSummary | undefined; /** The list, and what of it is here, are still being read. */ coming: boolean }) | undefined {
  const signedIn = useAccount().status === "signed-in";
  const { launch } = useOpenApp(failed);
  const [catalog, setCatalog] = useState<CatalogApp[]>();
  const [unpublished, setUnpublished] = useState<CatalogApp[]>([]);
  const [all, setMine] = useState<AppSummary[]>([]);
  const [coming, setComing] = useState(true);
  const { removing } = useRemovals();
  const mine = useMemo(() => copiesOf(all.filter((a) => !removing.has(a.id))), [all, removing]);
  useEffect(() => {
    if (!signedIn) return;
    let stale = false;
    // Neither is told of here: a + that needs the catalog reads it again, and says why it can't.
    const reads = [
      loadCatalog().then((list) => !stale && setCatalog(list), () => {}),
      loadUnpublished().then((list) => !stale && setUnpublished(list), () => {}),
    ];
    const read = () => listApps().then((list) => !stale && setMine(added(list)), () => {});
    void Promise.all([...reads, read()]).then(() => !stale && setComing(false));
    const off = onAppsChanged(read);
    return () => {
      stale = true;
      off();
      setCatalog(undefined);
      setUnpublished([]);
      setComing(true);
    };
  }, [signedIn]);
  const more = useMemo(() => rowsBeside(catalog ?? [], unpublished, mine), [catalog, unpublished, mine]);
  if (!signedIn) return undefined;
  const entry = (list: CatalogApp[], did: string) => [...list, ...unpublished].find((c) => c.id === did);
  const install = async ({ did, name }: App) => {
    const c = entry(catalog ?? (await loadCatalog()), did);
    if (!c) throw new Error(`${name} isn't open to your account yet.`);
    // Theirs from now on, also when a link had brought it here.
    await addedByPerson((await storeApp(c)).id);
  };
  return {
    coming,
    more,
    catalog: catalog && { href: "/apps/catalog.json", icon: createElement(KindIcon, { path: "catalog.json" }) },
    copy: ({ did }) => mine(did),
    has: ({ did }) => !!mine(did),
    add: (app) => void add(app, () => install(app)),
    open: ({ did }) => void launch(mine(did)!.id),
  };
}
