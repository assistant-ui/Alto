import { TextAlignCenterIcon, TextAlignLeft01Icon, TextAlignRight01Icon } from "@hugeicons/core-free-icons";
import { Checkbox, ChoiceField, Segments, Switch } from "alto-ui/kit";
import { useState } from "react";

export default function Choices() {
  const [range, setRange] = useState("week");
  const [align, setAlign] = useState("left");
  const [who, setWho] = useState("ana");
  const [booked, setBooked] = useState(true);
  const [days, setDays] = useState(["Friday"]);
  return (
    <div style={{ display: "grid", gap: 12, width: 232 }}>
      <Segments label="Show" value={range} onChange={setRange} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} />
      <Segments
        label="Align"
        value={align}
        onChange={setAlign}
        options={[
          { value: "left", label: "Left", icon: TextAlignLeft01Icon },
          { value: "center", label: "Center", icon: TextAlignCenterIcon },
          { value: "right", label: "Right", icon: TextAlignRight01Icon },
        ]}
      />
      <ChoiceField label="Who" value={who} onChange={setWho} options={[{ value: "ana", label: "Ana Sousa" }, { value: "ben", label: "Ben Okafor" }]} />
      <label className="panel-switch">
        Booked
        <Switch label="Booked" on={booked} onChange={setBooked} />
      </label>
      {["Friday", "Saturday"].map((day) => (
        <label key={day} className="panel-switch">
          {day}
          <Checkbox label={day} checked={days.includes(day)} onChange={(on) => setDays(on ? [...days, day] : days.filter((d) => d !== day))} />
        </label>
      ))}
    </div>
  );
}
