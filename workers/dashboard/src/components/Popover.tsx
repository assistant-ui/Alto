import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

type PopoverProps = Omit<ComponentPropsWithoutRef<"button">, "content"> & {
  content: ReactNode;
};

/** An informative popover on a button. Hover or keyboard focus previews it. Pressing the
 * button also shows it on touch screens, without taking over the button's own action. */
export function Popover({ content, children, onClick, ...button }: PopoverProps) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<number>(undefined);
  const stay = () => clearTimeout(timer.current);
  const leave = () => {
    stay();
    timer.current = window.setTimeout(() => panel.current?.hidePopover(), 150);
  };
  const show = () => {
    stay();
    if (panel.current && trigger.current) panel.current.showPopover({ source: trigger.current });
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      <button
        type="button"
        {...button}
        ref={trigger}
        aria-describedby={id}
        popoverTarget={id}
        popoverTargetAction="show"
        onClick={(e) => {
          // Show before the action can disable its button, including on a tap with no hover.
          show();
          onClick?.(e);
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") show();
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") leave();
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) show();
        }}
        onBlur={(e) => {
          if (e.relatedTarget) leave();
        }}
      >
        {children}
      </button>
      <div id={id} ref={panel} className="popover" role="tooltip" popover="auto" onPointerEnter={stay} onPointerLeave={leave}>
        {content}
      </div>
    </>
  );
}
