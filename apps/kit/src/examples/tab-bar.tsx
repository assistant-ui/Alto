import { DashboardCircleIcon, Home01Icon, PlayIcon, SmileIcon } from "@hugeicons/core-free-icons";
import { IconButton, TabBar } from "alto-ui/kit";
import { useRef, useState } from "react";
import blossom from "./flowers/blossom.jpg";
import blue from "./flowers/blue.jpg";
import hydrangea from "./flowers/hydrangea.jpg";
import coffee from "./places/coffee.jpg";
import park from "./places/park.jpg";
import rooftops from "./places/rooftops.jpg";

export default function Places() {
  const [place, setPlace] = useState<"home" | "you" | "apps">("home");
  const page = useRef<HTMLDivElement>(null);
  return (
    <div style={{ position: "relative", width: "min(360px, 100%)", height: 520, overflow: "hidden", borderRadius: 32, boxShadow: "var(--shadow-card)" }}>
      <div ref={page} tabIndex={0} role="region" aria-label="Pictures" style={{ display: "grid", gap: 6, height: "100%", overflowY: "auto", scrollbarWidth: "none" }}>
        {[rooftops, hydrangea, coffee, blue, park, blossom].map((picture) => (
          <img key={picture} src={picture} alt="" style={{ width: "100%", height: 240, objectFit: "cover" }} />
        ))}
      </div>
      <div style={{ position: "absolute", inset: "auto 14px 14px" }}>
        <TabBar
          label="Places"
          value={place}
          tabs={[
            { value: "home", label: "Home", icon: Home01Icon },
            { value: "you", label: "You", icon: SmileIcon },
            { value: "apps", label: "Apps", icon: DashboardCircleIcon },
          ]}
          onChange={setPlace}
          onSearch={() => {}}
          over={page}
          accessory={
            <div style={{ display: "flex", alignItems: "center", gap: 10, height: 48, padding: "0 10px 0 8px" }}>
              <img src={rooftops} alt="" style={{ width: 32, height: 32, borderRadius: 999, objectFit: "cover" }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Lisbon walk</span>
              <IconButton icon={PlayIcon} label="Play" />
            </div>
          }
        />
      </div>
    </div>
  );
}
