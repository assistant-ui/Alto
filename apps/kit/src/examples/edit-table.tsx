import { EditTable } from "alto-ui/kit";
import { useState } from "react";

export default function Budget() {
  const [rows, setRows] = useState([
    ["What", "Who", "Cost"],
    ["Flights", "Ana", "€240"],
    ["The flat", "Bo", "€380"],
  ]);
  return (
    <div style={{ width: "min(520px, 100%)" }}>
      <EditTable label="Budget" rows={rows} onChange={setRows} />
    </div>
  );
}
