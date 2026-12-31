import { ProgressRing } from "diagrammatic";
import "./widget.css";
import "./context.css";

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 0 }).format;

/** `used` and `of`: tokens. */
export default function Context({ title = "Context", used = 124_000, of = 200_000 }: { title?: string; used?: number; of?: number }) {
  const part = Math.min(1, used / of);
  const amounts = `${short(used)} of ${short(of)}`;
  return (
    <div className="widget is-card context">
      <span>{title}</span>
      <ProgressRing title={`${amounts} tokens`} value={part} display={`${Math.round(part * 100)}%`} width={138} height={92} />
      <small>
        {amounts}
      </small>
    </div>
  );
}
