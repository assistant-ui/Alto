import { SmileIcon } from "@hugeicons/core-free-icons";
import { EmojiPicker, Icon, Pop } from "alto-ui/kit";
import { useState } from "react";

export default function PageIcon() {
  const [emoji, setEmoji] = useState("🌍");
  return (
    <Pop
      label="Page icon"
      trigger={
        <button type="button" className="outline-btn" aria-label={emoji ? `Page icon, ${emoji}` : "Add an icon"}>
          {emoji ? <span>{emoji}</span> : <Icon name={SmileIcon} />}
          <span>{emoji ? "Change" : "Add an icon"}</span>
        </button>
      }
    >
      {(close) => <EmojiPicker value={emoji} onPick={(to) => (close(), setEmoji(to))} />}
    </Pop>
  );
}
