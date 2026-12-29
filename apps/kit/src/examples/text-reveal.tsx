import { TextReveal } from "alto-ui/kit";
import { useState } from "react";

export default function Reveal() {
  const [time, setTime] = useState(0);
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 16, textAlign: "center" }}>
      <TextReveal key={time}>
        <p style={{ fontSize: 15, fontWeight: 500 }}>Lisbon in June</p>
        <p>Five days, four friends, one flat.</p>
      </TextReveal>
      <button type="button" className="muted-btn" onClick={() => setTime(time + 1)}>
        Play again
      </button>
    </div>
  );
}
