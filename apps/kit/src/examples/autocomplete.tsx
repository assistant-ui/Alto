import { Location01Icon } from "@hugeicons/core-free-icons";
import { Autocomplete } from "alto-ui/kit";
import { useState } from "react";

const CITIES = [
  ["Amsterdam", "Netherlands"],
  ["Barcelona", "Spain"],
  ["Berlin", "Germany"],
  ["Copenhagen", "Denmark"],
  ["Lisbon", "Portugal"],
  ["London", "United Kingdom"],
  ["Madrid", "Spain"],
  ["Milan", "Italy"],
  ["New York", "United States"],
  ["Paris", "France"],
  ["Porto", "Portugal"],
  ["Prague", "Czechia"],
  ["Rome", "Italy"],
  ["Tokyo", "Japan"],
  ["Vienna", "Austria"],
].map(([city, country]) => ({ value: city!, label: city!, end: country }));

export default function City() {
  const [city, setCity] = useState("");
  return (
    <div style={{ width: 264 }}>
      <Autocomplete label="City" icon={Location01Icon} placeholder="Where to? Try “lo”" clear value={city} options={CITIES} onChange={setCity} />
    </div>
  );
}
