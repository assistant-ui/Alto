// /library, which was a page of the shell's own until Dec 26, 2026: Browse has all of it now, so an old link to it opens
// Browse in a tab, at the place the link names.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { PageSkeleton } from "../components/skeleton-reveal";
import { ghostButton } from "../components/button";
import { appLoading, appMessage } from "../components/looks";
import { browseAt, openBrowse } from "../files/browser/open-browse";
import { openAt } from "../lib/opening";

/** The page's tabs that are places in Browse, by the same names (apps/browse/src/main.tsx placeAt). */
const LISTS = ["apps", "files", "drafts"];

export function BrowseOpen() {
  const { tab, host, folder } = useParams();
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string>();
  const [turn, setTurn] = useState(0);
  const path = host ? browseAt(host, folder) : tab && LISTS.includes(tab) ? `/?${tab}` : "/";
  useEffect(() => {
    let gone = false;
    setProblem(undefined);
    openBrowse(path).then(
      (at) => !gone && at && openAt(at, (to) => navigate(to, { replace: true })),
      (e: unknown) => !gone && setProblem(e instanceof Error ? e.message : String(e)),
    );
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, turn]);
  return problem ? (
    <div className={appMessage} role="alert">
      <p>{problem}</p>
      <button type="button" className={ghostButton} onClick={() => setTurn((n) => n + 1)}>
        Try again
      </button>
    </div>
  ) : (
    <div className={`${appMessage} ${appLoading}`} role="status" aria-label="Opening Library">
      <PageSkeleton />
    </div>
  );
}
