import { ImageGeneration } from "alto-ui/kit";
import { useEffect, useState } from "react";
import { useSeen } from "../seen";
import park from "./places/park.jpg";
import rooftops from "./places/rooftops.jpg";

export default function Pictures() {
  const [progress, setProgress] = useState(0.2);
  const [node, seen] = useSeen();
  const done = progress >= 1;
  // In an app, how far the picture is.
  useEffect(() => {
    if (done || !seen) return;
    const timer = setInterval(() => setProgress((p) => Math.min(1, p + 0.04)), 400);
    return () => clearInterval(timer);
  }, [done, seen]);
  return (
    <div ref={node} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))", gap: 20, width: "min(520px, 100%)" }}>
      <ImageGeneration prompt="Rooftops on a hill in the evening sun" src={done ? rooftops : undefined} progress={progress} size="1024 × 1024" onAgain={() => setProgress(0)} />
      <ImageGeneration prompt="A long avenue of trees in spring" src={park} size="1024 × 1024" onAgain={() => {}} />
    </div>
  );
}
