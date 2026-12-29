import { Chart } from "alto-ui/kit/chart";
import { Column } from "diagrammatic";

const DAYS = [
  { label: "Mon", value: 42 },
  { label: "Tue", value: 68 },
  { label: "Wed", value: 31 },
  { label: "Thu", value: 95 },
  { label: "Fri", value: 57 },
];

export default function Spent() {
  return (
    <Chart tip={(i) => DAYS[i] && `${DAYS[i].label}, €${DAYS[i].value}`}>
      {(width) => <Column title="Spent each day" items={DAYS} width={width} height={200} yTicks={4} format={(v) => `€${v}`} />}
    </Chart>
  );
}
