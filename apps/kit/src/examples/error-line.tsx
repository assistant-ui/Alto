import { ErrorLine } from "alto-ui/kit";
import { useState } from "react";

export default function Errors() {
  const [failed, setFailed] = useState(true);
  return (
    <div style={{ display: "grid", gap: 8, justifyItems: "center" }}>
      <button type="button" className="outline-btn" onClick={() => setFailed(!failed)}>Rename</button>
      {failed && <ErrorLine>The trip couldn't be renamed. Try again.</ErrorLine>}
    </div>
  );
}
