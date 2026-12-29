import { Checkbox } from "alto-ui/kit";
import { useState } from "react";

const PACK = ["Passport", "Charger", "Rain jacket"];

export default function Packing() {
  const [packed, setPacked] = useState(["Passport"]);
  const all = packed.length === PACK.length;
  return (
    <div style={{ display: "grid", gap: 12, width: 232 }}>
      <label className="panel-switch">
        Everything
        <Checkbox label="Everything" checked={all} mixed={packed.length > 0 && !all} onChange={() => setPacked(all ? [] : PACK)} />
      </label>
      {PACK.map((thing) => (
        <label key={thing} className="panel-switch">
          {thing}
          <Checkbox label={thing} checked={packed.includes(thing)} onChange={(on) => setPacked(on ? [...packed, thing] : packed.filter((p) => p !== thing))} />
        </label>
      ))}
      <label className="panel-switch">
        Boarding pass
        <Checkbox label="Boarding pass" checked={false} disabled onChange={() => {}} />
      </label>
    </div>
  );
}
