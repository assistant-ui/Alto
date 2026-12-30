import { useState } from "react";

/** A person's two letters: their first and last names', or the first two of the one they have, as the kit's Avatar has them. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? [...words[0]!][0]! + [...words.at(-1)!][0]! : [...(words[0] ?? "?")].slice(0, 2).join("");
}

/** A person's picture, or their initial (or `text`, such as two initials) when there is none or it fails to load. */
export function Avatar({ label, image, small = false, text }: { label: string; image?: string | null; small?: boolean; text?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = image && failed !== image ? image : null;
  return (
    // The person's picture, or their initial.
    <span className={`avatar [.avatar-stack_.avatar+&]:-ml-2 w-8 h-8 flex-none rounded-[50%] border border-border bg-subtle text-foreground font-book grid place-items-center overflow-hidden [&_img]:w-full [&_img]:h-full [&_img]:object-cover ${small ? " avatar-small [&.avatar-small]:w-6 [&.avatar-small]:h-6 text-[length:11px] [&.avatar-small]:border-2 [&.avatar-small]:border-background" : ""}`} translate="no" aria-hidden>
      {src ? (
        // Google's avatars refuse requests that carry a referrer.
        <img src={src} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      ) : (
        (text ?? [...label.trim()][0] ?? "?").toUpperCase()
      )}
    </span>
  );
}
