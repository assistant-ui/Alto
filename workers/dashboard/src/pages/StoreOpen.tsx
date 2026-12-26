// /explore: the person's store opens in a tab of its own, an app they picked or Explore (lib/store-role.ts). With neither, and
// for someone signed out, it is the shell's own page. That page shows, too, until it is known who holds the role, and the first
// time Explore is opened on a device: the app is added behind it, for the next time, so nobody waits for a list.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { appLoading, appMessage } from "../components/looks";
import { ghostButton } from "../components/Button";
import { PageSkeleton } from "../components/SkeletonReveal";
import { openApp } from "../lib/files";
import { openAt } from "../lib/opening";
import { storeRole } from "../lib/store-role";
import { Explore } from "./Explore";

export function StoreOpen() {
  const navigate = useNavigate();
  const store = storeRole.use();
  const [problem, setProblem] = useState<string>();
  /** It can't open: the shell's page stands in, once the person says so. */
  const [instead, setInstead] = useState(false);
  /** Explore isn't on this device yet: this visit is the page's. */
  const [first, setFirst] = useState(false);
  useEffect(() => {
    if (!store || instead || first) return;
    if (!store.app) {
      setFirst(true);
      // One that can't be added now is tried again the next time.
      void storeRole.addOwn().catch(() => {});
      return;
    }
    const { id: appId } = store.app;
    let gone = false;
    setProblem(undefined);
    void (async () => {
      const id = await openApp(appId);
      if (!gone && id) openAt({ id, path: "/" }, (to) => navigate(to, { replace: true }));
    })().catch((e: unknown) => !gone && setProblem(e instanceof Error ? e.message : String(e)));
    return () => void (gone = true);
    // Its app read again is no second open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store?.did, instead, first]);
  if (!store?.app || instead || first) return <Explore />;
  return problem ? (
    <div className={appMessage} role="alert">
      <h2>{store.name} can&apos;t open</h2>
      <p>{problem}</p>
      <button type="button" className={ghostButton} onClick={() => setInstead(true)}>
        Use Alto&apos;s own list
      </button>
    </div>
  ) : (
    <div className={`${appMessage} ${appLoading}`} role="status" aria-label={`Opening ${store.name}`}>
      <PageSkeleton />
    </div>
  );
}
