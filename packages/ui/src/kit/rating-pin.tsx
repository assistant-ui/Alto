// A place on a map, by how good people say it is.
import { StarIcon } from "@hugeicons/core-free-icons";
import { Icon } from "./icons";
import "./rating-pin.css";

/** `name`: the place, said to who can't see the map. With `onClick` it is a button, and `on` is the one that is open. */
export function RatingPin({ name, value, on, onClick }: { name: string; value: number; on?: boolean; onClick?: () => void }) {
  const inside = (
    <>
      <Icon name={StarIcon} size={12} />
      <span aria-hidden>{value.toFixed(1)}</span>
      <span className="sr-only">{`${name}, ${value.toFixed(1)} out of 5`}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="rating-pin" aria-pressed={!!on} onClick={onClick}>
      {inside}
    </button>
  ) : (
    <span className="rating-pin">{inside}</span>
  );
}
