import { Switch } from "alto-ui/kit";
import { useState } from "react";

export default function Switches() {
  const [booked, setBooked] = useState(true);
  const [remind, setRemind] = useState(false);
  return (
    <div style={{ display: "grid", gap: 12, width: 232 }}>
      <label className="panel-switch">
        Booked
        <Switch label="Booked" on={booked} onChange={setBooked} />
      </label>
      <label className="panel-switch">
        Remind me the day before
        <Switch label="Remind me the day before" on={remind} onChange={setRemind} />
      </label>
      <label className="panel-switch">
        Share my location
        <Switch label="Share my location" on={false} disabled onChange={() => {}} />
      </label>
    </div>
  );
}
