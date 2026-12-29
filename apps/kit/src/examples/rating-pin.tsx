import { RatingPin } from "alto-ui/kit";
import { useState } from "react";

const PLACES = [
  { name: "Tram 28 café", value: 4.8 },
  { name: "Harbor kitchen", value: 4.1 },
  { name: "Corner bakery", value: 3.7 },
];

export default function Places() {
  const [open, setOpen] = useState("");
  return (
    <div style={{ display: "flex", gap: 12, padding: 24, borderRadius: 16, background: "var(--press)" }}>
      {PLACES.map((place) => (
        <RatingPin key={place.name} {...place} on={open === place.name} onClick={() => setOpen(open === place.name ? "" : place.name)} />
      ))}
    </div>
  );
}
