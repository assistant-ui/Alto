// An assistant's eyes. On their own so a page that doesn't load the rest of the kit draws them too: Alto's shell, in its corner
// (workers/dashboard/src/layout.tsx). Their look is agent-dots.css, in the kit's tokens that the shell has as well (shared.css --kit-*).
import type { ComponentProps, CSSProperties } from "react";
import { cx } from "./cx";
import { Glass } from "./glass";
import "./agent-dots.css";

type Looks = { label?: string; looking?: boolean; speaking?: boolean; size?: number; pill?: boolean; glass?: boolean };
/**
 * An assistant as two eyes. They hold still while nothing happens, neither following the pointer nor blinking: that is
 * "too distracting" (Simon, Dec 24, 2026). `looking`: down, at what it writes under them. `speaking`: they shimmer. `pill`: it floats over the page, in the ground, shadow and height of a pill;
 * `glass`: of glass instead, for a button. With no `onClick` it is a picture;
 * with one, a button, which takes what a button does, its `children` over the eyes.
 */
export function AgentDots({ label = "Assistant", looking, speaking, pill, glass, size = pill ? 32 : 36, className, onClick, children, ...rest }: Looks & Omit<ComponentProps<"button">, "style" | "type">) {
  const look = { className: cx("agent-dots", glass ? "is-clear" : pill && "is-pill", speaking && "is-speaking", className), "aria-label": label, style: { "--size": `${size}px` } as CSSProperties };
  const inside = (
    <span className="agent-eyes" style={looking ? { translate: `0 ${size * 0.14}px` } : undefined}>
      <i />
      <i />
    </span>
  );
  if (!onClick)
    return (
      <span role="img" {...look}>
        {inside}
      </span>
    );
  const button = (
    <button type="button" {...rest} {...look} onClick={onClick}>
      {inside}
      {children}
    </button>
  );
  if (!glass) return button;
  return (
    <Glass live>
      {button}
    </Glass>
  );
}
