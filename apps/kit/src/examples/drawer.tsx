import { Clock01Icon } from "@hugeicons/core-free-icons";
import { Drawer, Icon } from "alto-ui/kit";
import { useState } from "react";

const CHATS = ["Plan the launch week", "Summarize the board notes", "Draft a reply to Ada", "Compare the two vendors"];

export default function History() {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<"right" | "bottom">("right");
  const show = (side: "right" | "bottom") => (setFrom(side), setOpen(true));
  const close = () => setOpen(false);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
      <button type="button" className="outline-btn" onClick={() => show("right")}>Open history</button>
      <button type="button" className="outline-btn" onClick={() => show("bottom")}>From the bottom</button>
      <Drawer open={open} onOpenChange={setOpen} from={from} title="History" about="Chats from the last seven days." foot={<button type="button" className="solid-btn" onClick={close}>Start a new chat</button>}>
        <div style={{ display: "grid", gap: 2, margin: "0 -8px" }}>
          {CHATS.map((chat) => (
            <button key={chat} type="button" className="mi" onClick={close}>
              <Icon name={Clock01Icon} size={16} />
              <span className="mi-text">{chat}</span>
            </button>
          ))}
        </div>
      </Drawer>
    </div>
  );
}
