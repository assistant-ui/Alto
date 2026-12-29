import { useState } from "react";
import { Orb } from "alto-ui/kit/orb";
import "./widget.css";
import "./ask.css";

export default function Ask({ label = "Ask anything", onListen }: { label?: string; onListen?: (listening: boolean) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <button type="button" className="widget is-card ask" aria-pressed={listening} aria-label={label} onClick={() => (setListening(!listening), onListen?.(!listening))}>
      <span className="ask-orb">
        <Orb seed="aiellie" size={88} radius={44} speed={listening ? 2.2 : 0.4} />
      </span>
      <span key={String(listening)} className="ask-label">
        {listening ? "Listening" : label}
      </span>
    </button>
  );
}
