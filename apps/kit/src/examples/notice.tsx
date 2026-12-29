import { Notice } from "alto-ui/kit";
import { useState } from "react";

export default function Notices() {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ display: "grid", gap: 8, width: "min(480px, 100%)" }}>
      <Notice title="Only you can see this trip">Share it when the plan is ready.</Notice>
      {open && <Notice tone="info" title="Trips now have a map" onClose={() => setOpen(false)} />}
      <Notice tone="good" title="Everything is booked" />
      <Notice tone="warning" title="Ana's passport runs out in May" action={{ label: "Open", run: () => {} }}>
        Portugal asks for three months after you leave.
      </Notice>
      <Notice tone="problem" title="The flight couldn't be booked" action={{ label: "Try again", run: () => {} }}>
        The airline didn't answer. You haven't been charged.
      </Notice>
    </div>
  );
}
