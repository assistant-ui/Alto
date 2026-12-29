import { ProgressRing } from "diagrammatic";
import "./widget.css";
import "./context.css";

const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 }).format(n);

/** `used` and `of`: tokens. */
export default function Context({ title = "Context", used = 124_000, of = 200_000 }: { title?: string; used?: number; of?: number }) {
  const part = Math.min(1, used / of);
  return (
    <div className="widget is-card context">
      <span>{title}</span>
      <ProgressRing title={`${short(used)} of ${short(of)} tokens`} value={part} display={`${Math.round(part * 100)}%`} width={138} height={92} />
      <small>
        {short(used)} of {short(of)}
      </small>
    </div>
  );
}
