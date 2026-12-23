// The design system's GooeyPlus, as the shell draws it: a plus that splits into its actions like droplets, joined by a
// liquid neck while they are close: two to four of them, in a row, each with its name in a tooltip. A pick, a press
// elsewhere or Escape puts them away. Its look and motion are the design system's. The account
// menu's Help (components/Help.tsx) is one with no plus of its own: the menu's item opens it, and its actions drop down
// from under the account's bar. With no plus to go back to, Escape and a pick hand the keyboard back to the opener
// (`onClose(true)`: the account's button); a press elsewhere leaves it where that press put it.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, IconSwap, type IconName } from "./Icon";
import { Tooltip } from "./Tooltip";

export interface GooeyAction {
  icon: IconName;
  /** Drawn in the icon's place: a product's own mark, where the action is that product. */
  glyph?: ReactNode;
  label: string;
  /** Given the plus, for a menu to open from: the action's own droplet is on its way back by then. Null opened from elsewhere, with no plus. */
  onClick: (plus: HTMLButtonElement | null) => void;
}

export function GooeyPlus({ actions, label, icon, onOpen, toward = "left", className = "", open: held, onClose }: {
  /** Nearest the plus first. */
  actions: GooeyAction[];
  /** A glyph in the plus's place. Open, it gives way to a cross, where the plus turns into one. */
  icon?: IconName;
  /** Which way the actions run from the plus: left for one at the page's right, right for one at its left, down for one in the header, up for one at the foot of the sidebar. */
  toward?: "left" | "right" | "down" | "up";
  /** The plus's accessible name. */
  label: string;
  /** The actions are on their way out: a menu one of them opened from the plus closes. */
  onOpen?: () => void;
  className?: string;
  /** Opened from elsewhere (a menu's item): there is no plus, and `onClose` is told when the actions are put away, with
   * `refocus` true for Escape and a pick, after which the opener takes the keyboard back. */
  open?: boolean;
  onClose?: (refocus: boolean) => void;
}) {
  const [own, setOwn] = useState(false);
  const open = held ?? own;
  const setOpen = (next: boolean, refocus = false) => (held === undefined ? setOwn(next) : next || onClose?.(refocus));
  const root = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false, true);
      plus.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  // Opened from elsewhere, the keyboard starts on the first action.
  useEffect(() => {
    if (held) root.current?.querySelector<HTMLElement>(".goo-action")?.focus({ preventScroll: true });
  }, [held]);

  const nth = (i: number) => ({ "--i": i + 1 }) as CSSProperties;
  // Names on the actions' side, where the page's edge is on the other; beside a column of them, toward the page.
  const column = toward === "down" || toward === "up";
  const side = toward === "down" ? "left" : toward === "up" ? "right" : toward;
  return (
    // The gooey plus: the design system's, with its sizes, times and curves. A plus whose actions split off it like
    // droplets, 46px apiece. The blobs are the ink, run together by the filter; the buttons over them carry the
    // glyphs. Mirrored: the shell's plus is at the right of the page, so they run to the left. One at the page's left
    // (toward="right"): its actions run to the right, as the design system's own do. One in the header
    // (toward="down"): its actions drop down under it, over the page, so none covers a bar beside it. One at the foot of
    // the sidebar (toward="up"): they rise over it, the same column the other way.
    <div
      ref={root}
      className={`goo [--size:36px] [--step:-46px] relative flex-none w-[var(--size)] h-[var(--size)] [&_button]:absolute [&_button]:top-0 [&_button]:right-0 [&_button]:w-[var(--size)] [&_button]:h-[var(--size)] [&_button]:rounded-[50%] [&_button]:flex [&_button]:items-center [&_button]:justify-center [&_button]:p-0 [&_button]:border-0 [&_button]:[background:none] [&_button]:text-[var(--goo-glyph,var(--bg))] [&_button]:font-normal [&_button:focus-visible]:[outline:2px_solid_var(--ring)] [&_button:focus-visible]:outline-offset-2 motion-reduce:[&_svg]:[transition:none]! data-[toward=right]:[--step:46px] [&[data-toward='right']_:is(.goo-blob,_button)]:left-0 [&[data-toward='right']_:is(.goo-blob,_button)]:right-auto data-[toward=down]:[--step:46px] [&:is([data-toward='down'],[data-toward='up'])[data-open]_:is(.goo-blob:not(.goo-blob-main),_.goo-action)]:[transform:translateY(calc(var(--i)_*_var(--step)))] [&[data-toward='up']_.goo-blob]:top-auto [&[data-toward='up']_.goo-blob]:bottom-0 ${className}`.trim()}
      // With no plus to name them, the actions are a group by that name.
      role={held === undefined ? undefined : "group"}
      aria-label={held === undefined ? undefined : label}
      data-open={open ? "" : undefined}
      data-toward={toward}
      style={{ "--n": actions.length } as CSSProperties}
    >
      <svg className="goo-defs absolute" width={0} height={0} aria-hidden focusable="false">
        <defs>
          {/* Blurred, then cut off where it is mostly there: two droplets near each other run together. */}
          <filter id="goo-filter" x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur in="SourceGraphic" stdDeviation={4} result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>
      <div className="goo-blobs absolute top-0 right-0 w-[calc(var(--size)_-_var(--n)_*_var(--step))] h-[var(--size)] pointer-events-none [filter:url(#goo-filter)] [.goo[data-toward='right']_&]:left-0 [.goo[data-toward='right']_&]:right-auto [.goo[data-toward='right']_&]:w-[calc(var(--size)_+_var(--n)_*_var(--step))] [.goo[data-toward='down']_&]:w-[var(--size)] [.goo[data-toward='down']_&]:h-[calc(var(--size)_+_var(--n)_*_var(--step))] [.goo[data-toward='up']_&]:top-auto [.goo[data-toward='up']_&]:bottom-0 [.goo[data-toward='up']_&]:w-[var(--size)] [.goo[data-toward='up']_&]:h-[calc(var(--size)_-_var(--n)_*_var(--step))]" aria-hidden>
        {actions.map((a, i) => (
          <span key={a.label} className="goo-blob absolute top-0 right-0 w-[var(--size)] h-[var(--size)] rounded-[50%] bg-[var(--goo-ink,var(--solid))] [transform:scale(0.7)] [transition:transform_400ms_cubic-bezier(0.22,1,0.36,1)] [transition-delay:calc((var(--n)_-_var(--i))_*_40ms)] [.goo[data-open]_&:not(.goo-blob-main)]:[transform:translateX(calc(var(--i)_*_var(--step)))] [.goo[data-open]_&:not(.goo-blob-main)]:[transition-timing-function:cubic-bezier(0.34,1.36,0.64,1)] [.goo[data-open]_&:not(.goo-blob-main)]:[transition-delay:calc((var(--i)_-_1)_*_40ms)] motion-reduce:[transition:none]!" style={nth(i)} />
        ))}
        <span className="goo-blob absolute top-0 right-0 w-[var(--size)] h-[var(--size)] rounded-[50%] bg-[var(--goo-ink,var(--solid))] [.goo[data-open]_&:not(.goo-blob-main)]:[transform:translateX(calc(var(--i)_*_var(--step)))] [.goo[data-open]_&:not(.goo-blob-main)]:[transition-timing-function:cubic-bezier(0.34,1.36,0.64,1)] [.goo[data-open]_&:not(.goo-blob-main)]:[transition-delay:calc((var(--i)_-_1)_*_40ms)] motion-reduce:[transition:none]! goo-blob-main [transform:none] [transition:none]" />
      </div>
      {held === undefined && (
        <Tooltip
          side={side}
          trigger={
            <button ref={plus} type="button" className="goo-toggle z-1 [&>svg]:[transition:transform_250ms_cubic-bezier(0.22,1,0.36,1)] [.goo[data-open]_&>svg]:[transform:rotate(45deg)]" aria-expanded={open} aria-label={label} onClick={() => (open || onOpen?.(), setOpen(!open))}>
              {icon ? <IconSwap name={open ? "cancel-01" : icon} size={18} /> : <Icon name="add-01" size={18} />}
            </button>
          }
        >
          {label}
        </Tooltip>
      )}
      {actions.map((a, i) => (
        <Tooltip
          key={a.label}
          side={column ? side : undefined}
          trigger={
            <button
              type="button"
              className="goo-action opacity-0 [transform:scale(0.5)] pointer-events-none [transition:transform_400ms_cubic-bezier(0.22,1,0.36,1),opacity_150ms_ease-in-out] [transition-delay:calc((var(--n)_-_var(--i))_*_40ms)] [.goo[data-open]_&]:opacity-100 [.goo[data-open]_&]:[transform:translateX(calc(var(--i)_*_var(--step)))] [.goo[data-open]_&]:pointer-events-auto [.goo[data-open]_&]:[transition-timing-function:cubic-bezier(0.34,1.36,0.64,1),ease-in-out] [.goo[data-open]_&]:[transition-delay:calc((var(--i)_-_1)_*_40ms)] [&_svg]:[transition:transform_150ms_cubic-bezier(0.22,1,0.36,1)] [&:hover_svg]:[transform:scale(1.12)] motion-reduce:[transition:none]!"
              style={nth(i)}
              aria-label={a.label}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                setOpen(false, true);
                a.onClick(plus.current);
              }}
            >
              {a.glyph ?? <Icon name={a.icon} />}
            </button>
          }
        >
          {a.label}
        </Tooltip>
      ))}
    </div>
  );
}
