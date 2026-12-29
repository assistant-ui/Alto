import { ScrollArea } from "alto-ui/kit";

const TRIPS = ["Lisbon in four days", "Kyoto in spring", "The coast by train", "A week in the Alps", "Mexico City, to eat", "Copenhagen by bike", "Naples and the islands", "Seoul after dark", "The Scottish north", "Marrakech in winter", "Oslo for the light", "Buenos Aires"];

export default function Trips() {
  return (
    <div className="card" style={{ width: "min(280px, 100%)", padding: 0, overflow: "hidden" }}>
      <ScrollArea label="Trips" height={200}>
        <div style={{ display: "grid", gap: 14, padding: 16 }}>
          {TRIPS.map((trip) => (
            <span key={trip}>{trip}</span>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
