// A place, with a picture of it, how good it is and whether it is open.
import { Location01Icon, StarIcon } from "@hugeicons/core-free-icons";
import { Icon } from "./icons";
import "./place-card.css";

/** `image`: a photo of the place itself; without one it has a pin. `status`: its hours in words, "Closed" or "Open until 10", and `open` whether that is open now. With `onClick` it is a button. */
export function PlaceCard({ title, image, rating, kind, price, status, open, onClick }: { title: string; image?: string; rating?: number; kind?: string; price?: string; status?: string; open?: boolean; onClick?: () => void }) {
  const inside = (
    <>
      <span className="place-image" aria-hidden>
        {image ? <img src={image} alt="" draggable={false} /> : <Icon name={Location01Icon} size={20} />}
      </span>
      <span className="place-words">
        <strong>{title}</strong>
        <span>
          {rating !== undefined && (
            <span className="place-rating">
              <Icon name={StarIcon} size={12} />
              {rating.toFixed(1)}
              <span className="sr-only"> out of 5</span>
            </span>
          )}
          {kind && <span>{kind}</span>}
        </span>
        <span>
          {price && <span>{price}</span>}
          {status && <span className={open ? undefined : "is-closed"}>{status}</span>}
        </span>
      </span>
    </>
  );
  return onClick ? (
    <button type="button" className="place-card" onClick={onClick}>
      {inside}
    </button>
  ) : (
    <div className="place-card">{inside}</div>
  );
}
