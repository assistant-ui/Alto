import { Add01Icon, File01Icon } from "@hugeicons/core-free-icons";
import { IconButton, TabStrip } from "alto-ui/kit";
import { useState } from "react";

const DETAILS = { id: "details", label: "Details", fixed: true };

export default function Documents() {
  const [open, setOpen] = useState(["Field notes", "Packing list"]);
  const [value, setValue] = useState("Field notes");
  const close = (name: string) => {
    setOpen(open.filter((other) => other !== name));
    if (value === name) setValue("details");
  };
  const add = () => {
    let n = 1;
    while (open.includes(`Page ${n}`)) n++;
    setOpen([...open, `Page ${n}`]);
    setValue(`Page ${n}`);
  };
  return (
    <div className="card" style={{ width: 420, maxWidth: "100%", padding: "6px 8px" }}>
      <TabStrip label="Open pages" tabs={[DETAILS, ...open.map((name) => ({ id: name, label: name, icon: File01Icon }))]} value={value} onChange={setValue} onClose={close} add={<IconButton icon={Add01Icon} label="New page" onClick={add} />} />
    </div>
  );
}
