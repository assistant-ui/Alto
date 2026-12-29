import type { ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./badge.css";

/** A word or a number about what it is beside: its state, a count, that it is new. Not a control. `accent`: new or in beta. `good`: it went well. `danger`: a problem. `solid`: a count that must be seen. `outline`: the quietest. */
export const Badge = ({ tone = "neutral", icon, children }: { tone?: "neutral" | "accent" | "good" | "danger" | "solid" | "outline"; icon?: AnyIcon; children: ReactNode }) => (
  <span className={`badge is-${tone}`}>
    {icon && <Icon name={icon} size={12} />}
    {children}
  </span>
);
