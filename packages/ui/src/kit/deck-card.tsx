import "./deck-card.css";

/** Slides, by the first one: its picture, and the few `words` on it. The name is one line, so the cards in a row line up. `about`: how many slides there are. */
export function DeckCard({ title, about, image, words, onClick }: { title: string; about?: string; image: string; words?: string; onClick: () => void }) {
  return (
    <button type="button" className="deck-card" title={title} onClick={onClick}>
      <span className="deck-slide" aria-hidden>
        <img src={image} alt="" draggable={false} />
        {words && <span>{words}</span>}
      </span>
      <span className="deck-words">
        <strong>{title}</strong>
        {about && <span>{about}</span>}
      </span>
    </button>
  );
}
