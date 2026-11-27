import { useState } from "react";

/** A person's picture, or their initial (or `text`, such as two initials) when there is none or it fails to load. */
export function Avatar({ label, image, small = false, text }: { label: string; image?: string | null; small?: boolean; text?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = image && failed !== image ? image : null;
  return (
    <span className={`avatar${small ? " avatar-small" : ""}`} aria-hidden data-testid="avatar">
      {src ? (
        // Google's avatars refuse requests that carry a referrer.
        <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      ) : (
        (text ?? (label.slice(0, 1) || "?")).toUpperCase()
      )}
    </span>
  );
}
