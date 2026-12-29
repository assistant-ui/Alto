import { Camera01Icon, Mic01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { GlassActions } from "alto-ui/kit";
import park from "./places/park.jpg";

export default function Add() {
  return (
    <div style={{ display: "flex", alignItems: "end", justifyContent: "end", width: "min(420px, 100%)", height: 280, padding: 20, borderRadius: 32, background: `url(${park}) center / cover` }}>
      <GlassActions
        label="Add to the day"
        actions={[
          { icon: Camera01Icon, label: "Take a picture", onClick: () => {} },
          { icon: Mic01Icon, label: "Record a note", onClick: () => {} },
          { icon: PencilEdit02Icon, label: "Write", onClick: () => {} },
        ]}
      />
    </div>
  );
}
