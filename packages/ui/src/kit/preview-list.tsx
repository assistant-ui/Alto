import { useState, type ReactNode } from "react";
import { PreviewCard } from "./preview-card";
import "./preview-list.css";

/** `image`: a picture's address, or what is drawn in its place. */
export type PreviewItem<T extends string> = { value: T; label: string; image: ReactNode; isNew?: boolean };

/** Names that are easier to pick by how they look. Pointing at one, or moving to it with the keyboard, shows its picture beside it, and the pictures roll from one name to the next. A blue dot is on what is new. */
export function PreviewList<T extends string>({ label, value, items, onChange }: { label: string; value?: T; items: PreviewItem<T>[]; onChange: (value: T) => void }) {
  const [at, setAt] = useState<number>();
  return (
    <div className="preview-list" onPointerLeave={() => setAt(undefined)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAt(undefined)}>
      <ul aria-label={label}>
        {items.map((item, i) => (
          <li key={item.value}>
            <button type="button" aria-current={item.value === value || undefined} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onClick={() => onChange(item.value)}>
              <span>{item.label}</span>
              {item.isNew && (
                <i>
                  <span className="sr-only">New</span>
                </i>
              )}
            </button>
          </li>
        ))}
      </ul>
      {at !== undefined && <PreviewCard at={at} to={`${at} * var(--row)`} faces={items.map((item) => ({ key: item.value, face: () => (typeof item.image === "string" ? <img src={item.image} alt="" draggable={false} /> : item.image) }))} />}
    </div>
  );
}
