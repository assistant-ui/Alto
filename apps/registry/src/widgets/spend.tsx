import { Sparkline } from "diagrammatic";
import { Stat } from "alto-ui/kit";
import "./widget.css";
import "./spend.css";

/** `days`: what each day cost, oldest first. */
export default function Spend({ label = "Spent this month", value = "€42.10", change = "12%", up = false, days = [2.4, 3.1, 2.2, 3.8, 3, 2.6, 2.9, 1.8, 2.1, 1.6, 1.9, 1.4] }: { label?: string; value?: string; change?: string; up?: boolean; days?: number[] }) {
  return (
    <div className="widget is-card spend">
      <Stat label={label} value={value} change={change} up={up} good={!up} />
      <Sparkline title={`${label}: ${value}, ${up ? "up" : "down"} ${change}`} data={days} width={138} height={64} />
    </div>
  );
}
