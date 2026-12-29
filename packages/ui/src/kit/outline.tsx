// A long page's headings at its edge. From Pages.
import { useState, type CSSProperties } from "react";
import "./outline.css";

export interface Heading {
  id: string;
  /** 1 to 3. */
  level: number;
  text: string;
}

/** A dash each, longer for a longer name, and dark for the one being read. Under the pointer, or with the keyboard in it, their names stand beside the dashes. It stands in the middle of the right edge of what it is in, which needs `position: relative`. */
export function Outline({ label = "Headings", heads, reading, onGo }: { label?: string; heads: Heading[]; reading?: string; onGo: (id: string) => void }) {
  const [over, setOver] = useState<string>();
  return (
    <nav className="heads" aria-label={label} onPointerLeave={() => setOver(undefined)}>
      {/* The names are the same buttons, for the keyboard. */}
      <div className="heads-dashes" aria-hidden>
        {heads.map((h) => (
          <span key={h.id} data-on={h.id === reading || undefined} data-over={h.id === over || undefined} style={{ "--w": `${Math.min(22, 10 + h.text.length * 0.45) + (h.level === 1 ? 4 : 0)}px` } as CSSProperties} onPointerEnter={() => setOver(h.id)} onClick={() => onGo(h.id)} />
        ))}
      </div>
      <div className="heads-names">
        {heads.map((h) => (
          <button key={h.id} type="button" style={{ "--level": h.level } as CSSProperties} data-over={h.id === over || undefined} aria-current={h.id === reading || undefined} onPointerEnter={() => setOver(h.id)} onClick={() => onGo(h.id)}>
            {h.text || "Untitled"}
          </button>
        ))}
      </div>
    </nav>
  );
}
