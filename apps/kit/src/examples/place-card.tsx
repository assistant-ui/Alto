import { PlaceCard } from "alto-ui/kit";
import coffee from "./places/coffee.jpg";
import park from "./places/park.jpg";
import rooftops from "./places/rooftops.jpg";

export default function Places() {
  return (
    <div style={{ display: "grid", gap: 12, width: "min(320px, 100%)" }}>
      <PlaceCard title="Corner street espresso" image={coffee} rating={4.1} kind="Coffee shop" price="$" status="Closed" onClick={() => {}} />
      <PlaceCard title="Rooftop viewpoint" image={rooftops} rating={4.8} kind="Viewpoint" status="Open all day" open onClick={() => {}} />
      <PlaceCard title="The long avenue" image={park} rating={4.6} kind="Park" price="Free" status="Open until 10" open onClick={() => {}} />
    </div>
  );
}
