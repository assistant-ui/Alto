import { Calendar, Segments } from "alto-ui/kit";
import { useState } from "react";

/** The day so many from now, as a calendar writes it. */
const day = (from: number) => {
  const d = new Date();
  d.setDate(d.getDate() + from);
  return d.toLocaleDateString("sv");
};

export default function When() {
  const [show, setShow] = useState("trip");
  const [due, setDue] = useState<string | null>(day(1));
  const [trip, setTrip] = useState<[string, string] | null>([day(2), day(6)]);
  return (
    <div style={{ display: "grid", gap: 12, width: 232 }}>
      <Segments label="Pick" value={show} onChange={setShow} options={[{ value: "day", label: "A day" }, { value: "trip", label: "A few days" }]} />
      {show === "day" ? <Calendar label="Due" value={due} onChange={setDue} /> : <Calendar label="Trip" range value={trip} onChange={setTrip} />}
    </div>
  );
}
