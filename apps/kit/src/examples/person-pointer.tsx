import { PEOPLE_COLORS, PersonPointer } from "alto-ui/kit";
import { useEffect, useState } from "react";

const ANA = { name: "Ana", color: PEOPLE_COLORS[4]! };
const BEN = { name: "Ben", color: PEOPLE_COLORS[0]! };
const WAYS = [
  [[40, 30], [190, 96]],
  [[120, 64], [172, 20]],
  [[70, 110], [60, 40]],
] as const;

export default function Pointers() {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const next = setInterval(() => setAt((n) => (n + 1) % WAYS.length), 1800);
    return () => clearInterval(next);
  }, []);
  const [ana, ben] = WAYS[at]!;
  return (
    <div style={{ position: "relative", width: 280, height: 180, borderRadius: 16, background: "radial-gradient(var(--line) 1px, transparent 1px) 0 0 / 16px 16px, var(--surface)", boxShadow: "var(--shadow-card)" }}>
      <PersonPointer person={ANA} x={ana[0]} y={ana[1]} />
      <PersonPointer person={BEN} x={ben[0]} y={ben[1]} />
    </div>
  );
}
