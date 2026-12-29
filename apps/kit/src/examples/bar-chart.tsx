import { Chart } from "alto-ui/kit/chart";
import { Bar } from "diagrammatic";

const PLACES = [
  { label: "Flat", value: 480 },
  { label: "Flights", value: 320 },
  { label: "Food", value: 210 },
  { label: "Trains", value: 64 },
];

export default function Costs() {
  return (
    <Chart tip={(i) => PLACES[i] && `${PLACES[i].label}, €${PLACES[i].value}`}>
      {(width) => <Bar title="What the trip cost" items={PLACES} width={width} height={180} format={(v) => `€${v}`} />}
    </Chart>
  );
}
