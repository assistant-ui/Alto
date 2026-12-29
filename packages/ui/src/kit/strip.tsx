import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cx } from "./cx";
import { ScrollFade } from "./scroll-fade";

/** `body`: its picture and its name. `label`: its name for a screen reader, while `body` hasn't it. `end`: its Close. `fixed`: it has none, and is as wide as its label. */
export interface StripItem {
  id: string;
  body: ReactNode;
  label?: string;
  end?: ReactNode;
  fixed?: boolean;
}

// An entry of its own, with strip.css, so Alto's shell loads it without the rest of the kit.
/** The tabs of a TabStrip (tabs.tsx), and of an app's panel in Alto. They get narrower as there are more, then scroll; `named`: each is as wide as its name. `add`: what is after the last one. */
export function Strip({ label, tabs, value, onChange, named, add }: { label: string; tabs: StripItem[]; value: string; onChange: (id: string) => void; named?: boolean; add?: ReactNode }) {
  // The open one comes into sight. scrollIntoView would scroll what the strip is in too.
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = strip.current!.querySelector(".scroll-fade")!;
    const tab = scroller.querySelector("[data-open]")?.getBoundingClientRect();
    if (!tab) return;
    const box = scroller.getBoundingClientRect();
    scroller.scrollLeft += Math.min(0, tab.left - box.left) + Math.max(0, tab.right - box.right);
  }, [value, tabs.length]);
  return (
    <div ref={strip} className={cx("tabstrip", named && "is-named")}>
      <ScrollFade x>
        <Tabs value={value} onValueChange={(id: string | null) => id !== null && onChange(id)}>
          <TabsList aria-label={label}>
            {tabs.map((tab) => (
              <div key={tab.id} role="presentation" className={cx("doctab", tab.fixed && "is-fixed")} data-open={tab.id === value || undefined}>
                <TabsTab value={tab.id} aria-label={tab.label}>
                  {tab.body}
                </TabsTab>
                {!tab.fixed && tab.end}
              </div>
            ))}
          </TabsList>
        </Tabs>
      </ScrollFade>
      {add}
    </div>
  );
}
