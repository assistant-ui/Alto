import { Chart } from "alto-ui/kit/chart";
import { Line } from "diagrammatic";

const WEEKS = ["W1", "W2", "W3", "W4", "W5", "W6"];
const SERIES = [
  { name: "This year", data: [12, 18, 17, 26, 31, 38] },
  { name: "Last year", data: [10, 12, 15, 16, 19, 21] },
];

export default function Signups() {
  return (
    <Chart tip={(i, name) => WEEKS[i] && `${name}, ${WEEKS[i]}: ${SERIES.find((s) => s.name === name)?.data[i]}`}>
      {(width) => <Line title="Signups each week" labels={WEEKS} series={SERIES} width={width} height={220} yTicks={4} />}
    </Chart>
  );
}
