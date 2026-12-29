import { DeckCard } from "alto-ui/kit";
import coffee from "./places/coffee.jpg";
import park from "./places/park.jpg";
import rooftops from "./places/rooftops.jpg";

const open = () => {};

export default function Decks() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 12 }}>
      <DeckCard title="Weekly business review" about="8 slides" image={coffee} words="Week 21" onClick={open} />
      <DeckCard title="Lisbon launch plan" about="12 slides" image={rooftops} words="Lisbon, in spring" onClick={open} />
      <DeckCard title="Team introductions" about="6 slides" image={park} words="Hello, everyone" onClick={open} />
    </div>
  );
}
