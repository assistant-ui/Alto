import { DatePicker } from "alto-ui/kit";
import { useState } from "react";

/** The day so many from now, as a date picker writes it. */
const day = (from: number) => {
  const d = new Date();
  d.setDate(d.getDate() + from);
  return d.toLocaleDateString("sv");
};

export default function When() {
  const [due, setDue] = useState<string | null>(day(1));
  const [trip, setTrip] = useState<[string, string] | null>([day(2), day(6)]);
  return (
    <div style={{ display: "grid", gap: 12, width: 232 }}>
      <DatePicker label="Due" value={due} min={day(0)} onChange={setDue} />
      <DatePicker label="Trip" range value={trip} onChange={setTrip} />
      <DatePicker label="Booked" disabled value={day(0)} onChange={() => {}} />
    </div>
  );
}
