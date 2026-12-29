import { DateInput } from "alto-ui/kit";
import { useState } from "react";

const YEAR = new Date().getFullYear();

export default function Dates() {
  const [birthday, setBirthday] = useState<string | null>(null);
  const [leaves, setLeaves] = useState<string | null>(`${YEAR}-10-16T14:30`);
  const [checkIn, setCheckIn] = useState<string | null>(`${YEAR + 1}-02-01`);
  return (
    <div style={{ display: "grid", gap: 12, width: 220 }}>
      <label className="panel-named">
        <span>Birthday</span>
        <DateInput label="Birthday" value={birthday} onChange={setBirthday} />
      </label>
      <label className="panel-named">
        <span>Leaves</span>
        <DateInput label="Leaves" time value={leaves} onChange={setLeaves} />
      </label>
      <label className="panel-named">
        <span>Check-in</span>
        <DateInput label="Check-in" max={`${YEAR}-12-31`} value={checkIn} onChange={setCheckIn} />
      </label>
    </div>
  );
}
