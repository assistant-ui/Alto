import { Dialog } from "alto-ui/kit";
import { useState } from "react";

export default function NewTrip() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="solid-btn" onClick={() => setOpen(true)}>New trip</button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="New trip"
        about="You can change this later."
        foot={
          <>
            <button type="button" className="outline-btn" onClick={close}>Cancel</button>
            <button type="submit" form="new-trip" className="solid-btn" disabled={!name.trim()}>Create</button>
          </>
        }
      >
        <form id="new-trip" onSubmit={(e) => (e.preventDefault(), close())}>
          <label className="panel-named">
            <span>Where to</span>
            <span className="field">
              <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
            </span>
          </label>
        </form>
      </Dialog>
    </>
  );
}
