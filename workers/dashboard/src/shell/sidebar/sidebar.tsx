import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { LazyPart } from "../../components/error-boundary";
import { UnderPanel, useIsMobile } from "../../components/under-panel";
import { AltoFace } from "../../components/alto-face";
import { AppIcon } from "../../components/app-icon";
import { IconButton } from "../../components/button";
import { floatBar } from "../../components/looks";
import { glassParts, onThemeChanged } from "../theme";
import { useKept } from "../../platform/storage/use-kept";
import { TOGGLE_CHAT, askName, pickedApp, recheckAssistant, toggleChat, useAssistant, useAssistantShown, type ChatTo } from "../../agents/assistant/assistant";

const AssistantPanel = lazy(() => import("../../agents/assistant/assistant-panel"));

const KEY = "alto:sidebar";
/** As wide as a right panel at first, and the least and the most a drag of its edge makes it: 24, 16 and 42 of the shell's 14px rem. */
const WIDTH = 336;
const LIMITS = [224, 588] as const;

/**
 * Where the chat is. It opens over the page (`popup`: a floating panel over Alto's eyes, at any width), and from
 * there a wide screen can put it in the sidebar instead (`dock`), where it stays, kept for this device as its width is, until it is
 * closed.
 */
export function useSidebar() {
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
    if (open) return close();
    byPress.current = true;
    setPopup(true);
  };
  useEffect(() => {
    const heard = (e: Event) => (e as CustomEvent<ChatTo>).detail !== (open ? "open" : "close") && toggle();
    window.addEventListener(TOGGLE_CHAT, heard);
    return () => window.removeEventListener(TOGGLE_CHAT, heard);
  });
  const dock = () => {
    if (!open) byPress.current = true;
    setPopup(false);
    set(true);
  };
  /** As it was before it failed, docked or not, and never closed by it. */
  const openAgain = (docked: boolean) => {
    byPress.current = true;
    if (docked) set(true);
    else setPopup(true);
  };
  return { open, openAgain, panel, setPanel: set, popup, phone, byPress, width, setWidth, close, dock, toggle };
}

/**
 * The top bar's button for the assistant, where Alto Desktop's own page has the corner taken, and over an open app on a
 * phone or a touch screen: the shell's other pages have it in their corner. None until it is known
 * who the assistant is, but `always`.
 */
export function AssistantButton({ open, always }: { open: boolean; always?: boolean }) {
  const assistant = useAssistantShown();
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
 * The sidebar, in a panel under the header at the window's end (UnderPanel): the person's assistant
 * (AssistantPanel), once it is docked there. A drag of its
 * edge sizes it. Until then the chat floats over Alto's eyes on Home, in a panel whose header has the button
 * that docks it (not on a phone, which has no sidebar); Escape closes that. The chat is loaded when it first opens, and stays from then on.
 */
export function ChatPanel(props: Parameters<typeof ChatPane>[0]) {
  const { open, openAgain, panel, close } = props.sidebar;
  return (
    <LazyPart name="assistant" title="The assistant" again={{ label: "Open again", run: () => openAgain(panel) }} resetOn={open} shows={open} onFail={close}>
      <ChatPane {...props} />
    </LazyPart>
  );
}
function ChatPane({ sidebar, atEnd, appUnder, tab }: { sidebar: ReturnType<typeof useSidebar>; /** What the floating panel keeps clear of (--beside). */ atEnd: CSSProperties; /** An app is under the floating panel. */ appUnder: boolean; /** The tab in front, for the assistant. */ tab: string | undefined }) {
  const { open, panel, setPanel, popup, phone, byPress, width, setWidth, close, dock } = sidebar;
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
  const glass = useSyncExternalStore(onThemeChanged, glassParts).chat;
  /** The pane the chat is in: the sidebar or the floating panel. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The sidebar's card is there till it has slid away: by then the chat may be in the floating panel.
  const [card] = useState(() => (node: HTMLElement | null) => {
    if (!node) return;
    setSlot(node);
    return () => setSlot((was) => (was === node ? null : was));
  });
  return (
    <>
      {!phone && <UnderPanel at="right" clear={glass} label={label} open={panel} onOpen={setPanel} width={width} limits={LIMITS} onWidth={setWidth} className="chat-side" ref={card} />}
      {popup && !panel && (
        // The chat before it is docked: a panel floating over the page's bottom right corner, above Alto's eyes on
        // Home (32px, 18px up, 12px under the panel). It is a pane of glass under a fine edge, which shows where what is
        // over it is clear (AssistantPanel's `glass`). Its 520px is cut to what fits
        // under the header.
        <div
          className="chat-float fixed right-[calc(var(--beside)_+_max(4px,var(--safe-right)))] bottom-[calc(62px_+_var(--safe-bottom))] z-30 flex flex-col w-[min(380px,calc(100vw_-_32px))] h-130 max-h-[calc(100dvh_-_var(--header-h)_-_100px_-_var(--safe-bottom))] overflow-hidden border border-[color-mix(in_srgb,var(--border)_70%,transparent)] rounded-xl bg-[color-mix(in_srgb,var(--bg)_58%,transparent)] [-webkit-backdrop-filter:blur(28px)_saturate(1.8)] [backdrop-filter:blur(28px)_saturate(1.8)] [box-shadow:0_8px_28px_rgb(0_0_0_/_0.12)] [animation:chat-float-in_150ms_ease-out] motion-safe:[transition:right_300ms_var(--kit-ease)] [.shell[data-sizing=drag]_&]:[transition:none] max-desk:right-4 max-desk:max-h-[calc(100dvh_-_var(--header-h)_-_200px)] motion-reduce:[animation:none]!"
          style={atEnd}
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
      {ever && assistant && (
        <Suspense>
          <AssistantPanel key={assistant.did} glass={glass && (panel || !appUnder)} assistant={assistant} tab={tab} slot={slot} open={open} byPress={byPress} docked={panel} onClose={close} onDock={popup && !phone ? dock : undefined} />
        </Suspense>
      )}
    </>
  );
}
