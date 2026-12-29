import { useEffect, useState } from "react";
import { ActivityGraph } from "alto-ui/kit/activity-graph";
import "./widget.css";
import "./agent-activity.css";

// 20 weeks: busy in the middle of a week, quiet at its end, and a little more every week.
const SAMPLE = Array.from({ length: 140 }, (_, day) => Math.max(0, Math.round([3, 5, 6, 5, 4, 1, 0][day % 7]! * (0.5 + day / 160) + 3 * Math.sin(day * 12.9898) - 1)));

/** `data`: how many on each day, oldest first, the last of them today. */
export default function AgentActivity({ title = "Agent runs", data = SAMPLE, noun = ["run", "runs"] }: { title?: string; data?: number[]; noun?: [one: string, many: string] }) {
  // A server doesn't know what day it is for them.
  const [today, setToday] = useState<Date>();
  useEffect(() => setToday(new Date()), []);
  return <div className="widget is-card agent-activity">{today && <ActivityGraph title={title} data={data} end={today} noun={noun} />}</div>;
}
