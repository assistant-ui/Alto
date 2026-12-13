import { useRef, useState } from "react";
import type { useSidebar } from "@/components/ui/sidebar";

/** Whether a sidebar was open last time; each one remembers that in its own cookie. */
function cookieSaysOpen(name: string, fallback: boolean) {
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return entry ? entry.endsWith("=true") : fallback;
}

/** The width a sidebar was last dragged to (the sidebar stores it), or `fallback`. */
function storedWidth(cookieName: string, fallback: number) {
  try {
    return Number(localStorage.getItem(`${cookieName}_width`)) || fallback;
  } catch {
    return fallback;
  }
}

export const TRANSCRIPT_COOKIE = "transcript_state";

/**
 * The transcript sidebar's state, kept by the view because the floating toggle sits outside the sidebar's provider:
 * whether it is open, its width, and the transcript icon's flight between the toggle and the sidebar's title.
 */
export function useTranscriptPanel() {
  // The transcript is a sidebar like the sessions list, on the right. It starts hidden, so talking is not a matter of
  // watching your own words scroll by; whether it is open and how wide it is are remembered.
  const [transcriptOpen, setTranscriptOpen] = useState(() => cookieSaysOpen(TRANSCRIPT_COOKIE, false));
  const [transcriptWidth, setTranscriptWidth] = useState(() => storedWidth(TRANSCRIPT_COOKIE, 384));
  const transcriptSidebar = useRef<ReturnType<typeof useSidebar> | null>(null);
  // The transcript icon flies between the floating toggle and the sidebar's title as it opens and closes.
  const toggleIconRef = useRef<HTMLSpanElement>(null);
  const titleIconRef = useRef<HTMLSpanElement>(null);
  const [flight, setFlight] = useState<{ id: number; from: DOMRect; to: DOMRect } | null>(null);
  // The icon while it flies; a flight that interrupts another starts from wherever this one has got to.
  const flyingIconRef = useRef<HTMLSpanElement>(null);
  /** Every way of opening or closing the transcript on desktop comes through here: buttons, the rail, the shortcut. */
  const onTranscriptOpenChange = (open: boolean) => {
    if (open === transcriptOpen) return;
    // Both ends are measurable now. While closed, the sidebar waits one width off the right edge, so its title is that
    // far right of where it will settle; the folded toggle is laid out flush with the controls' right edge, so after
    // closing it lands one sidebar-width further right.
    const toggle = toggleIconRef.current?.getBoundingClientRect();
    const title = titleIconRef.current?.getBoundingClientRect();
    if (toggle && title) {
      const settled = new DOMRect(title.x - transcriptWidth, title.y, title.width, title.height);
      const landed = new DOMRect(toggle.x + transcriptWidth, toggle.y, toggle.width, toggle.height);
      const midway = flyingIconRef.current?.getBoundingClientRect();
      setFlight((prev) => ({
        // A new id remounts the flying icon, so it starts at `from` instead of carrying on from the last flight.
        id: (prev?.id ?? 0) + 1,
        from: midway ?? (open ? toggle : title),
        to: open ? settled : landed,
      }));
    }
    setTranscriptOpen(open);
  };
  const openTranscript = () => {
    const sidebar = transcriptSidebar.current;
    if (sidebar?.isMobile) sidebar.setOpenMobile(true);
    else sidebar?.setOpen(true);
  };

  return {
    open: transcriptOpen,
    width: transcriptWidth,
    setWidth: setTranscriptWidth,
    onOpenChange: onTranscriptOpenChange,
    openTranscript,
    sidebar: transcriptSidebar,
    toggleIconRef,
    titleIconRef,
    flyingIconRef,
    flight,
    endFlight: () => setFlight(null),
  };
}
