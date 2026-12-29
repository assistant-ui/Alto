import { Pie } from "diagrammatic";
import { Chart } from "alto-ui/kit/chart";
import "./widget.css";
import "./models.css";

const SAMPLE = [
  { label: "Sonnet", value: 52 },
  { label: "Opus", value: 31 },
  { label: "Haiku", value: 17 },
];

/** `parts`: each model's share, in percent. */
export default function Models({ title = "Models", parts = SAMPLE }: { title?: string; parts?: { label: string; value: number }[] }) {
  return (
    <div className="widget is-card models">
      <span>{title}</span>
      <div>
        <Chart tip={(i) => parts[i] && `${parts[i].label}, ${parts[i].value}%`}>{() => <Pie title={title} items={parts} inner={0.62} legend={false} width={120} height={120} />}</Chart>
        <ul>
          {parts.map(({ label, value }) => (
            <li key={label}>
              {label}
              <span>{value}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
