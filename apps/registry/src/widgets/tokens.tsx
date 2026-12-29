import { Line } from "diagrammatic";
import { Stat } from "alto-ui/kit";
import { Chart } from "alto-ui/kit/chart";
import "./widget.css";
import "./tokens.css";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SAMPLE = [
  { name: "This week", data: [0.6, 0.9, 0.8, 1.3, 1.5, 1.2, 1.7] },
  { name: "Last week", data: [0.5, 0.6, 0.8, 0.7, 0.9, 0.6, 0.8] },
];

/** `series`: this week's and the last one's, in millions, a number for each of `labels`. */
export default function Tokens({ value = "8M", change = "63%", up = true, labels = DAYS, series = SAMPLE }: { value?: string; change?: string; up?: boolean; labels?: string[]; series?: { name: string; data: number[] }[] }) {
  return (
    <div className="widget is-card tokens">
      <Stat label="Tokens this week" value={value} change={change} up={up} />
      <Chart tip={(i, name) => labels[i] && `${name}, ${labels[i]}: ${series.find((s) => s.name === name)?.data[i]}M`}>
        {(width) => <Line title="Tokens each day, in millions" labels={labels} series={series} width={width} height={164} yTicks={3} format={(v: number) => `${v}M`} />}
      </Chart>
    </div>
  );
}
