import { TraceWaterfall, type WaterfallSpan } from "alto-ui/kit";

const SPANS: WaterfallSpan[] = [
  { id: "run", name: "Plan a day in Lisbon", start: 0, duration: 4200, status: "running" },
  { id: "think", name: "Thinking", depth: 1, start: 0, duration: 640 },
  { id: "weather", name: "get_weather", depth: 1, start: 640, duration: 380, detail: [{ label: "City", value: "Lisbon" }, { label: "Result", value: "24°, clear" }] },
  { id: "search", name: "search_places", depth: 1, start: 1020, duration: 1450, detail: [{ label: "Query", value: "viewpoints near Alfama" }, { label: "Found", value: "12 places" }] },
  { id: "page", name: "open_page", depth: 2, start: 1500, duration: 520, status: "failed", detail: [{ label: "Error", value: "The page took too long to answer." }] },
  { id: "write", name: "Writing the plan", depth: 1, start: 2470, duration: 1730, status: "running" },
];

export default function Run() {
  return (
    <div style={{ width: "min(480px, 100%)" }}>
      <TraceWaterfall spans={SPANS} />
    </div>
  );
}
