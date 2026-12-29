import { useEffect, useState } from "react";
import { guestOf, useAccount } from "../../account/session";
import { KEEP } from "./drafts";
import { DRAFT_GONE, DRAFT_LASTS, GUEST_REFUSED, type Refused } from "../../lib/guest";
import { liveFileTitle } from "../livefile/names";
import type { LiveFile } from "../livefile/records";
import type { InstalledApp } from "../../apps/records/model";
import { draftGone, signInFrom } from "./guest-files";
import { ConfirmDialog } from "../../components/home-sheets";
import { Icon } from "../../components/icon";
import { ghostButton } from "../../components/button";
import { frameNotice } from "../../components/looks";

/** The drafts whose words were closed, on this device: they aren't said again of the same one. */
const CLOSED = "alto:draft-words-closed";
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

/**
 * Over the page of a draft made without an account (lib/guest.ts): how long it lasts, or why it couldn't be made, each with
 * Sign in, which comes back to it; and the question Save asks of it (files/drafts/drafts.ts saveTab). `shown`: its pane is in front.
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
  const [gone, setGone] = useState(false);
  const draft = !!liveFile.guest;
  useEffect(() => {
    if (!draft || !shown) return;
    let asked = Date.now();
    let live = true;
    const look = () => {
      if (document.visibilityState !== "visible" || Date.now() - asked < LOOK_MS) return;
      asked = Date.now();
      void draftGone(id).then((is) => live && setGone(is), () => {});
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [id, draft, shown]);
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
      {words && shown && (
        <div className={frameNotice} role="status" data-guest-draft={refused ? "refused" : gone ? "gone" : "lasts"}>
          <span>{words}</span>
          {/* Nor would a sign-in stay without cookies. */}
          {refused?.code !== "guest-cookies" && (
            <button type="button" className={ghostButton} onClick={keep}>
              {refused ? "Sign in" : "Sign in to keep it"}
            </button>
          )}
          {!refused && !gone && (
            <button type="button" className={ghostButton} aria-label="Close" onClick={close}>
              <Icon name="cancel-01" size={14} />
            </button>
          )}
        </div>
      )}
      {asked && <ConfirmDialog title={`Sign in to keep ${liveFileTitle(liveFile, app)}`} text={DRAFT_GONE} action="Sign in" harmless onClose={() => setAsked(false)} onConfirm={keep} />}
    </>
  );
}
