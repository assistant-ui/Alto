import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "riff.transcript";
const CLOSED = { open: false, width: 384 };

/** Whether the transcript was open last time and how wide, else closed at the default width. */
function stored(): { open: boolean; width: number } {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as { open?: unknown; width?: unknown } | null;
    if (typeof value?.open === "boolean" && typeof value.width === "number") return { open: value.open, width: value.width };
  } catch {
    // Not remembered.
  }
  return CLOSED;
}

/**
 * The transcript sidebar's state: whether it is open, its width, and the transcript icon's flight between the floating
 * toggle and the sidebar's title. It starts hidden, so talking is not a matter of watching your own words scroll by.
 * With `remember`, open and width are kept in localStorage for the next visit.
 */
export function useTranscriptPanel(remember: boolean) {
  const [panel, setPanel] = useState(() => (remember ? stored() : CLOSED));
  useEffect(() => {
    if (!remember) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(panel));
    } catch {
      // Not remembered, but still applied.
    }
  }, [remember, panel]);
  // The transcript icon flies between the floating toggle and the sidebar's title as it opens and closes.
  const toggleIconRef = useRef<HTMLSpanElement>(null);
  const titleIconRef = useRef<HTMLSpanElement>(null);
  const [flight, setFlight] = useState<{ id: number; from: DOMRect; to: DOMRect } | null>(null);
  // The icon while it flies; a flight that interrupts another starts from wherever this one has got to.
  const flyingIconRef = useRef<HTMLSpanElement>(null);
  /** Every way of opening or closing the transcript on desktop comes through here: buttons, the rail, the shortcut. */
  const onOpenChange = (open: boolean) => {
    if (open === panel.open) return;
    // Both ends are measurable now. While closed, the sidebar waits one width off the right edge, so its title is that
    // far right of where it will settle; the folded toggle is laid out flush with the controls' right edge, so after
    // closing it lands one sidebar-width further right.
    const toggle = toggleIconRef.current?.getBoundingClientRect();
    const title = titleIconRef.current?.getBoundingClientRect();
    if (toggle && title) {
      const settled = new DOMRect(title.x - panel.width, title.y, title.width, title.height);
      const landed = new DOMRect(toggle.x + panel.width, toggle.y, toggle.width, toggle.height);
      const midway = flyingIconRef.current?.getBoundingClientRect();
      setFlight((prev) => ({
        // A new id remounts the flying icon, so it starts at `from` instead of carrying on from the last flight.
        id: (prev?.id ?? 0) + 1,
        from: midway ?? (open ? toggle : title),
        to: open ? settled : landed,
      }));
    }
    setPanel((prev) => ({ ...prev, open }));
  };

  return {
    open: panel.open,
    width: panel.width,
    setWidth: (width: number) => setPanel((prev) => ({ ...prev, width })),
    onOpenChange,
    toggleIconRef,
    titleIconRef,
    flyingIconRef,
    flight,
    endFlight: () => setFlight(null),
  };
}
