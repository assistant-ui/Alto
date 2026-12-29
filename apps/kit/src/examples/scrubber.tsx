import { Scrubber, ScrubberStack } from "alto-ui/kit";
import { useState } from "react";

const time = (hour: number) => `${hour}:00`;

export default function Scrubbers() {
  const [heat, setHeat] = useState(0.8);
  const [light, setLight] = useState({ exposure: 62, contrast: 40, warmth: 55 });
  const [days, setDays] = useState(4);
  const [budget, setBudget] = useState(1200);
  const [hours, setHours] = useState<[number, number]>([7, 15]);
  const [volume, setVolume] = useState(45);
  const [bass, setBass] = useState(60);
  const [treble, setTreble] = useState(35);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: "20px 48px", width: "100%" }}>
      <div style={{ display: "grid", gap: 20, width: "min(300px, 100%)" }}>
        <Scrubber label="Temperature" value={heat} max={2} step={0.1} format={(value) => value.toFixed(1)} onChange={setHeat} />
        <Scrubber label="Days" value={days} max={10} ticks onChange={setDays} />
        <Scrubber label="Budget" value={budget} max={3000} step={50} format={(value) => `€${value.toLocaleString("en")}`} onChange={setBudget} />
        <Scrubber label="Open" value={hours} max={24} format={time} onChange={setHours} />
      </div>
      <div style={{ display: "grid", gap: 20, width: "min(300px, 100%)" }}>
        <ScrubberStack label="Light">
          <Scrubber label="Exposure" value={light.exposure} onChange={(exposure) => setLight({ ...light, exposure })} />
          <Scrubber label="Contrast" value={light.contrast} onChange={(contrast) => setLight({ ...light, contrast })} />
          <Scrubber label="Warmth" value={light.warmth} onChange={(warmth) => setLight({ ...light, warmth })} />
        </ScrubberStack>
        <Scrubber bare label="Volume" value={volume} onChange={setVolume} />
        <Scrubber disabled label="Locked" value={30} onChange={() => {}} />
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        <Scrubber vertical label="Bass" value={bass} onChange={setBass} />
        <Scrubber vertical label="Treble" value={treble} onChange={setTreble} />
      </div>
    </div>
  );
}
