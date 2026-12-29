import { WayBar } from "alto-ui/kit";
import { useState } from "react";

const OPENED = ["Trip plan", "Onboarding email draft", "Budget"];

export default function Way() {
  const [at, setAt] = useState(1);
  return (
    <div style={{ width: "min(320px, 100%)" }}>
      <WayBar onBack={at > 0 ? () => setAt(at - 1) : undefined} onForward={at < OPENED.length - 1 ? () => setAt(at + 1) : undefined}>
        {OPENED[at]}
      </WayBar>
    </div>
  );
}
