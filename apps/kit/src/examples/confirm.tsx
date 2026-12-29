import { Confirm } from "alto-ui/kit";
import { useState } from "react";

export default function ConfirmExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="outline-btn" onClick={() => setOpen(true)}>
        Move to Trash
      </button>
      <Confirm open={open} onOpenChange={setOpen} title="Move Plan to Trash?" action="Move to Trash" onAction={() => {}}>
        It's deleted for good after 30 days.
      </Confirm>
    </>
  );
}
