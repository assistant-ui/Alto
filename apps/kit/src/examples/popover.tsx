import { Pop } from "alto-ui/kit";

export default function Popover() {
  return (
    <Pop label="About this file" trigger={<button type="button" className="outline-btn">About this file</button>}>
      {(close) => (
        <div style={{ display: "grid", gap: 12, width: 220, padding: 12 }}>
          <p>Ana made it on June 12. Three people can edit.</p>
          <button type="button" className="outline-btn" style={{ justifySelf: "end" }} onClick={close}>
            Done
          </button>
        </div>
      )}
    </Pop>
  );
}
