// What went wrong, or is going on, and that the page is offline: the kit's toasts (Toasts), on their own so a page that
// doesn't load the rest of the kit draws them too: Alto's shell (workers/dashboard/src/pages/Dashboard.tsx). Their look is
// toasts.css, in the kit's tokens that the shell has as well (shared.css --kit-*).
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./icons";
import { keep } from "./keep";

/** Whether the page reaches its file (useStatewire's `connection`): offline, it says so, and Try again once it stopped. */
export type Connection = { reconnect: () => void } & ({ degraded: false } | { degraded: true; status: "retrying" | "stopped"; message?: string });

/** `detail`, `media`: a toast as a card, for one the person acts on: what happened over what it is about, a picture where one says something, and `action`, the way on. Its Dismiss is on its corner. Any toast goes with a swipe up, but one that is `busy` with an `action`: closing it would hide the action while the work goes on, so it stays till that is over, with no Dismiss. */
export type Toast = { id: number; text: string; problem?: boolean; busy?: boolean; action?: { label: string; run: () => void }; detail?: string; media?: ReactNode };
const stays = (t: Toast) => !!t.busy && !!t.action;
/** No toasts, as one list: a new one at every render would read as a change each time. */
const NONE: Toast[] = [];
/** What went wrong, or is going on, and that the page is offline: at the top, over every popup and dialog. `at`: the middle of what they are about, from the left; `top`: how far down (the kit's, under its bars, unless given). No `connection`: no offline toast (a page with no file). */
export function Toasts({ connection, canEdit = true, toasts = NONE, at = "50%", top, onClose }: { connection?: Connection; canEdit?: boolean; toasts?: Toast[]; at?: number | string; top?: number | string; onClose?: (id: number) => void }) {
  const stopped = !!connection?.degraded && connection.status === "stopped";
  const node = useRef<HTMLDivElement>(null);
  // A toast that is closed stays a moment, where it was, to fade out.
  const [shown, setShown] = useState<(Toast & { leaving?: number })[]>(toasts);
  const [was, setWas] = useState(toasts);
  if (was !== toasts) {
    setWas(toasts);
    const now = new Map(toasts.map((t) => [t.id, t]));
    const tops = new Map([...(node.current?.querySelectorAll<HTMLElement>("[data-id]") ?? [])].map((el) => [Number(el.dataset.id), el.offsetTop]));
    const next = shown.flatMap((t) => (now.has(t.id) ? [now.get(t.id)!] : t.leaving !== undefined ? [t] : tops.has(t.id) ? [{ ...t, leaving: tops.get(t.id)! }] : []));
    setShown([...next, ...toasts.filter((t) => !shown.some((s) => s.id === t.id))]);
  }
  const leaving = shown.some((t) => t.leaving !== undefined);
  useEffect(() => {
    if (!leaving) return;
    const done = setTimeout(() => setShown((all) => all.filter((t) => t.leaving === undefined)), 150);
    return () => clearTimeout(done);
  }, [leaving]);
  /** A swipe up takes a toast away: it follows the finger, and goes once it is far enough. */
  const swipe = (id: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const el = e.currentTarget;
    const from = e.clientY;
    let up = 0;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      up = Math.max(0, from - ev.clientY);
      el.style.translate = `0 ${-up}px`;
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.style.translate = "";
      if (up > 24) onClose?.(id);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  const any = !!connection?.degraded || shown.length > 0;
  // Of what is in the browser's top layer the last shown is on top: it is shown again when a popup opens.
  useEffect(() => {
    if (!any) return;
    const el = node.current!;
    const raise = (e?: Event) => {
      if (e && ((e as ToggleEvent).newState !== "open" || el.contains(e.target as Node))) return;
      el.hidePopover();
      el.showPopover();
    };
    raise();
    document.addEventListener("toggle", raise, true);
    return () => {
      document.removeEventListener("toggle", raise, true);
      el.hidePopover();
    };
  }, [any]);
  return (
    <div ref={node} className="toasts" role="status" popover="manual" style={{ left: at, ...(top !== undefined && { top }) }}>
      {connection?.degraded && (
        <div className="toast">
          <p>{stopped ? "Disconnected. Changes aren't saved." : canEdit ? "Offline. Keep this tab open so changes save." : "Offline. Connecting again..."}</p>
          {stopped ? (
            <button type="button" className="toast-act" onMouseDown={keep} onClick={() => connection.reconnect()}>
              Try again
            </button>
          ) : (
            <span className="spin" style={{ marginRight: 8 }} />
          )}
        </div>
      )}
      {shown.map((t) => (
        <div key={t.id} data-id={t.id} data-leaving={t.leaving !== undefined || undefined} inert={t.leaving !== undefined} style={t.leaving !== undefined ? { top: t.leaving } : undefined} className={cx("toast", t.problem && "is-problem", (t.detail !== undefined || t.media != null) && "is-card")} onPointerDown={stays(t) ? undefined : swipe(t.id)} role={t.problem && t.leaving === undefined ? "alert" : undefined}>
          {t.busy && <span className="spin" />}
          {t.media != null && <span className="toast-media">{t.media}</span>}
          {t.detail !== undefined ? (
            <p className="toast-text">
              <span>{t.text}</span>
              <span>{t.detail}</span>
            </p>
          ) : (
            <p>{t.text}</p>
          )}
          {t.action && (
            <button
              type="button"
              className="toast-act"
              onMouseDown={keep}
              onClick={() => {
                t.action!.run();
                onClose?.(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          {!stays(t) && (
            <button type="button" className="toast-close" aria-label="Dismiss" title="Dismiss" onMouseDown={keep} onClick={() => onClose?.(t.id)}>
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
