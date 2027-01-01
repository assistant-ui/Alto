// One thin line to write in, on Alto's glass. It floats over what is behind it.
import { ArrowUp02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { escapes } from "alto-ui/keys";
import { Glass } from "alto-ui/kit";
import "./field.css";

/** `color`: its Send, there once there are words. `start`: what goes before them. `busy`: nothing can be sent now. */
export function Field({ label, action = "Send", color = "#2f73e0", start, busy, focused, onSend, onWrite, onClose }: { label: string; action?: string; color?: string; start?: ReactNode; busy?: boolean; focused?: boolean; onSend: (text: string) => void; onWrite?: (text: string) => void; onClose?: () => void }) {
  const [text, setText] = useState("");
  const write = (to: string) => (setText(to), onWrite?.(to));
  return (
    <Glass live className="write-line" style={{ "--color": color } as CSSProperties}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || busy) return;
          onSend(text.trim());
          write("");
        }}
      >
        {start}
        <input autoFocus={focused} value={text} placeholder={label} aria-label={label} onChange={(e) => write(e.target.value)} onKeyDown={(e) => escapes(e) && onClose?.()} />
        <button type="submit" aria-label={action} data-there={!!text.trim() || undefined} disabled={!text.trim() || busy}>
          <HugeiconsIcon icon={ArrowUp02Icon} size={16} />
        </button>
      </form>
    </Glass>
  );
}
