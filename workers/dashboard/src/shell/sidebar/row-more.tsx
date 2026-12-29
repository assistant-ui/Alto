import { useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../components/button";
import { Menu } from "../../components/menu";

/** A row's More, at its end under the pointer: a menu of what can be done with the thing. */
export function More({ name, children }: { name: string; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={button} size="md" icon="more-horizontal" label={`More for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu label={name} anchor={button.current} align="end" width={180} sideOffset={7} onClose={() => setOpen(false)}>
          {children}
        </Menu>
      )}
    </>
  );
}
