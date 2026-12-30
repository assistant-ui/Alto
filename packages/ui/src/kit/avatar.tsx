import { useState } from "react";
import { initials } from "../text/first-letter";
import { Icon, type AnyIcon } from "./icons";

// A module of its own, so a piece the shell loads alone (Sidebar) has it without the rest of the kit.
/** A person's picture, or their initials. */
export function Avatar({ name, image, size = 24, icon }: { name?: string; image?: string; size?: number; icon?: AnyIcon }) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: `calc(${size}px * var(--initials, 0.42))` }} translate="no" aria-hidden>
      {/* Google's pictures refuse a request that carries a referrer. */}
      {icon ? <Icon name={icon} size={Math.round(size * 0.62)} /> : image && failed !== image ? <img src={image} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(image)} /> : initials(name ?? "")}
    </span>
  );
}
