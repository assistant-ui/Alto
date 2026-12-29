import { Location01Icon } from "@hugeicons/core-free-icons";
import { Autocomplete } from "alto-ui/kit";
import { useState } from "react";

const CITIES = ["Amsterdam", "Barcelona", "Berlin", "Copenhagen", "Lisbon", "London", "Madrid", "Milan", "New York", "Paris", "Porto", "Prague", "Rome", "Tokyo", "Vienna"];

export default function City() {
  const [city, setCity] = useState("");
  return (
    <div style={{ width: 264 }}>
      <Autocomplete label="City" icon={Location01Icon} placeholder="Where to? Try “lo”" clear value={city} options={CITIES} onChange={setCity} />
    </div>
  );
}
