import { Notification01Icon } from "@hugeicons/core-free-icons";
import { Icon as KitIcon } from "alto-ui/kit/icons";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAccountShown } from "../../account/person-here";
import { sawUpdate } from "../pwa";
import { useUpdate } from "../../apps/updates/update";
import { closeNotices, loadNotices, lookedAtNotices, toggleNotices, useNotices, useNoticesOpen, type Note } from "./use-notices";
import { LazyPart } from "../../components/error-boundary";
import { Tooltip } from "../../components/tooltip";

const loadPile = () => import("./notice-pile");
const NoticePile = lazy(() => loadPile().then((m) => ({ default: m.NoticePile })));
const NoticeList = lazy(() => loadPile().then((m) => ({ default: m.NoticeList })));

/** The person's notifications and a waiting new version of Alto, which is one of them; signed out, only that. */
function useAll() {
  const signedIn = useAccountShown().status === "signed-in";
  const update = useUpdate();
  const { notes, fresh } = useNotices();
  return { any: signedIn || !!update, notes: signedIn ? notes : [], update, fresh: fresh + (update && !update.seen ? 1 : 0) };
}

/** While they show, they are new no more. */
function useLookedAt(shown: boolean, notes: Note[] | undefined, update: ReturnType<typeof useUpdate>) {
  useEffect(() => {
    if (shown) void loadNotices();
  }, [shown]);
  const desktop = update?.desktop;
  // Also one that comes while they show.
  useEffect(() => {
    if (shown) lookedAtNotices();
  }, [shown, notes]);
  useEffect(() => {
    if (shown && desktop !== undefined) sawUpdate(desktop);
  }, [shown, desktop]);
}

/**
 * The notifications' button: the kit's icon button that has something new (.ib.is-fresh), blue
 * with a dot, at the right of Search wherever that is (searchButton). A press shows them under it (NoticesCorner), and
 * the next puts them away.
 */
export function Notices() {
  const { any, fresh } = useAll();
  const open = useNoticesOpen();
  if (!any) return null;
  const label = fresh > 0 ? `Notifications, ${fresh} new` : "Notifications";
  return (
    <Tooltip
      side="top"
      off={open}
      trigger={
        <button
          type="button"
          // A finger has a little around it to press.
          className={`notices-button ib relative pointer-coarse:before:absolute pointer-coarse:before:-inset-1 pointer-coarse:before:content-[''] border-0 p-0 outline-none ${fresh > 0 ? "is-on is-fresh" : "bg-transparent text-(color:--bar-icon)!"}`}
          aria-label={label}
          aria-expanded={open}
          data-open={open || undefined}
          onPointerEnter={() => void loadPile().catch(() => {})}
          onClick={toggleNotices}
          onKeyDown={(e) => e.key === "Escape" && closeNotices()}
        >
          <KitIcon name={Notification01Icon} size={16} />
        </button>
      }
    >
      {label}
    </Tooltip>
  );
}

/** The button that is in reach. */
const button = () => [...document.querySelectorAll<HTMLElement>(".notices-button:not([inert] *)")].find((b) => b.checkVisibility({ visibilityProperty: true }));

/** The notifications loose over the page, under the button that shows them. They stay as the person goes on in the page, until the button or Escape puts them away, or the last is dismissed. */
export function NoticesCorner() {
  const { any, notes, update } = useAll();
  const open = useNoticesOpen() && any;
  useLookedAt(open, notes, update);
  /** Where the button is as they come, and there they stay, also once it goes: its sidebar shut, or an app over a phone's page. */
  const [at, setAt] = useState<{ top: number; left: number }>();
  const pile = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const its = open && button()?.getBoundingClientRect();
    // Their end is at the button's, and all of them in the window.
    if (its) setAt({ top: its.bottom + 8, left: Math.max(8, its.right - pile.current!.offsetWidth) });
  }, [open]);
  if (!open) return null;
  const close = () => {
    closeNotices();
    // Not out of what the person has gone on to.
    const on = document.activeElement;
    if (on === document.body || pile.current?.contains(on)) button()?.focus({ preventScroll: true });
  };
  return (
    <section
      ref={pile}
      aria-label="Notifications"
      style={at}
      className="notices fixed z-40 w-[min(340px,100vw_-_16px)] text-ink text-ui leading-ui motion-safe:[transition:opacity_150ms_var(--kit-ease),translate_150ms_var(--kit-ease)] motion-safe:starting:opacity-0 motion-safe:starting:-translate-y-1"
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <LazyPart name="notices" title="The notifications" onFail={close}>
        <NoticePile notes={notes} update={update} close={close} />
      </LazyPart>
    </section>
  );
}

/** The notifications in Settings. */
export function NoticesHere({ close }: { close: () => void }) {
  const { notes, update } = useAll();
  useLookedAt(true, notes, update);
  return (
    <LazyPart name="notices" title="The notifications" onFail={close}>
      <NoticeList notes={notes} update={update} close={close} />
    </LazyPart>
  );
}
