import { Add01Icon } from "@hugeicons/core-free-icons";
import { useRef, useState, type CSSProperties } from "react";
import { cx } from "./cx";
import { GlassButton } from "./glass-bar";
import type { AnyIcon } from "./icons";
import "./glass-actions.css";

/** One button on glass that two to four more come out of, for making something new over a picture or a canvas. More than that is a `GlassMenu`. */
export function GlassActions({ label, icon = Add01Icon, actions }: { label: string; icon?: AnyIcon; actions: { icon: AnyIcon; label: string; onClick: () => void }[] }) {
  const node = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    node.current?.querySelector<HTMLElement>(".glass-actions-main button")?.focus({ preventScroll: true });
    setOpen(false);
  };
  return (
    <div
      ref={node}
      className={cx("glass-actions", open && "is-open")}
      role="group"
      aria-label={label}
      onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), close())}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <div className="glass-actions-main">
        <GlassButton icon={icon} label={label} main expanded={open} onClick={() => setOpen(!open)} />
      </div>
      {actions.map((action, i) => (
        <div key={action.label} style={{ "--i": i } as CSSProperties} inert={!open}>
          <GlassButton icon={action.icon} label={action.label} onClick={() => (close(), action.onClick())} />
        </div>
      ))}
    </div>
  );
}
