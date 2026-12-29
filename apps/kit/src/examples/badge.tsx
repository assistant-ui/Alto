import { Alert02Icon } from "@hugeicons/core-free-icons";
import { Badge } from "alto-ui/kit";

export default function Badges() {
  return (
    <div style={{ display: "grid", gap: 20, justifyItems: "center" }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
        <Badge>Draft</Badge>
        <Badge tone="accent">Beta</Badge>
        <Badge tone="danger" icon={Alert02Icon}>Failed</Badge>
        <Badge tone="solid">12</Badge>
        <Badge tone="outline">Read only</Badge>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        Voice chat <Badge tone="accent">New</Badge>
      </div>
    </div>
  );
}
