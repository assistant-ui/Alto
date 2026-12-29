import { ActivityGraph } from "alto-ui/kit/activity-graph";

// The 26 weeks to a Sunday: busy in the middle of a week, quiet at its end, and a little more every week.
const DAYS = Array.from({ length: 182 }, (_, day) => {
  const weekday = [3, 5, 6, 5, 4, 1, 0][day % 7]!;
  return Math.max(0, Math.round(weekday * (0.6 + day / 300) + 3 * Math.sin(day * 12.9898) - 1));
});

export default function Messages() {
  return <ActivityGraph title="Messages" data={DAYS} end={new Date(2026, 11, 20)} noun={["message", "messages"]} />;
}
