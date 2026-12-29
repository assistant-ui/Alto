import { Outline } from "alto-ui/kit";
import { useState } from "react";

const HEADS = [
  { id: "plan", level: 1, text: "Four days in Lisbon" },
  { id: "one", level: 2, text: "Day one: the old town" },
  { id: "tram", level: 3, text: "Tram 28" },
  { id: "two", level: 2, text: "Day two: Sintra" },
  { id: "food", level: 1, text: "Where to eat" },
  { id: "pack", level: 1, text: "Packing" },
];

export default function Page() {
  const [reading, setReading] = useState("one");
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", padding: "40px 72px 40px 40px" }}>
      <h2 style={{ font: "500 24px/30px var(--font)" }}>{HEADS.find((h) => h.id === reading)!.text}</h2>
      <p style={{ marginTop: 8, color: "var(--ink-2)" }}>The headings are at the right edge.</p>
      <Outline heads={HEADS} reading={reading} onGo={setReading} />
    </div>
  );
}
