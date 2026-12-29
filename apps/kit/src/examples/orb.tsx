import { Orb } from "alto-ui/kit/orb";
import { useState } from "react";

export default function Orbs() {
  const [seed, setSeed] = useState("aiellie");
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 20 }}>
      <Orb seed={seed} size={160} radius={80} />
      <div style={{ display: "flex", gap: 8 }}>
        {["Ana", "Ben", "Chloe", "Dev"].map((name) => (
          <Orb key={name} seed={name} size={32} radius={16} />
        ))}
      </div>
      <label className="field" style={{ width: 200 }}>
        <input aria-label="Seed" autoComplete="off" value={seed} onChange={(e) => setSeed(e.target.value)} />
      </label>
    </div>
  );
}
