import { onPageBack } from "alto-ui/on-page-away";
import { useEffect, useLayoutEffect, useState } from "react";
import { guestOf, useAccount } from "../../account/session";
import { signIn } from "../../account/sign-in/sign-in";
import { activeAppId } from "../../shell/tabs/navigation/addresses";
import { KEEP } from "./drafts";
import { DraftBar } from "./save-bar";
import { DRAFT_GONE, DRAFT_LASTS, DRAFT_LOST, GUEST_REFUSED, type Refused } from "../../lib/guest";
import { liveFileTitle } from "../livefile/names";
import type { LiveFile } from "../livefile/records";
import type { InstalledApp } from "../../apps/records/model";
import { draftGone, signInFrom } from "./guest-files";
import { ConfirmDialog } from "../../components/home-sheets";
import { Icon } from "../../components/icon";
import { ghostButton } from "../../components/button";

/** The drafts whose words were closed, on this device: they aren't said again of the same one, only a line over its page stays. */
const CLOSED = "alto:draft-words-closed";
/**
 * The words as a line of their own before the page, as DraftBar is: they take their room from the page and cover none of
 * it, so nothing an app shows or offers at its top lies under them. Closing them gives the room back. On a phone: the words
 * over the width with Close beside them, and Sign in below.
 */
export const noticeLook = "-order-1 flex-none flex items-center gap-1 min-h-10 py-1 pl-4 pr-1.5 border-b border-line bg-background text-ui leading-ui text-foreground [&>span]:flex-1 [&>span]:min-w-0 [&>span]:text-pretty max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-1 max-sm:gap-y-0.5 max-sm:py-2";
const closedIds = (): string[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};

/** How often a draft left open is asked about, at most. */
const LOOK_MS = 10 * 60_000;
/** And one whose page had no answer from it. */
const LOST_MS = 10_000;

/** Only while the deletion notice is in front. Safari's hand-off must start with the press, before any wait. */
const deleted = new Map<string, string>();
export function signInFromMenu() {
  const id = activeAppId(location.pathname);
  const actor = id && deleted.get(id);
  signIn(undefined, id && actor ? { id, actor } : true);
}

/**
 * Over the page of a draft made without an account (lib/guest.ts): how long it lasts, or why it couldn't be made, each with
 * Sign in, which comes back to it; and the question Save asks of it (files/drafts/drafts.ts saveTab). `shown`: its pane is in front, for the look whether a draft left open is still there.
 */
export function GuestDraft({ id, app, liveFile, shown }: { id: string; app: InstalledApp; liveFile: LiveFile; shown: boolean }) {
  const guest = guestOf(useAccount());
  const [refused, setRefused] = useState<Refused>();
  const [asked, setAsked] = useState(false);
  const [closed, setClosed] = useState(() => closedIds().includes(id));
  useEffect(() => {
    const onRefused = (e: Event) => {
      const { file, why } = (e as CustomEvent<{ file: string; why?: Refused }>).detail;
      if (file === id) setRefused(why);
    };
    const onKeep = (e: Event) => (e as CustomEvent<string>).detail === id && setAsked(true);
    window.addEventListener(GUEST_REFUSED, onRefused);
    window.addEventListener(KEEP, onKeep);
    return () => {
      window.removeEventListener(GUEST_REFUSED, onRefused);
      window.removeEventListener(KEEP, onKeep);
    };
  }, [id]);
  // A tab left open for long: its draft may have been deleted meanwhile (workers/cloud/files/guests/guest.ts). Asked as it is looked at again.
  const [missing, setMissing] = useState<string>();
  const draft = !!liveFile.guest;
  const gone = draft && !!missing && missing === liveFile.actor;
  useLayoutEffect(() => {
    if (!shown || !gone || refused) return;
    deleted.set(id, missing);
    return () => void deleted.delete(id);
  }, [id, shown, gone, missing, refused]);
  useEffect(() => {
    if (!draft || !shown) return;
    let asked = Date.now();
    let live = true;
    const look = () => {
      if (Date.now() - asked < LOOK_MS) return;
      asked = Date.now();
      void draftGone(id).then((actor) => live && setMissing(actor), () => {});
    };
    const stop = onPageBack(look);
    return () => {
      live = false;
      stop();
    };
  }, [id, draft, shown]);
  // Its page had no answer from it: asked at once, whichever tab is in front, as the page may not ask again.
  useEffect(() => {
    if (!draft) return;
    let asked = -Infinity;
    let live = true;
    const lost = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id || Date.now() - asked < LOST_MS) return;
      asked = Date.now();
      void draftGone(id).then((actor) => live && setMissing(actor), () => {});
    };
    window.addEventListener(DRAFT_LOST, lost);
    return () => {
      live = false;
      window.removeEventListener(DRAFT_LOST, lost);
    };
  }, [id, draft]);
  const keep = () => void signInFrom(id);
  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(CLOSED, JSON.stringify([...closedIds().filter((d) => d !== id), id].slice(-20)));
    } catch {
      // For this visit only.
    }
  };
  const words = refused ? (draft ? refused.message : `Not saved yet. ${refused.message}`) : gone ? "This draft was deleted. What you see is only in this page." : (liveFile.guest && guest && !closed) ? `Draft. ${DRAFT_LASTS}` : undefined;
  return (
    <>
      {/* Before the page, which stands before this in the pane. In the layout whichever tab is in front, or the page would change its size with each switch. */}
      {!words && liveFile.guest && guest && (
        <DraftBar className="-order-1" action="Sign in to keep it" onPress={keep} data-guest-draft="closed">
          This draft isn&apos;t kept
        </DraftBar>
      )}
      {/* In the layout whichever tab is in front, as the line above. */}
      {words && (
        <div className={noticeLook} role="status" data-guest-draft={refused ? "refused" : gone ? "gone" : "lasts"}>
          <span>{words}</span>
          {/* Nor would a sign-in stay without cookies. */}
          {refused?.code !== "guest-cookies" && (
            <button type="button" className={`${ghostButton} max-sm:row-start-2 max-sm:justify-self-start max-sm:-ml-2.5`} onClick={keep}>
              {refused ? "Sign in" : "Sign in to keep it"}
            </button>
          )}
          {!refused && !gone && (
            <button type="button" className={`${ghostButton} max-sm:row-start-1 max-sm:col-start-2 max-sm:self-start`} aria-label="Close" onClick={close}>
              <Icon name="cancel-01" size={14} />
            </button>
          )}
        </div>
      )}
      {asked && <ConfirmDialog title={`Sign in to keep ${liveFileTitle(liveFile, app)}`} text={DRAFT_GONE} action="Sign in" harmless onClose={() => setAsked(false)} onConfirm={keep} />}
    </>
  );
}
