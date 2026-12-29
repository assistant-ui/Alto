import { Avatar, Skeleton, SkeletonReveal } from "alto-ui/kit";
import { useEffect, useState } from "react";

const row = { display: "flex", alignItems: "center", gap: 10, height: 36 };

export default function Reveal() {
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!loading) return;
    const soon = setTimeout(() => setLoading(false), 1600);
    return () => clearTimeout(soon);
  }, [loading]);
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 16 }}>
      <div style={{ width: 200 }}>
        <SkeletonReveal
          loading={loading}
          skeleton={
            <div style={row}>
              <Skeleton circle width={24} height={24} />
              <Skeleton width={140} />
            </div>
          }
        >
          <div style={row}>
            <Avatar name="Ana Sousa" />
            Check in at the flat
          </div>
        </SkeletonReveal>
      </div>
      <button type="button" className="muted-btn" onClick={() => setLoading(true)}>
        Load again
      </button>
    </div>
  );
}
