import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { Glass } from "./glass";
import { Icon, type AnyIcon } from "./icons";
import { Menu } from "./menu";
import { Tip } from "./tip";
import "./glass-bar.css";

/** A button on glass of its own, over a picture, a map or what scrolls. With no words it is round, and `label` names it. `main`: the one main thing here, tinted. Two tinted ones beside each other are none. */
export function GlassButton({ icon, label, main, expanded, onClick, children }: { icon?: AnyIcon; label?: string; main?: boolean; expanded?: boolean; onClick: () => void; children?: ReactNode }) {
  const button = (
    <button type="button" aria-label={children ? undefined : label} aria-expanded={expanded} onClick={onClick}>
      {icon && <Icon name={icon} size={20} />}
      {children}
    </button>
  );
  return (
    <Glass live className={cx("glass-btn", !children && "is-round", main && "is-main")}>
      {children || !label ? button : <Tip label={label}>{button}</Tip>}
    </Glass>
  );
}

/** Icon buttons that do things of one kind, on one piece of glass. Never words and icons on the same piece. `frosted`: over fine detail, such as a map, that would show through clear glass. */
export function GlassGroup({ frosted, children }: { frosted?: boolean; children: ReactNode }) {
  return <Glass frosted={frosted} className="glass-group">{children}</Glass>;
}

/** A button on glass that grows into its menu. Its rows are `Item`s. */
export function GlassMenu({ label, icon = MoreHorizontalIcon, children }: { label: string; icon?: AnyIcon; children: ReactNode }) {
  return (
    <Glass live className="glass-btn is-round">
      <Menu label={label} className="glass-menu" align="end" offset={-44} width={220} trigger={<button type="button" aria-label={label}><Icon name={icon} size={20} /></button>}>
        {children}
      </Menu>
    </Glass>
  );
}

/** What is done with a page, over its top: `start` goes back, `title` is under 15 letters, and the rest is at the end, in a `GlassGroup` for each kind. What scrolls under it fades out, so its title can be read. */
export function GlassBar({ label, title, start, children }: { label: string; title?: string; start?: ReactNode; children?: ReactNode }) {
  return (
    <div className="glass-bar" role="group" aria-label={label}>
      <div>{start}</div>
      {title && <h2>{title}</h2>}
      <div>{children}</div>
    </div>
  );
}
