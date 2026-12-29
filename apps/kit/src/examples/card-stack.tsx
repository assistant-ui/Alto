import { CardStack } from "alto-ui/kit";

const STOPS = [
  { day: "Monday", place: "Alfama" },
  { day: "Tuesday", place: "Sintra" },
  { day: "Wednesday", place: "Belém" },
];

export default function Stack() {
  return (
    <CardStack width={96} height={112}>
      {STOPS.map(({ day, place }) => (
        <div key={day} style={{ padding: 12 }}>
          <p style={{ fontWeight: 500 }}>{place}</p>
          <p style={{ color: "var(--ink-2)", fontSize: 12 }}>{day}</p>
        </div>
      ))}
    </CardStack>
  );
}
