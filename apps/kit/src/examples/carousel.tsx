import { Carousel } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";

const PLACES = ["Lisbon", "Porto", "Sintra", "Évora", "Faro", "Braga", "Coimbra"];

export default function Places() {
  return (
    <div style={{ width: "min(340px, 100%)" }}>
      <Carousel label="Places" show={3}>
        {PLACES.map((place) => (
          <div key={place} style={{ display: "grid", justifyItems: "center", gap: 8, padding: "16px 4px 12px", borderRadius: 16, background: "var(--track)" }}>
            <Orb seed={place} size={32} still />
            {place}
          </div>
        ))}
      </Carousel>
    </div>
  );
}
