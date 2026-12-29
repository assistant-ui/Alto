import { Combobox } from "alto-ui/kit";
import { useState } from "react";

const named = (label: string) => ({ value: label.toLowerCase(), label });
const COUNTRIES = ["Brazil", "Canada", "Denmark", "France", "Germany", "Italy", "Japan", "Mexico", "Norway", "Portugal", "Spain", "Sweden"].map(named);
const LABELS = ["Bug", "Design", "Docs", "Idea", "Question", "Research"].map(named);

export default function Pickers() {
  const [country, setCountry] = useState<string | null>("france");
  const [labels, setLabels] = useState(["bug", "design"]);
  return (
    <div style={{ display: "grid", gap: 12, width: 264 }}>
      <Combobox label="Country" placeholder="Find a country" options={COUNTRIES} value={country} onChange={setCountry} />
      <Combobox label="Labels" placeholder="Add a label" multiple options={LABELS} value={labels} onChange={setLabels} />
    </div>
  );
}
