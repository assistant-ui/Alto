import { UsageRing } from "alto-ui/kit";

const manage = (
  <button type="button" className="mi" onClick={() => {}}>
    Manage usage
  </button>
);

export default function Usage() {
  return (
    <div style={{ display: "flex", gap: 12 }}>
      {[0.97, 0.4, 0.06].map((left) => (
        <UsageRing key={left} left={left} about="Your Pro plan" align="center" rows={[{ label: "Weekly limit", left }, { label: "Credits", value: "0 credits" }]}>
          {manage}
        </UsageRing>
      ))}
    </div>
  );
}
