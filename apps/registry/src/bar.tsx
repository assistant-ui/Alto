// The bar: the app, a field to find a component, what the page adds at its end, and for a file Share.
import { DropletIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { AppName } from "alto-ui/app-name";
import { IconButton, SharePill, TextField } from "alto-ui/kit";
import { ThemeToggle } from "alto-ui/kit/theme";
import type { ReactNode } from "react";
import { Mark } from "../../kit/src/mark";
import { setGlass, useGlass } from "./glass";

function GlassToggle() {
  const on = useGlass();
  return <IconButton icon={DropletIcon} label="Liquid glass" on={on} onClick={() => setGlass(!on)} />;
}

/** How everything is drawn: on glass, and light or dark. */
export const Looks = () => (
  <div className="pill looks">
    <GlassToggle />
    <ThemeToggle />
  </div>
);

export const Bar = ({ query, onQuery, viewOnly, onShare, children }: { query?: string; onQuery?: (query: string) => void; viewOnly?: boolean; onShare?: () => void; children?: ReactNode }) => (
  <header className="bar">
    <div className="bar-side">
      <span className="pill kit-mark">
        <Mark />
        <span className="sr-only"><AppName /></span>
      </span>
      {onQuery && (
        <div className="registry-find">
          <TextField label="Search components" placeholder="Search" icon={Search01Icon} clear value={query ?? ""} onChange={(e) => onQuery(e.target.value)} />
        </div>
      )}
    </div>
    <div className="bar-side">
      {viewOnly && (
        <p className="pill is-words">
          <span>View only</span>
        </p>
      )}
      {children}
      <Looks />
      {onShare && <SharePill people={[]} onPeople={() => {}} onShare={onShare} />}
    </div>
  </header>
);
