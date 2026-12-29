// /explore: the person's store opens in a tab of its own, an app they picked or Explore (lib/store-role.ts). With neither, and
// for someone signed out, it is the shell's own page. That page shows, too, until it is known who holds the role, the first
// time Explore is opened on a device (the app is added behind it, for the next time, so nobody waits for a list), and once
// Explore didn't open, or the person chose the page over a store that didn't.
import { Name } from "../components/file-name";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { docsLink } from "../../explore/explore";
import { appLoading, appMessage } from "../components/looks";
import { PageSkeleton } from "../components/skeleton-reveal";
import { openApp } from "../files/opening/open-app";
import { openAt } from "../lib/opening";
import { addRoleApp } from "../apps/catalog/catalog";
import { EXPLORE_ENTRY, isExploreApp } from "../lib/public-apps";
import { STORE_WAIT_MS, giveUpStore, storeRole } from "../lib/store-role";
import { StoreInstead } from "./app-view";
import { Explore } from "./explore";

export function StoreOpen() {
  const navigate = useNavigate();
  const store = storeRole.use();
  /** Explore isn't on this device yet: this visit is the page's. */
  const [first, setFirst] = useState(false);
  /** Why a store the person picked can't open. Explore gives way to the page by itself. */
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    // An old link to the docs, which the page follows.
    if (!store || first || docsLink()) return;
    if (!store.app) {
      setFirst(true);
      // One that can't be added now is tried again the next time.
      if (EXPLORE_ENTRY) void addRoleApp(EXPLORE_ENTRY).catch(() => {});
      return;
    }
    const { id: appId } = store.app;
    let gone = false;
    setProblem(undefined);
    const fail = (why: string) => {
      if (!gone) isExploreApp(store.did) ? giveUpStore() : setProblem(why);
    };
    const late = setTimeout(() => fail("It doesn't answer."), STORE_WAIT_MS);
    void openApp(appId)
      .then((id) => !gone && id && openAt({ id, path: "/" }, (to) => navigate(to, { replace: true })))
      .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
      clearTimeout(late);
    };
    // Its app read again is no second open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store?.did, first]);
  if (!store?.app || first || docsLink()) return <Explore />;
  return problem ? (
    <div className={appMessage} role="alert">
      <h2><Name>{store.name}</Name> can&apos;t open</h2>
      <p>{problem}</p>
      <StoreInstead onPress={giveUpStore} />
    </div>
  ) : (
    <div className={`${appMessage} ${appLoading}`} role="status" aria-label={`Opening ${store.name}`}>
      <PageSkeleton />
    </div>
  );
}
