// What went wrong, or is going on, and that the page is offline: the kit's toasts (Toasts), on their own so a page that
// doesn't load the rest of the kit draws them too: Alto's shell. Their look is
// alto-ui/kit/toasts.css, in the shared --kit-* tokens that the shell has as well.
import { useEffect, useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./icons";
import { keep } from "./keep";

/** Whether the page reaches its file (useStatewire's `connection`): offline, it says so, and Try again once it stopped. */
export type Connection = { reconnect: () => void } & ({ degraded: false } | { degraded: true; status: "retrying" | "stopped"; reason?: string; code?: string; message?: string });

/** The host answers over HTTP, but no live connection opens. A self-hosted file may also need a newer altod. */
export function socketMessage(connection?: Connection): string | undefined {
  if (!connection?.degraded || connection.status !== "retrying") return;
  if (connection.code === "no-sockets") return "Try another network.";
  if (connection.code === "host-no-sockets") return "Try another network. If you run the host, update altod.";
}

/** For a page that otherwise stays quiet during reconnects. Never over a presentation: an audience reads it too. */
export function SocketWarning({ connection }: { connection: Connection }) {
  return socketMessage(connection) ? <Toasts connection={connection} /> : null;
}

/** Its mark says what it is before its words do: `good` a green tick, `problem` a red one to read, `busy` a ring that turns. `detail`: a second, quieter line. `media`: a picture or a logo in place of the mark. `action`: the way on. Any toast goes with a swipe up, but one that is `busy` with an `action`: closing it would hide the action while the work goes on, so it stays till that is over, with no Dismiss. An action that `stays` leaves the toast there, whose label then says what came of it. A `good` one with no action is closed by itself (`GOOD_MS`). */
export type Toast = { id: number; text: string; good?: boolean; problem?: boolean; busy?: boolean; action?: { label: string; run: () => void; stays?: boolean }; detail?: string; media?: ReactNode };
const stays = (t: Toast) => !!t.busy && !!t.action;
/** A dialog as it opens: the shell's own, and the kit's (@ui-sdk), which is a popover that holds the page. What a button opens beside itself, a menu or a Pop, isn't one. */
const DIALOG = 'dialog, [role="dialog"][aria-modal="true"], [role="alertdialog"]';
/** No toasts, as one list: a new one at every render would read as a change each time. */
const NONE: Toast[] = [];
/** How long a `good` toast with no action stays, its `detail` read. */
const GOOD_MS = 5000;

/** Calls `over` after `GOOD_MS`, and again that much later for as long as it answers false. */
function Expiry({ over }: { over: () => boolean }) {
  const last = useRef(over);
  useEffect(() => void (last.current = over));
  useEffect(() => {
    let wait = setTimeout(function end() {
      if (!last.current()) wait = setTimeout(end, GOOD_MS);
    }, GOOD_MS);
    return () => clearTimeout(wait);
  }, []);
  return null;
}

/** One toast, as `Toasts` draws it. On its own in a picture of one, and as the bar on Explore that leads to the video. */
export function ToastCard({ toast: t, offline, onClose, className, ...props }: { toast: Omit<Toast, "id">; offline?: boolean; onClose?: () => void } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("toast", t.problem && "is-problem", t.good && "is-good", className)} {...props}>
      {t.media != null ? (
        <span className="toast-media">{t.media}</span>
      ) : t.busy ? (
        <span className="spin" />
      ) : (
        (t.good || t.problem || offline) && (
          <svg className="toast-mark" viewBox="0 0 20 20" aria-hidden>
            <circle cx="10" cy="10" r={t.problem ? 8.5 : 10} />
            <path d={t.good ? "M6 10.4 8.9 13.2 14 7.2" : offline ? "M6 10h8" : "M10 5.6v5.2M10 14v.1"} pathLength={1} />
          </svg>
        )
      )}
      <p className="toast-text">
        <span>{t.text}</span>
        {t.detail !== undefined && <span>{t.detail}</span>}
      </p>
      {t.action && (
        <button
          type="button"
          className="toast-act"
          onMouseDown={keep}
          onClick={() => {
            t.action!.run();
            if (!t.action!.stays) onClose?.();
          }}
        >
          {t.action.label}
        </button>
      )}
      {onClose && (
        <button type="button" className="toast-close" aria-label="Dismiss" title="Dismiss" onMouseDown={keep} onClick={onClose}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}

/** What went wrong, or is going on, and that the page is offline: at the top, over every dialog, and over what is open as they come; a menu opened later is over them. `at`: the middle of what they are about, from the left; `top`: how far down (the kit's, under its bars, unless given). No `connection`: no offline toast (a page with no file). */
export function Toasts({ connection, canEdit = true, toasts = NONE, at = "50%", top, onClose }: { connection?: Connection; canEdit?: boolean; toasts?: Toast[]; at?: number | string; top?: number | string; onClose?: (id: number) => void }) {
  const stopped = !!connection?.degraded && connection.status === "stopped";
  // Its host says this person is no longer on the file (cloudTransport names it): nothing connects again, so no "Offline"
  // and no Try again. Any other refusal keeps both.
  const noAccess = !!connection?.degraded && connection.status === "stopped" && connection.code === "not-member";
  // A draft made without an account that has to wait a moment (cloudTransport names it): it isn't offline.
  const paused = !!connection?.degraded && connection.status === "retrying" && connection.code === "guest-fast";
  // Or for one of its other pages to go: it takes a few at once.
  // A newer page took this one's place on such a draft: it goes on here when asked.
  const elsewhere = !!connection?.degraded && connection.status === "stopped" && connection.code === "guest-displaced";
  const crowded = !!connection?.degraded && connection.status === "retrying" && connection.code === "guest-pages";
  const blocked = socketMessage(connection);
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
  // Of what is in the browser's top layer the last shown is on top. A new one comes over what is open, and all of them over
  // a dialog that opens. A menu, or another popup of a button, stays over them: the person has just asked for it, and once
  // it closes they are there again.
  const raise = () => {
    node.current!.hidePopover();
    node.current!.showPopover();
  };
  const seen = useRef(new Set<number>());
  useEffect(() => {
    const more = toasts.some((t) => !seen.current.has(t.id));
    seen.current = new Set(toasts.map((t) => t.id));
    if (more) raise();
  }, [toasts]);
  useEffect(() => void (any && raise()), [any, stopped]);
  useEffect(() => {
    if (!any) return;
    const el = node.current!;
    const opened = (e: Event) => void ((e as ToggleEvent).newState === "open" && (e.target as Element).matches(DIALOG) && raise());
    document.addEventListener("toggle", opened, true);
    return () => {
      document.removeEventListener("toggle", opened, true);
      el.hidePopover();
    };
  }, [any]);
  /** Closes one whose time is over, unless the pointer or the focus is on it: it would go from under them. */
  const expire = (id: number) => {
    if (node.current?.querySelector(`[data-id="${id}"]:is(:hover, :focus-within)`)) return false;
    onClose?.(id);
    return true;
  };
  return (
    <div ref={node} className="toasts" role="status" popover="manual" style={{ left: at, ...(top !== undefined && { top }) }}>
      {connection?.degraded && (
        <ToastCard
          offline={stopped || noAccess}
          toast={
            noAccess
              ? { text: "You don't have access to this file", detail: "What's here stays until you leave" }
              : {
                  busy: !stopped,
                  text: elsewhere ? "Open in another tab" : stopped ? "Disconnected" : paused ? "Changes are paused for a moment" : crowded ? "Open in too many tabs" : blocked ? "No live connection" : "Offline",
                  detail: elsewhere ? "Changes made here wait" : stopped ? (canEdit ? "Changes aren't saved" : undefined) : paused ? "Keep this tab open so they save" : crowded ? "Close one, and this one goes on" : blocked ?? (canEdit ? "Keep this tab open so changes save" : "Connecting again"),
                  action: stopped ? { label: elsewhere ? "Go on here" : "Try again", run: () => connection.reconnect() } : undefined,
                }
          }
        />
      )}
      {shown.map((t) => (
        <ToastCard
          key={t.id}
          toast={t}
          data-id={t.id}
          data-leaving={t.leaving !== undefined || undefined}
          inert={t.leaving !== undefined}
          style={t.leaving !== undefined ? { top: t.leaving } : undefined}
          onPointerDown={stays(t) ? undefined : swipe(t.id)}
          role={t.problem && t.leaving === undefined ? "alert" : undefined}
          onClose={stays(t) ? undefined : () => onClose?.(t.id)}
        />
      ))}
      {/* Keyed by its words too: only another toast starts the wait over, not a change of the list. */}
      {toasts.map((t) => t.good && !t.action && !t.busy && <Expiry key={JSON.stringify([t.id, t.text, t.detail])} over={() => expire(t.id)} />)}
    </div>
  );
}
