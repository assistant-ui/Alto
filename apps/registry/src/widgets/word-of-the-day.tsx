import { useEffect, useState } from "react";
import { Orb } from "alto-ui/kit/orb";
import { WORDS, type Word } from "./words";
import "./widget.css";
import "./word-of-the-day.css";

/** Today's of `words`, a new one each midnight where the person is. */
export default function WordOfTheDay({ words = WORDS, label = "AI word of the day" }: { words?: Word[]; label?: string }) {
  // A server doesn't know what day it is for them.
  const [day, setDay] = useState<number>();
  const [used, setUsed] = useState(false);
  useEffect(() => {
    const now = new Date();
    setDay(Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000));
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const timer = setTimeout(() => setDay((was) => was! + 1), midnight - now.getTime());
    return () => clearTimeout(timer);
  }, [day]);
  const today = day === undefined ? undefined : words[day % words.length];
  return (
    <button type="button" className="widget is-card wotd" data-used={used || undefined} aria-label={today && `${today.word}. ${used ? today.used : today.means}`} onClick={() => setUsed(!used)}>
      <span className="wotd-orb">{today && <Orb seed="aiellie" size={168} radius={84} speed={0.35} />}</span>
      <span className="wotd-label">{label}</span>
      {today && (
        <>
          <strong>{today.word}</strong>
          <span className="wotd-said">{today.said}</span>
          <span key={String(used)} className="wotd-text">
            {used ? `“${today.used}”` : today.means}
          </span>
        </>
      )}
    </button>
  );
}
