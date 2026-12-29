// A button that fills with a pop and a burst: a heart, or the shell's pin. On its own so a page that doesn't load the rest
// of the kit draws it too: Alto's shell (workers/dashboard/src/components/pin-button.tsx). Its look is like-button.css, in the
// kit's tokens that the shell has as well (shared.css --kit-*).
import { FavouriteIcon } from "@hugeicons/core-free-icons";
import { useState, type ComponentProps, type CSSProperties } from "react";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import { NumberPop } from "./number-pop";

const RAYS = [0, 1, 2, 3, 4, 5, 6, 7];
/**
 * LikeButton's icon, also for a menu's row that does what one does (the shell's PinItem): filled while `on`. `pops`: how many
 * times a press turned it on here, each with a pop and a burst (it is its `key` too, to start over). One that is on from the start, or that somebody else changed, just shows.
 */
export function LikeIcon({ icon = FavouriteIcon, on, pops, size = 16 }: { icon?: AnyIcon; on: boolean; pops: number; size?: number }) {
  const popping = on && pops > 0;
  return (
    <span className={cx("like-icon", on && "is-on", popping && "is-popping")}>
      <Icon name={icon} size={size} />
      {popping && (
        <span className="like-burst" aria-hidden>
          {RAYS.map((i) => (
            <i key={i} style={{ "--a": `${i * 45 + 22}deg`, "--d": i % 2 ? "13px" : "10px" } as CSSProperties} />
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * A heart, or another `icon`, that fills with a pop and a burst. With a `count`, its digits pop too. `disc`: a round one with a
 * ground of its own, over a picture. The rest of its props are the button's, so a `Tip` can be around it.
 */
export function LikeButton({ liked, count, label = "Like", icon = FavouriteIcon, disc, className, onChange, ...props }: { liked: boolean; count?: number; label?: string; icon?: AnyIcon; disc?: boolean; onChange: (liked: boolean) => void } & Omit<ComponentProps<"button">, "onChange" | "onClick">) {
  const [pops, setPops] = useState(0);
  return (
    <button
      type="button"
      className={cx("like", disc && "is-disc", className)}
      aria-pressed={liked}
      aria-label={count === undefined ? label : `${label}, ${count}`}
      {...props}
      onClick={() => {
        if (!liked) setPops(pops + 1);
        onChange(!liked);
      }}
    >
      <LikeIcon key={pops} icon={icon} on={liked} pops={pops} size={disc ? 16 : 18} />
      {count !== undefined && <NumberPop value={count} />}
    </button>
  );
}
