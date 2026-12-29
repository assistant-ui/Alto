import { useEffect, useRef, useState } from "react";
import { placesCaret } from "./build-moves";
import { letGo } from "../../runtime/sandbox/frame-focus";
import { placeGoneText, whilePlaceGone } from "./place-gone";
import { Icon } from "../../components/icon";
import { ghostButton } from "../../components/button";
import { frameNotice } from "../../components/looks";
import { Marked } from "../../components/file-name";

/** `name`: the app whose new page is shown. `said`: that page didn't put a caret in a field itself, so the person hears that theirs is gone. */
type Gone = { name: string; said: boolean };

/**
 * For who shows an app's frame, which may go with the person's place in it (apps/updates/place-gone.ts): `gone(name)` as it goes,
 * and where it would give the new page the keyboard, `give(focus)`, by the table in runtime/sandbox/frame-focus.ts: that page may
 * put the caret back itself, as one does that keeps what was written (Chat). `name`, once the notice is due. `keyboard:
 * false`: this one never gives it. `away()`: the person is elsewhere, or works beside this frame: it gets the keyboard
 * as ever when they come to it.
 */
export function usePlaceGone(frame: () => HTMLIFrameElement | null | undefined, shown: boolean, { keyboard = true } = {}) {
  const [at, setAt] = useState<Gone>();
  const now = useRef<Gone>(undefined);
  const left = useRef(false);
  const latest = useRef({ frame, shown });
  latest.current = { frame, shown };
  const { current: act } = useRef({
    set: (next: Gone | undefined) => setAt((now.current = next)),
    gone(name: string) {
      left.current = false;
      act.set({ name, said: !keyboard });
    },
    back: () => act.set(undefined),
    away() {
      left.current = true;
      if (now.current && !now.current.said) act.set({ ...now.current, said: true });
    },
    is: () => !!now.current,
    give(focus: () => void) {
      const mine = now.current;
      const el = latest.current.frame();
      if (!mine || left.current || !el) return focus();
      if (mine.said) return;
      void placesCaret(el, focus, () => now.current !== mine || left.current).then((placed) => {
        if (now.current !== mine || left.current) return;
        if (placed) return act.back();
        // Not what they went on to meanwhile: a dialog, another field.
        if (document.activeElement === el || document.activeElement === document.body) letGo();
        act.set({ ...mine, said: true });
      });
    },
  });
  const any = !!at;
  useEffect(() => (any ? whilePlaceGone(() => latest.current.frame(), () => latest.current.shown, act.back) : undefined), [any, act]);
  return { name: at?.said ? at.name : undefined, ...act };
}

/** Why the caret isn't where it was, over the frame. */
export const PlaceGoneNotice = ({ name, onClose }: { name: string; onClose: () => void }) => (
  <div className={frameNotice} role="status" data-place-gone>
    <span><Marked names={[name]}>{placeGoneText(name)}</Marked></span>
    <button type="button" className={ghostButton} aria-label="Close" onClick={onClose}>
      <Icon name="cancel-01" size={14} />
    </button>
  </div>
);
