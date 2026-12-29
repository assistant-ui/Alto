import { Code } from "alto-ui/kit/code";

const TRIP = `// The trips in a file, the next one first.
export function upcoming(trips: Trip[], today = new Date()) {
  return trips
    .filter((trip) => trip.leaves > today)
    .sort((a, b) => a.leaves - b.leaves)
    .slice(0, 5);
}`;

export default function Snippet() {
  return <Code title="trips.ts" language="ts" code={TRIP} />;
}
