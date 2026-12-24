import { useState, type CSSProperties } from "react";
import { Icon } from "./Icon";

const RAYS = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * Pin, with the kit's like button's motion (alto-ui/kit LikeButton, motion.css .like), timings and all: the pin fills
 * with a pop and a burst of rays, and shrinks a little while it is held. Only a press bursts: one that opens pinned
 * just shows.
 */
export function PinButton({ pinned, name, onChange, className = "" }: { pinned: boolean; name: string; onChange: (pinned: boolean) => void; className?: string }) {
  const [pops, setPops] = useState(0);
  const popping = pinned && pops > 0;
  return (
    <button
      type="button"
      className={`pin-button grid place-items-center w-7 h-7 p-0 [border:none] rounded-full bg-background text-muted-foreground cursor-pointer [outline:none] hover:text-foreground focus-visible:[outline:2px_solid_var(--ring)] aria-pressed:text-foreground aria-pressed:[&_path]:fill-current active:[&>span]:scale-[0.86] ${className}`}
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`}
      title={pinned ? "Unpin" : "Pin"}
      onClick={() => {
        if (!pinned) setPops(pops + 1);
        onChange(!pinned);
      }}
    >
      <span key={pops} className={`relative inline-flex [transition:scale_150ms_cubic-bezier(0.4,0,0.2,1)] ${popping ? "[&>svg]:[animation:like-pop_400ms_cubic-bezier(0.34,1.36,0.64,1)_both] motion-reduce:[&>svg]:[animation:none]!" : ""}`}>
        <Icon name="pin" size={16} />
        {popping && (
          <span className="absolute inset-0 pointer-events-none motion-reduce:hidden" aria-hidden>
            {RAYS.map((i) => (
              <i key={i} className="absolute top-1/2 left-1/2 w-[3px] h-[3px] -m-[1.5px] rounded-full bg-current opacity-0 [animation:like-ray_500ms_cubic-bezier(0.4,0,0.2,1)_both]" style={{ "--a": `${i * 45 + 22}deg`, "--d": i % 2 ? "13px" : "10px" } as CSSProperties} />
            ))}
          </span>
        )}
      </span>
    </button>
  );
}
