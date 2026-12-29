import { Separator as Root } from "@ui-sdk/react/separator";
import type { ReactNode } from "react";
import "./separator.css";

/** A hairline between things that don't belong together, with a word in its middle such as "or". `vertical`: between things in a row. In a menu it is `Line`. */
export const Separator = ({ vertical, children }: { vertical?: boolean; children?: ReactNode }) =>
  children && !vertical ? (
    <div className="separator-named">
      <Root className="separator" decorative />
      {children}
      <Root className="separator" decorative />
    </div>
  ) : (
    <Root className="separator" orientation={vertical ? "vertical" : "horizontal"} />
  );
