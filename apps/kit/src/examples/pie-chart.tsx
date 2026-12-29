import { Chart } from "alto-ui/kit/chart";
import { Pie } from "diagrammatic";

const PARTS = [
  { label: "Walk", value: 46 },
  { label: "Train", value: 34 },
  { label: "Taxi", value: 20 },
];

export default function Ways() {
  return (
    <Chart tip={(i) => PARTS[i] && `${PARTS[i].label}, ${PARTS[i].value}%`}>
      {(width) => <Pie title="How you got around" items={PARTS} inner={0.62} width={width} height={220} format={(v) => `${v}%`} />}
    </Chart>
  );
}
