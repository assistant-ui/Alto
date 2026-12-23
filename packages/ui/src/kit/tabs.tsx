// The documents open in a side panel, as tabs across its top. Copied from the Base design system (its TabStrip), sizes and all.
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cx, IconButton } from "./index";
import { Icon, type AnyIcon } from "./icons";
import { ScrollFade } from "./scroll-fade";

/** `media`: its own picture, in place of an icon. `fixed`: it can't be closed, and is as wide as its label. */
export interface StripTab {
  id: string;
  label: string;
  icon?: AnyIcon;
  media?: ReactNode;
  fixed?: boolean;
}

/**
 * Tabs across the top of a side panel, for one of `Panels`' `headers`. They get narrower as there are more, then scroll.
 * `add`: the plus after the last one, an `IconButton` or a `Menu` with one. What the open one shows is the page's to draw,
 * as a `tabpanel`.
 */
export function TabStrip({ label, tabs, value, onChange, onClose, add }: { label: string; tabs: StripTab[]; value: string; onChange: (id: string) => void; onClose?: (id: string) => void; add?: ReactNode }) {
  // The open one comes into sight. scrollIntoView would scroll what the strip is in too.
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = strip.current!.querySelector(".scroll-fade")!;
    const [box, tab] = [scroller, scroller.querySelector("[data-open]")!].map((el) => el.getBoundingClientRect()) as [DOMRect, DOMRect];
    scroller.scrollLeft += Math.min(0, tab.left - box.left) + Math.max(0, tab.right - box.right);
  }, [value, tabs.length]);
  return (
    <div ref={strip} className="tabstrip">
      <ScrollFade x>
        <Tabs value={value} onValueChange={(id: string | null) => id !== null && onChange(id)}>
          <TabsList aria-label={label}>
            {tabs.map((tab) => (
              <div key={tab.id} role="presentation" className={cx("doctab", tab.fixed && "is-fixed")} data-open={tab.id === value || undefined}>
                <TabsTab value={tab.id}>
                  {tab.icon ? <Icon name={tab.icon} size={14} /> : tab.media}
                  <span>{tab.label}</span>
                </TabsTab>
                {onClose && !tab.fixed && <IconButton icon="close" size={12} side="left" label={`Close ${tab.label}`} onClick={() => onClose(tab.id)} />}
              </div>
            ))}
          </TabsList>
        </Tabs>
      </ScrollFade>
      {add}
    </div>
  );
}
