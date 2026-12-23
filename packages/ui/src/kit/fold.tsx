import type { ReactNode } from "react";

// A module of its own, so a piece the shell loads alone (sidebar.tsx) has it without the rest of the kit.
/** What opens under the row that was pressed, and closes the way it came. While it is closed nothing in it can be reached. */
export const Fold = ({ id, open, children }: { id?: string; open: boolean; children: ReactNode }) => (
  <div id={id} className="fold" data-open={open || undefined} inert={!open}>
    <div>{children}</div>
  </div>
);
