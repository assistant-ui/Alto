import { useEffect, useRef, useState } from "react";
import { useAccount } from "../../account/session";
import { leaveDrafts, leftDrafts, LEFT_DRAFTS } from "./drafts-left";
import { listApps } from "../../apps/records/store";
import { allLiveFiles, onLiveFilesChanged } from "../livefile/records";
import { liveFileTitle } from "../livefile/names";
import { failed, say } from "../../lib/say";
import { ghostButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { sheetLook } from "../../components/looks";
import { claimDrafts, deleteDrafts, guestDrafts } from "./cloud-drafts";
import { Name } from "../../components/file-name";

/** After the drafts open in the tab of the sign-in have gone to the account (files/drafts/cloud-drafts.ts claimOpen). */
const SETTLED_MS = 2_500;

/**
 * Somebody signed in where drafts were made without an account that weren't open in the tab they signed in from: whose they
 * are, only they can say, so each is named. Asked once of each person. Closed, they stay this browser's, and are deleted as any such draft is.
 */
export function GuestDrafts() {
  const account = useAccount();
  const person = account.status === "signed-in" && account.guest ? account.user : undefined;
  const user = person?.id;
  const [drafts, setDrafts] = useState<{ id: string; name: string; app?: string; known: boolean }[]>([]);
  const ids = drafts.map((d) => d.id);
  const setIds = (left: readonly string[]) => setDrafts((all) => all.filter((d) => left.includes(d.id)));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setIds([]);
    if (!user) return;
    let live = true;
    const timer = setTimeout(() => {
      void guestDrafts().then(
        async (there) => {
          const asks = there.filter((d) => !leftDrafts(user).includes(d.id));
          const [files, apps] = await Promise.all([allLiveFiles(), listApps()]);
          if (!live) return;
          setDrafts(
            asks.map(({ id, app: did }) => {
              const app = apps.find((a) => a.bundleId === did);
              const file = files.find((g) => g.actor === id);
              const name = file && app ? liveFileTitle(file, app) : (app?.name ?? "Untitled");
              return { id, name, known: !!file, ...(app && app.name !== name && { app: app.name }) };
            }),
          );
        },
        () => {},
      );
    }, SETTLED_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [user]);
  // Answered in another tab.
  const asked = useRef(drafts);
  asked.current = drafts;
  useEffect(() => {
    if (!user) return;
    const look = async () => {
      if (!asked.current.length) return;
      const files = await allLiveFiles();
      const open = (d: { id: string; known: boolean }) => !leftDrafts(user).includes(d.id) && (!d.known || files.some((g) => g.actor === d.id && g.guest));
      setIds(asked.current.filter(open).map((d) => d.id));
    };
    const off = onLiveFilesChanged(() => void look());
    const stored = (e: StorageEvent) => e.key === LEFT_DRAFTS && void look();
    addEventListener("storage", stored);
    return () => {
      off();
      removeEventListener("storage", stored);
    };
  }, [user]);
  if (!person || !user || !ids.length) return null;
  const one = ids.length === 1;
  const close = () => {
    leaveDrafts(user, ids);
    setIds([]);
  };
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .then(() => setIds([]), failed)
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      className={sheetLook}
      dismissOnBackdrop={!busy}
      onCancel={(e) => busy && e.preventDefault()}
      onClose={close}
      heading={one ? "Add a draft to your account?" : `Add ${ids.length} drafts to your account?`}
      description={
        <>
          <ul className="mb-3 max-h-40 list-disc overflow-y-auto pl-5">
            {drafts.map((d) => (
              <li key={d.id} className="break-words">
                <Name>{d.name}</Name>
                {d.app && <> in <Name>{d.app}</Name></>}
              </li>
            ))}
          </ul>
          <p>{one ? "It was" : "They were"} made in this browser before you signed in. If {one ? "it isn't" : "they aren't"} yours, leave {one ? "it" : "them"}: drafts are deleted 24 hours after they were last open.</p>
        </>
      }
      actions={
        <>
          <button className={ghostButton} autoFocus disabled={busy}>
            Not now
          </button>
          <button type="button" className="danger" disabled={busy} onClick={() => run(() => deleteDrafts(ids).then(() => say(one ? "Draft deleted" : "Drafts deleted")))}>
            {one ? "Delete it" : "Delete them"}
          </button>
          <button type="button" disabled={busy} aria-busy={busy} onClick={() => run(() => claimDrafts(person, ids))}>
            {one ? "Add it" : "Add them"}
          </button>
        </>
      }
    />
  );
}
