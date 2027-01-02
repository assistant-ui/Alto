import { Switch } from "alto-ui/kit";
import { BACKGROUNDS, Bg } from "alto-ui/kit/bg";
import { useDark } from "alto-ui/kit/theme";
import { useState } from "react";

const glass = { background: "color-mix(in srgb, var(--surface) 45%, transparent)", backdropFilter: "blur(24px) saturate(1.8)" };

export default function Backgrounds() {
  const [name, setName] = useState("dawn");
  const [motion, setMotion] = useState(true);
  const dark = useDark();
  return (
    <div style={{ position: "relative", alignSelf: "stretch", flex: 1, overflow: "hidden" }}>
      <Bg name={name} dark={dark} motion={motion} style={{ position: "absolute", inset: 0 }} />
      {/* Home over it: a few apps from the top right, and the dock. */}
      <div style={{ position: "absolute", top: 16, right: 16, display: "grid", gap: 16 }}>
        {[0, 1, 2].map((i) => (
          <span key={i} style={{ width: 44, height: 44, borderRadius: 10, ...glass }} />
        ))}
      </div>
      <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, display: "grid", justifyItems: "center", gap: 10 }}>
        <div style={{ display: "flex", gap: 6, padding: 8, borderRadius: 18, ...glass }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} style={{ width: 36, height: 36, borderRadius: 8, background: "color-mix(in srgb, var(--surface) 70%, transparent)" }} />
          ))}
        </div>
        {/* The wallpapers to try, each a small picture of itself, in a row that scrolls. */}
        <div style={{ display: "flex", gap: 4, maxWidth: "100%", padding: 2, overflowX: "auto", scrollbarWidth: "none" }}>
          {Object.keys(BACKGROUNDS).map((key) => (
            <button key={key} type="button" className="bg-try" aria-label={key} title={key} aria-pressed={key === name} onClick={() => setName(key)} style={{ flex: "none", padding: 2, border: 0, borderRadius: 10, background: key === name ? "var(--ink)" : "transparent" }}>
              <Bg name={key} dark={dark} swatch style={{ width: 40, height: 26, borderRadius: 8 }} />
            </button>
          ))}
        </div>
        {/* A name of your own, and whether it moves. */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label className="field" style={{ width: 140 }}>
            <input aria-label="Name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, height: 32, padding: "0 8px 0 12px", borderRadius: 16, fontSize: 13, ...glass }}>
            Motion
            <Switch label="Motion" on={motion} onChange={setMotion} />
          </label>
        </div>
      </div>
    </div>
  );
}
