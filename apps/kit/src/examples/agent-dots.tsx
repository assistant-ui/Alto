import { AgentDots } from "alto-ui/kit";
import { useState } from "react";

const LOOKS = [{ name: "Waiting" }, { name: "Writing", looking: true }, { name: "Speaking", speaking: true }, { name: "Large", size: 56 }];

export default function Eyes() {
  const [, setAsked] = useState(0);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "end", gap: 28 }}>
      {LOOKS.map(({ name, ...look }) => (
        <div key={name} style={{ display: "grid", justifyItems: "center", gap: 10, color: "var(--ink-2)" }}>
          <AgentDots label={`Assistant, ${name.toLowerCase()}`} {...look} onClick={() => setAsked((n) => n + 1)} />
          {name}
        </div>
      ))}
    </div>
  );
}
