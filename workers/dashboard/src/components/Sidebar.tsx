import { lazy, useEffect, useState, type ReactNode } from "react";
import { LazyPart } from "./ErrorBoundary";
import { Split, useIsMobile } from "./Panels";

const AltoChat = lazy(() => import("./AltoChat"));

const KEY = "alto:sidebar";
const TOGGLE = "alto:toggle-chat";
/** As wide as a right panel when it opens, and its smallest and largest. */
const SIZE = ["24rem", "16rem", "42rem"] as const;

/** Opens the sidebar, or closes it, from anywhere in the shell: Alto's face on Home. */
export const toggleChat = () => void window.dispatchEvent(new Event(TOGGLE));

/**
 * Where the chat is. It opens over the page (`popup`: a floating glass panel over Alto's face, at any width), and from
 * there a wide screen can put it in the sidebar instead (`dock`), where it stays, kept for this device, until it is
 * closed.
 */
export function useSidebar() {
  const phone = useIsMobile();
  const [kept, setKept] = useState(() => localStorage.getItem(KEY) === "open");
  const [popup, setPopup] = useState(false);
  const panel = kept && !phone;
  const open = panel || popup;
  /** The sidebar itself: `dock` opens it, a drag past its smallest closes it. */
  const set = (next: boolean) => {
    localStorage.setItem(KEY, next ? "open" : "closed");
    setKept(next);
  };
  const close = () => {
    setPopup(false);
    if (panel) set(false);
  };
  const toggle = () => (open ? close() : setPopup(true));
  useEffect(() => {
    window.addEventListener(TOGGLE, toggle);
    return () => window.removeEventListener(TOGGLE, toggle);
  });
  const dock = () => {
    setPopup(false);
    set(true);
  };
  return { open, panel, popup, phone, set, close, dock, toggle };
}

/** The floating panel's place: 12px over Alto's face on Home, the dock's last icon, wherever the dock is. */
const overFace = () => {
  const face = document.querySelector(".home .dock .dock-chat")?.getBoundingClientRect();
  return face ? { bottom: window.innerHeight - face.top + 12 } : undefined;
};

/**
 * The shell in panels (Panels.tsx): the header and the page (`children`), and the sidebar along their end, which is
 * the chat with Alto (AltoChat.tsx) once it is docked there. A drag of the line between them sizes it, and one past
 * its smallest closes it. Until then the chat floats over Alto's face on Home, in a panel whose header has the button
 * that docks it (not on a phone, which has no sidebar); Escape closes that. The chat is loaded when it first opens, and stays from then on.
 */
export function WithSidebar({ sidebar, children }: { sidebar: ReturnType<typeof useSidebar>; children: ReactNode }) {
  const { open, panel, popup, phone, set, close, dock } = sidebar;
  const [ever, setEver] = useState(open);
  if (open && !ever) setEver(true);
  /** The pane the chat is in: the sidebar or the floating panel. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <Split id="shell" at="right" size={SIZE} open={panel} onOpenChange={(next) => !phone && set(next)} side={<aside className="chat-side flex-1 min-h-0 flex flex-col" aria-label="Chat" ref={panel ? setSlot : undefined} />}>
        {children}
      </Split>
      {popup && !panel && (
        // The chat before it is docked: a panel floating over the page's bottom right corner, above Alto's face on
        // Home (36px, 14px up, 12px under the panel). It is glass, as the dock is: the wallpaper shows through it,
        // blurred, under a fine edge, and what is in it is a tint of the ink over that. Its 520px is cut to what fits
        // under the header.
        <div
          className="chat-float fixed right-[max(4px,var(--safe-right))] bottom-[calc(62px_+_var(--safe-bottom))] z-30 flex flex-col w-[min(380px,calc(100vw_-_32px))] h-130 max-h-[calc(100dvh_-_var(--header-h)_-_100px_-_var(--safe-bottom))] overflow-hidden border border-[color-mix(in_srgb,var(--border)_70%,transparent)] rounded-xl bg-[color-mix(in_srgb,var(--bg)_58%,transparent)] [-webkit-backdrop-filter:blur(28px)_saturate(1.8)] [backdrop-filter:blur(28px)_saturate(1.8)] [box-shadow:0_8px_28px_rgb(0_0_0_/_0.12)] [animation:chat-float-in_150ms_ease-out] max-desk:right-4 max-desk:max-h-[calc(100dvh_-_var(--header-h)_-_200px)] motion-reduce:[animation:none]!"
          style={overFace()}
          role="dialog"
          aria-label="Chat"
          ref={setSlot}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            e.preventDefault();
            close();
          }}
        />
      )}
      {ever && (
        <LazyPart>
          <AltoChat slot={slot} open={open} onClose={close} closeIcon={panel ? "sidebar-right" : "cancel-01"} onDock={popup && !phone ? dock : undefined} />
        </LazyPart>
      )}
    </>
  );
}
