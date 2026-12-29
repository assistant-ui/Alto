import { Navigation03Icon, PlayIcon, Share03Icon } from "@hugeicons/core-free-icons";
import { GlassButton } from "alto-ui/kit";
import rooftops from "./places/rooftops.jpg";

export default function Walk() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignContent: "end", justifyContent: "center", gap: 10, width: "min(560px, 100%)", height: 320, padding: 20, borderRadius: 32, background: `url(${rooftops}) center / cover` }}>
      <GlassButton icon={Navigation03Icon} main onClick={() => {}}>Start the walk</GlassButton>
      <GlassButton icon={PlayIcon} onClick={() => {}}>Preview</GlassButton>
      <GlassButton icon={Share03Icon} label="Share" onClick={() => {}} />
    </div>
  );
}
