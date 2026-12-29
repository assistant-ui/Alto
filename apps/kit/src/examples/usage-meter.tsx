import { UsageMeter } from "alto-ui/kit";

export default function Usage() {
  return (
    <div style={{ display: "grid", gap: 20, width: "min(320px, 100%)" }}>
      <UsageMeter label="Weekly limit" value={62} note="starts over Monday" />
      <UsageMeter label="Messages today" value={12} max={40} text="12 of 40" />
      <UsageMeter label="Voice calls" value={5} max={5} text="5 of 5" note="starts over in 3 hours" />
      <div style={{ width: 160 }}>
        <UsageMeter compact label="Weekly limit" value={38} reading="left" />
      </div>
    </div>
  );
}
