import { lazy, useEffect, useRef, useState } from "react";
import { LazyPart } from "./ErrorBoundary";
import { UnderPanel, useIsMobile } from "./Panels";
import { AltoFace } from "./AltoFace";
import { AppIcon } from "./AppIcon";
import { IconButton } from "./Button";
import { floatBar } from "./looks";
import { useKept } from "../lib/use-kept";
import { TOGGLE_CHAT, askName, pickedApp, recheckAssistant, toggleChat, useAssistant } from "../lib/assistant";

const AltoChat = lazy(() => import("./AltoChat"));
const AssistantPanel = lazy(() => import("./AssistantPanel"));

const KEY = "alto:sidebar";
/** As wide as a right panel at first, and the least and the most a drag of its edge makes it: 24, 16 and 42 of the shell's 14px rem. */
const WIDTH = 336;
const LIMITS = [224, 588] as const;

/**
 * Where the chat is. It opens over the page (`popup`: a floating glass panel over Alto's face, at any width), and from
 * there a wide screen can put it in the sidebar instead (`dock`), where it stays, kept for this device as its width is, until it is
 * closed. `away`: where the page has the assistant in itself (Developer), nothing opens it.
 */
export function useSidebar(away: boolean) {
  const phone = useIsMobile();
  const [kept, setKept] = useState(() => localStorage.getItem(KEY) === "open");
  const [width, setWidth] = useKept("alto:sidebar-width", WIDTH);
  const [popup, setPopup] = useState(false);
  const panel = kept && !phone;
  const open = panel || popup;
  /** The sidebar itself: `dock` opens it. */
  const set = (next: boolean) => {
    localStorage.setItem(KEY, next ? "open" : "closed");
    setKept(next);
  };
  const close = () => {
    setPopup(false);
    if (panel) set(false);
  };
  /** Whether the person opened it now, not that it was open from the start or came back with the page. */
  const byPress = useRef(false);
  const toggle = () => {
    if (away) return;
    if (open) return close();
    byPress.current = true;
    setPopup(true);
  };
  useEffect(() => {
    const heard = (e: Event) => (open || !(e as CustomEvent<{ close: boolean }>).detail.close) && toggle();
    window.addEventListener(TOGGLE_CHAT, heard);
    return () => window.removeEventListener(TOGGLE_CHAT, heard);
  });
  const dock = () => {
    if (!open) byPress.current = true;
    setPopup(false);
    set(true);
  };
  return { open, panel, popup, phone, byPress, width, setWidth, close, dock, toggle };
}

/**
 * The top bar's button for the assistant, where Alto Desktop's own page has the corner taken, and over an open app on a
 * phone or a touch screen (Layout.tsx): the shell's other pages have it in their corner. None for Alto's own chat in the shell, which has no button there but `always`.
 */
export function AssistantButton({ open, always }: { open: boolean; always?: boolean }) {
  const assistant = useAssistant();
  if (!assistant && !always) return null;
  const name = assistant ? askName(assistant) : "Ask Alto";
  const picked = assistant && pickedApp(assistant);
  return (
    <div className={floatBar}>
      <IconButton label={name} tip={name} shortcut={assistant ? "mod+." : undefined} className="[--icon:18px] [&_.icon-tile]:rounded-xs" aria-pressed={open} onClick={toggleChat}>
        {picked ? <AppIcon name={picked.name} icon={picked.icon} appKey={picked.key} /> : <AltoFace size={18} />}
      </IconButton>
    </div>
  );
}

/**
 * The sidebar, in a panel under the header at the window's end (Panels.tsx UnderPanel): the person's assistant
 * (AssistantPanel.tsx), or with none picked the chat with Alto (AltoChat.tsx), once it is docked there. A drag of its
 * edge sizes it. Until then the chat floats over Alto's face on Home, in a panel whose header has the button
 * that docks it (not on a phone, which has no sidebar); Escape closes that. The chat is loaded when it first opens, and stays from then on.
 */
export function ChatPanel({ sidebar, tab }: { sidebar: ReturnType<typeof useSidebar>; /** The tab in front, for the assistant. */ tab: string | undefined }) {
  const { open, panel, popup, phone, byPress, width, setWidth, close, dock } = sidebar;
  useEffect(() => {
    if (!open) byPress.current = false;
  }, [open, byPress]);
  const [ever, setEver] = useState(open);
  if (open && !ever) setEver(true);
  const assistant = useAssistant();
  useEffect(() => {
    if (open) recheckAssistant();
  }, [open]);
  const label = assistant?.name ?? "Chat";
  /** The pane the chat is in: the sidebar or the floating panel. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      {panel && <UnderPanel at="right" label={label} width={width} limits={LIMITS} onWidth={setWidth} className="chat-side" ref={setSlot} />}
      {popup && !panel && (
        // The chat before it is docked: a panel floating over the page's bottom right corner, above Alto's face on
        // Home (36px, 14px up, 12px under the panel). It is glass: the wallpaper shows through it,
        // blurred, under a fine edge, and what is in it is a tint of the ink over that. Its 520px is cut to what fits
        // under the header.
        <div
          className="chat-float fixed right-[max(4px,var(--safe-right))] bottom-[calc(62px_+_var(--safe-bottom))] z-30 flex flex-col w-[min(380px,calc(100vw_-_32px))] h-130 max-h-[calc(100dvh_-_var(--header-h)_-_100px_-_var(--safe-bottom))] overflow-hidden border border-[color-mix(in_srgb,var(--border)_70%,transparent)] rounded-xl bg-[color-mix(in_srgb,var(--bg)_58%,transparent)] [-webkit-backdrop-filter:blur(28px)_saturate(1.8)] [backdrop-filter:blur(28px)_saturate(1.8)] [box-shadow:0_8px_28px_rgb(0_0_0_/_0.12)] [animation:chat-float-in_150ms_ease-out] max-desk:right-4 max-desk:max-h-[calc(100dvh_-_var(--header-h)_-_200px)] motion-reduce:[animation:none]!"
          role="dialog"
          aria-label={label}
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
          {assistant ? (
            <AssistantPanel key={assistant.did} assistant={assistant} tab={tab} slot={slot} open={open} byPress={byPress} docked={panel} onClose={close} onDock={popup && !phone ? dock : undefined} />
          ) : (
            // Not before it is known that there is no assistant.
            assistant === null && <AltoChat slot={slot} open={open} onClose={close} closeIcon={panel ? "sidebar-right" : "cancel-01"} onDock={popup && !phone ? dock : undefined} />
          )}
        </LazyPart>
      )}
    </>
  );
}
