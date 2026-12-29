import { StreamingText } from "alto-ui/kit";
import { useEffect, useState } from "react";

const ANSWER = "Start in Alfama, while it's cool.\nThe tram is slow but pretty, and the castle opens at nine.".split(" ");

export default function Streaming() {
  // In an app, the words are the assistant's as they arrive.
  const [count, setCount] = useState(1);
  const streaming = count < ANSWER.length;
  useEffect(() => {
    if (!streaming) return;
    const next = setTimeout(() => setCount(count + 1), 120);
    return () => clearTimeout(next);
  }, [count, streaming]);
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 16 }}>
      <div style={{ width: 260, minHeight: 64 }}>
        <StreamingText streaming={streaming}>{ANSWER.slice(0, count).join(" ")}</StreamingText>
      </div>
      <button type="button" className="muted-btn" onClick={() => setCount(1)}>
        Play again
      </button>
    </div>
  );
}
