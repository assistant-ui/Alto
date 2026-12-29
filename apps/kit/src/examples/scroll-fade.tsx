import { ScrollFade } from "alto-ui/kit";

const HOURS = Array.from({ length: 14 }, (_, i) => `${i + 8}:00`);

export default function Fade() {
  return (
    <div className="card" style={{ display: "grid", gap: 8, width: 240 }}>
      <ScrollFade style={{ height: 136 }} tabIndex={0} aria-label="Hours">
        {HOURS.map((hour) => (
          <p key={hour} style={{ padding: "6px 10px" }}>{hour}</p>
        ))}
      </ScrollFade>
      <ScrollFade x tabIndex={0} aria-label="Hours, in a row">
        {HOURS.map((hour) => (
          <span key={hour} style={{ padding: "6px 10px" }}>{hour}</span>
        ))}
      </ScrollFade>
    </div>
  );
}
