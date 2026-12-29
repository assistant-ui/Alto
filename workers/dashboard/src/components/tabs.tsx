import {
  useId,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { tabGlass } from "./looks";

const reducedMotion =
  typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;

/** The reflection follows the pointer while the label and controls stay put. */
function lightTab(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse" || e.buttons || reducedMotion?.matches) return;
  const tab = e.currentTarget;
  tab.style.setProperty("--light-x", `${e.clientX - tab.getBoundingClientRect().left}px`);
}

const pillSurface = "-z-1 bg-overlay [background-image:linear-gradient(light-dark(#ffffff63,#ffffff12),transparent_65%)] [box-shadow:inset_0_1px_light-dark(#fff,#ffffff38),inset_0_0_0_1px_var(--tile-edge)]";

export function TabSelection({ className = pillSurface }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`tab-selection absolute inset-0 pointer-events-none rounded-[inherit] opacity-0 [[aria-selected=true]>&]:opacity-100 ${className}`}
    />
  );
}

/** Read the moving fill before cancelling it so a second click can change its course mid-slide. */
export function useTabSlide(list: RefObject<HTMLElement | null>, value: string | undefined) {
  const last = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const strip = list.current;
    const from = last.current;
    const to = strip?.querySelector<HTMLElement>(":scope > [aria-selected=true] > .tab-selection") ?? null;
    last.current = to;
    if (!from?.isConnected || from === to) return;
    const a = from.getBoundingClientRect();
    from.getAnimations().forEach((animation) => animation.cancel());
    if (!strip || !to || strip.matches(":has(:focus-visible), .reordering") || reducedMotion?.matches) return;
    const b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    // At a faded edge, let scrolling bring the tab into view without a slide through the mask.
    if (strip.scrollWidth > strip.clientWidth) {
      const bounds = strip.getBoundingClientRect();
      const style = getComputedStyle(strip);
      const left = bounds.left + parseFloat(style.paddingLeft);
      const right = bounds.right - parseFloat(style.paddingRight);
      if (Math.min(a.left, b.left) < left || Math.max(a.right, b.right) > right) return;
    }
    const dx = a.left + a.width / 2 - b.left - b.width / 2;
    const middle = (a.width + b.width) / 2 + Math.min(18, Math.abs(dx) * 0.16);
    to.animate(
      [
        { transform: `translateX(${dx}px) scaleX(${a.width / b.width})` },
        { transform: `translateX(${dx / 2}px) scale(${middle / b.width}, 0.96)` },
        { transform: "none" },
      ],
      { duration: 240, easing: getComputedStyle(to).getPropertyValue("--kit-ease") },
    );
  }, [list, value]);
}

type TabsProps<T extends string> = {
  label: string;
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** The panel's own classes. */
  panelClass?: string;
  actions?: ReactNode;
  children: ReactNode;
};

/** Pill tabs above a list or grid. Moving focus with the arrow keys selects the tab. */
export function Tabs<T extends string>({ label, items, value, onChange, className = "", panelClass, actions, children }: TabsProps<T>) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  useTabSlide(list, value);
  return (
    <>
      <div className={`tabs-row flex items-center gap-1 justify-between ${className}`.trim()}>
        <div ref={list} className="tabs isolate flex items-center gap-1 [&_[role='tab']]:flex-none [&_[role='tab']]:h-9 [&_[role='tab']]:py-0 [&_[role='tab']]:px-4.5 [&_[role='tab']]:border-none [&_[role='tab']]:rounded-full [&_[role='tab']]:bg-transparent [&_[role='tab']]:text-ink-subtle [&_[role='tab']]:text-ui [&_[role='tab']]:leading-ui [&_[role='tab']]:font-normal [&_[role='tab']]:whitespace-nowrap can-hover:[&_[role='tab']:hover]:text-ink [&_[role='tab'][aria-selected='true']]:text-ink [&_[role='tab'][aria-selected='true']]:font-book [&_[role='tab']:focus-visible]:[outline:2px_solid_var(--ring)] [&_[role='tab']:focus-visible]:outline-offset-2" role="tablist" aria-label={label}>
          {items.map((item, index) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              className={`${tabGlass} motion-safe:transition-colors duration-100 ease-kit`}
              onPointerMove={lightTab}
              id={`${id}-${item.value}`}
              aria-selected={item.value === value}
              aria-controls={id}
              tabIndex={item.value === value ? 0 : -1}
              onClick={() => onChange(item.value)}
              onKeyDown={(e) => {
                let next: number;
                switch (e.key) {
                  case "ArrowLeft": next = (index + items.length - 1) % items.length; break;
                  case "ArrowRight": next = (index + 1) % items.length; break;
                  case "Home": next = 0; break;
                  case "End": next = items.length - 1; break;
                  default: return;
                }
                e.preventDefault();
                const target = items[next].value;
                document.getElementById(`${id}-${target}`)?.focus();
                onChange(target);
              }}
            >
              <TabSelection />
              {/* Over a hidden copy at the selected weight, so a tab is as wide selected as not and its neighbors stay put. */}
              <span className="tab-label inline-grid justify-items-center [&>*]:[grid-area:1_/_1]">
                <span>{item.label}</span>
                <span className="tab-label-sizer font-book invisible" aria-hidden>
                  {item.label}
                </span>
              </span>
            </button>
          ))}
        </div>
        {actions}
      </div>
      <div id={id} className={panelClass} role="tabpanel" aria-labelledby={`${id}-${value}`}>
        {children}
      </div>
    </>
  );
}
