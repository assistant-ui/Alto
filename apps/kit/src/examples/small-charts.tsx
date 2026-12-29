import { ProgressRing, Sparkline } from "diagrammatic";

export default function Small() {
  return (
    <div className="card" style={{ display: "flex", alignItems: "center", gap: 16, padding: 16 }}>
      <span>Steps</span>
      <Sparkline title="Steps, going up" data={[6, 8, 7, 11, 9, 13, 15]} width={96} height={28} />
      <span style={{ fontWeight: 500 }}>15.2k</span>
      <ProgressRing title="76% of the day's goal" value={0.76} display="76%" width={120} height={112} />
    </div>
  );
}
