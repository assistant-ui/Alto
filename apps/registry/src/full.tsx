// A component over the whole page, from its name in its cell. Which one is the address's hash, so it can be linked to, a
// reload keeps it and Back leaves it.
import { ArrowLeft02Icon, Note01Icon } from "@hugeicons/core-free-icons";
import { IconButton, Pop, Segments } from "alto-ui/kit";
import { escapes } from "alto-ui/keys";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { VIEWS, type View } from "../../kit/src/components";
import { Looks } from "./bar";

/** Not a cell's id by itself, which the browser would scroll to. */
const START = "#view/";
const now = () => (location.hash.startsWith(START) ? decodeURIComponent(location.hash.slice(START.length)) : undefined);
/** The browser tells nobody of a step taken here. */
const tell = () => dispatchEvent(new PopStateEvent("popstate"));
const listen = (changed: () => void) => {
  addEventListener("popstate", changed);
  return () => removeEventListener("popstate", changed);
};
/** Its step says that the components are the one before it. */
export function openFull(id: string) {
  history.pushState({ fromList: true }, "", START + encodeURIComponent(id));
  tell();
}
let left = -Infinity;
/** Back to the components, so that Back doesn't open it again. One come to by a link has none before it, and gives its place to them. */
function closeFull() {
  // The step comes a moment later, and a second press before it would take another.
  if (performance.now() - left < 500) return;
  left = performance.now();
  if ((history.state as { fromList?: boolean } | null)?.fromList) return history.back();
  history.replaceState(null, "", location.pathname + location.search);
  tell();
}

/** The one that is open, by its cell's id, and until it has faded the one that was. */
export function useFull(): { id?: string; out: boolean; onGone: () => void } {
  const at = useSyncExternalStore(listen, now);
  const [last, setLast] = useState(at);
  if (at && at !== last) setLast(at);
  return { id: at ?? last, out: !at, onGone: () => setLast(undefined) };
}

/** `children`: what a tab shows, as in its cell. `foot`: the command that installs it. */
export function Full({ id, name, about, out, onGone, foot, children }: { id: string; name: string; about: string; out: boolean; onGone: () => void; foot: ReactNode; children: (view: View) => ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const [view, setView] = useState<View>("preview");
  // What it lies over is out of reach: all of it has to be there before this is. After it come only the toasts.
  useLayoutEffect(() => {
    if (out) return;
    const under: Element[] = [];
    for (let el = root.current!.previousElementSibling; el; el = el.previousElementSibling) under.push(el);
    for (const el of under) el.toggleAttribute("inert", true);
    root.current!.focus({ preventScroll: true });
    return () => {
      for (const el of under) el.removeAttribute("inert");
      document.getElementById(id)?.querySelector<HTMLElement>(".cell-name")?.focus({ preventScroll: true });
    };
  }, [out, id]);
  // The key closes what is open in the piece first, a menu or a dialog: whether one is there is looked up before it hears of it.
  const onKey = useEffectEvent((e: KeyboardEvent, open: boolean) => {
    if (!out && !open && escapes(e) && !e.defaultPrevented) closeFull();
  });
  useEffect(() => {
    let open = false;
    const before = () => void (open = !!document.querySelector(":popover-open:not(.tip), dialog:modal"));
    const key = (e: KeyboardEvent) => onKey(e, open);
    document.addEventListener("keydown", before, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", before, true);
      document.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <section ref={root} className="full" tabIndex={-1} aria-labelledby="full-name" data-out={out || undefined} inert={out} onAnimationEnd={(e) => out && e.target === e.currentTarget && onGone()}>
      <header className="bar">
        <div className="bar-side">
          <div className="pill">
            <IconButton icon={ArrowLeft02Icon} label="All components" shortcut="esc" onClick={closeFull} />
          </div>
          <h2 id="full-name" className="pill is-words">
            <span>{name}</span>
          </h2>
        </div>
        <div className="bar-side">
          {about && (
            <div className="pill">
              <Pop label={`Notes on ${name}`} align="end" trigger={<IconButton icon={Note01Icon} label="Notes" />}>
                <p className="note">{about}</p>
              </Pop>
            </div>
          )}
          <Segments label={name} value={view} options={VIEWS} onChange={setView} />
          <Looks />
        </div>
      </header>
      {children(view)}
      {foot}
    </section>
  );
}
