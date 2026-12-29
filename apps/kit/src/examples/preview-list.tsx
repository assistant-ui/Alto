import { BrickWallIcon, Building03Icon, Coffee02Icon, Flower01Icon, Tree02Icon, TulipIcon } from "@hugeicons/core-free-icons";
import { Icon, PreviewList, type AnyIcon } from "alto-ui/kit";
import { useState } from "react";

/** A huge icon in a dark shade of `color`, on a light tint of it. */
const cover = (icon: AnyIcon, color: string) => (
  <div style={{ display: "grid", placeItems: "center", height: "100%", background: `color-mix(in srgb, ${color} 14%, var(--surface))`, color: `color-mix(in oklab, ${color} 62%, var(--ink))` }}>
    <Icon name={icon} size={84} />
  </div>
);

const LOOKS = [
  { value: "blossom", label: "Blossom", image: cover(Flower01Icon, "#ec4899"), isNew: true },
  { value: "blue", label: "Blue wall", image: cover(BrickWallIcon, "#3b82f6") },
  { value: "coffee", label: "Coffee", image: cover(Coffee02Icon, "#d97706"), isNew: true },
  { value: "hydrangea", label: "Hydrangea", image: cover(TulipIcon, "#8b5cf6") },
  { value: "park", label: "Park", image: cover(Tree02Icon, "#22a35a") },
  { value: "rooftops", label: "Rooftops", image: cover(Building03Icon, "#ef4444") },
];

export default function Covers() {
  const [look, setLook] = useState("blossom");
  return (
    <div style={{ width: "min(320px, 100%)" }}>
      <PreviewList label="Covers" value={look} items={LOOKS} onChange={setLook} />
    </div>
  );
}
