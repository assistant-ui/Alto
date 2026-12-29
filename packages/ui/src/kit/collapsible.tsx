import { Collapsible as Root, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import type { ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./collapsible.css";

/** One section that opens under its name. `end`: a word after the name, such as how many are in it. `open`: it is at first. */
export function Collapsible({ label, icon, end, open, children }: { label: string; icon?: AnyIcon; end?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <Root className="collapsible" defaultOpen={open}>
      <CollapsibleTrigger className="collapsible-head">
        {icon && <Icon name={icon} size={16} />}
        <span>{label}</span>
        {end !== undefined && <span className="collapsible-end">{end}</span>}
        <Icon name="chevron-down" />
      </CollapsibleTrigger>
      <CollapsiblePanel className="collapsible-panel">
        <div>{children}</div>
      </CollapsiblePanel>
    </Root>
  );
}
