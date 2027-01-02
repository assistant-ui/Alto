import { missed, useOpeningRetry } from "../files/opening/retry";
import { useEffect, useState } from "react";
import { SkeletonWait } from "../components/skeleton-reveal";
import { useNavigate, useParams } from "react-router";
import { liveFileInfo } from "../files/livefile/cloud";
import { findOrCreateLiveFile } from "../files/livefile/create";
import { updateLiveFile } from "../files/livefile/records";
import { offered } from "../apps/install/offered";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { relaunchTab } from "../shell/tabs/tabs";
import { FILE_ID_RE, FILE_KEY_RE, GC_DAYS } from "../files/livefile/protocol";
import { appForLink } from "./share-open";
import { pageWait, shareOpen } from "../components/looks";

// A live file link: /f/<id>#k=<key>.
//
// No sign-in and no owner: the key in the #fragment is the capability. The
// file names its app; this device gets the app like any link (ShareOpen's
// appForLink: the cloud's build, else the publisher's feed, always
// verified), keeps one file for the link (in Recent) and opens it in a tab.
// The app loads and saves the file's data in the cloud (alto.liveText()).
export function FileOpen() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const { wait, notice } = useOpeningRetry(id);
  const [attempt, setAttempt] = useState(0);
  // Back from a sign-in, the page's start has already put back the #k the redirect dropped.
  const [key] = useState(() => /^#k=([A-Za-z0-9_-]+)$/.exec(window.location.hash)?.[1]);

  useEffect(() => {
    let dead = false;
    (async () => {
      if (!FILE_ID_RE.test(id) || !key || !FILE_KEY_RE.test(key)) throw new Error("This link is incomplete. Ask for it again.");
      let info: Awaited<ReturnType<typeof liveFileInfo>>;
      try {
        info = await liveFileInfo(id, key);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "not-found") throw new Error(`This file doesn't exist, or the link is incomplete. Files from links like this are deleted after ${GC_DAYS} days unopened.`);
        throw e;
      }
      if (!parseDid(info.app)) throw new Error("This link is broken. Ask for it again.");
      // Its app is its maker's word, as a link's is: the person must be one who may add it.
      // The link without its key: what the app record remembers as its source.
      const where = `${window.location.origin}/f/${id}`;
      const app = await appForLink(info.app, info.hash ?? undefined, where, offered);
      // Found or made in one step: this effect runs twice in development.
      const liveFile = await findOrCreateLiveFile(app, (files) => files.find((g) => g.live?.id === id), { live: { id, key }, from: "link" });
      if (liveFile.live?.key !== key) await updateLiveFile(liveFile.id, { live: { id, key } });
      if (dead) return;
      // No launchLinks: sign-in comes back to the file here, whose record has the key this link has.
      relaunchTab(liveFile.id);
      navigate(`/apps/${liveFile.id}`, { replace: true });
    })().catch((e: unknown) => !dead && (missed(e) ? wait(() => setAttempt((n) => n + 1), e.message) : setError(e instanceof Error ? e.message : String(e))));
    return () => {
      dead = true;
    };
  }, [id, key, navigate, attempt, wait]);

  if (error) {
    return (
      // .main is a flex row: fill it, or the sheet sits at the left.
      <div className={shareOpen} role="alert">
        <h2>Can't open this file</h2>
        <p>{error}</p>
      </div>
    );
  }
  return notice || (
    <SkeletonWait label="Opening the file" className={pageWait} />
  );
}
