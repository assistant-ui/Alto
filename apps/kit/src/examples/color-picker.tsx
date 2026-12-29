import { ColorPicker } from "alto-ui/kit";
import { useState } from "react";

const PRESETS = ["#171717", "#737373", "#d64f4f", "#e5752f", "#f5c65b", "#52a36e", "#006aff", "#8552c0"];

export default function Colors() {
  const [accent, setAccent] = useState("#006aff");
  const [overlay, setOverlay] = useState("#17171780");
  return (
    <div style={{ display: "grid", gridTemplateColumns: "116px 116px", gap: 12 }}>
      <ColorPicker label="Accent" value={accent} presets={PRESETS} onChange={setAccent} />
      <ColorPicker label="Overlay" alpha value={overlay} presets={PRESETS} onChange={setOverlay} />
      <ColorPicker label="Text" readOnly value="#171717" presets={PRESETS} onChange={() => {}} />
      <ColorPicker label="Border" disabled value="#e6e6e6" onChange={() => {}} />
    </div>
  );
}
