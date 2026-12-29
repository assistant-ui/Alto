import { PEOPLE_COLORS, PersonBox, PersonCaret, PersonSelection, type PersonThere } from "alto-ui/kit";
import { useEffect, useState } from "react";
import rooftops from "./places/rooftops.jpg";

const ANA: PersonThere = { name: "Ana Silva", color: PEOPLE_COLORS[4]! };
const BEN: PersonThere = { name: "Ben Ito", color: PEOPLE_COLORS[0]! };
const BO: PersonThere = { name: "Bo Lind", color: PEOPLE_COLORS[1]! };
const LINE = "The 28 tram fills up by nine, so we walk up first and ride it back down after lunch.";

/** How much of the line Ben has written: he writes it, waits, and begins again. */
function useWriting() {
  const [at, setAt] = useState(24);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setAt(LINE.length);
    const next = setTimeout(() => setAt(at < LINE.length ? at + 1 : 0), at === LINE.length ? 4000 : 70 + (at % 5) * 20);
    return () => clearTimeout(next);
  }, [at]);
  return at;
}

export default function People() {
  const at = useWriting();
  return (
    <article style={{ display: "grid", gap: 20, width: "min(480px, 100%)", fontSize: 15, lineHeight: "26px" }}>
      <h2 style={{ font: "500 24px/30px var(--font)" }}>Lisbon in May</h2>
      <p>
        We land on Friday at noon.{" "}
        <PersonSelection person={ANA}>Dinner is at eight in Alfama</PersonSelection>
        <PersonCaret person={ANA} open />, and the table is for six.
      </p>
      <p>
        {LINE.slice(0, at)}
        <PersonCaret person={BEN} at={at} />
        {/* The rest holds its place, so the page doesn't move as he writes. */}
        <span style={{ visibility: "hidden" }}>{LINE.slice(at)}</span>
      </p>
      <PersonBox person={BO} style={{ marginTop: 8 }}>
        <img src={rooftops} alt="Rooftops in Lisbon" style={{ display: "block", width: "100%", height: 160, objectFit: "cover", borderRadius: 10 }} />
      </PersonBox>
    </article>
  );
}
