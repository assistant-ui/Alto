import type { ReactNode } from "react";
import { Glass } from "./glass";
import "./quote-card.css";

/** A few words on a piece of glass, with something small behind it that barely turns, which the glass bends at its edge: `children`, an `Orb` of 64 at a low `speed`. `quote` comes without quotation marks. `name`: who said it, where that matters. */
export function QuoteCard({ quote, name, children }: { quote: string; name?: string; children: ReactNode }) {
  return (
    <figure className="quote-card">
      <div className="quote-behind" aria-hidden>
        {children}
      </div>
      <Glass>
        <blockquote>{quote}</blockquote>
        {name && <figcaption>{name}</figcaption>}
      </Glass>
    </figure>
  );
}
