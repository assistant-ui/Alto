import { Accordion as Root, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger } from "@ui-sdk/react/accordion";
import type { ReactNode } from "react";
import { Icon } from "./icons";
import "./accordion.css";

/** Names in a list, each opening what is under it. One is open at a time, or any with `multiple`. `open`: which are at first. */
export function Accordion({ items, open, multiple }: { items: { value: string; label: string; content: ReactNode; disabled?: boolean }[]; open?: string[]; multiple?: boolean }) {
  return (
    <Root className="accordion" defaultValue={open} multiple={multiple}>
      {items.map(({ value, label, content, disabled }) => (
        <AccordionItem key={value} className="accordion-item" value={value} disabled={disabled}>
          <AccordionHeader className="accordion-head">
            <AccordionTrigger>
              <span>{label}</span>
              <Icon name="chevron-down" />
            </AccordionTrigger>
          </AccordionHeader>
          <AccordionPanel className="accordion-panel">
            <div>{content}</div>
          </AccordionPanel>
        </AccordionItem>
      ))}
    </Root>
  );
}
