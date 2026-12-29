import { Meter, MeterIndicator, MeterLabel, MeterTrack, MeterValue } from "@ui-sdk/react/meter";
import type { ReactNode } from "react";
import { cx } from "./cx";
import "./usage-meter.css";

/** How much of an allowance is used, as a bar that is red for its last tenth. `reading="left"`: it says what is left and empties, as a `UsageRing` does. `text`: words for the reading, "12 of 40", where a percentage says less. `note`: after it, when it starts over. `compact`: the bar over one quiet line, for the foot of a sidebar. */
export function UsageMeter({ label, value, max = 100, reading = "used", text, note, compact }: { label: string; value: number; max?: number; reading?: "used" | "left"; text?: string; note?: ReactNode; compact?: boolean }) {
  const used = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  const share = reading === "left" ? 1 - used : used;
  const said = text ?? `${Math.round(share * 100)}% ${reading}`;
  const line = (
    <span className="usage-reading">
      <MeterValue>{said}</MeterValue>
      {note && <span> · {note}</span>}
    </span>
  );
  const track = (
    <MeterTrack className="usage-track">
      <MeterIndicator />
    </MeterTrack>
  );
  return (
    <Meter className={cx("usage-meter", compact && "is-compact", used >= 0.9 && "is-low")} value={share} max={1} format={() => said} aria-label={compact ? label : undefined}>
      {compact ? (
        <>
          {track}
          {line}
        </>
      ) : (
        <>
          <div>
            <MeterLabel>{label}</MeterLabel>
            {line}
          </div>
          {track}
        </>
      )}
    </Meter>
  );
}
