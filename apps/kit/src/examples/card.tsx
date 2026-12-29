import { Avatar } from "alto-ui/kit";

const PLANS = [
  { who: "Ana Sousa", what: "Check in at the flat" },
  { who: "Ben Okafor", what: "Dinner at eight" },
];

export default function Card() {
  return (
    <ul className="card" style={{ width: "min(320px, 100%)" }}>
      {PLANS.map(({ who, what }) => (
        <li key={who} style={{ display: "flex", alignItems: "center", gap: 8, height: 40, padding: "0 10px", borderRadius: 10 }}>
          <span style={{ flex: 1 }}>{what}</span>
          <Avatar name={who} />
        </li>
      ))}
    </ul>
  );
}
