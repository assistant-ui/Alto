// For the Community app (apps/community). `channels` are its Channel, with its last message's words, who said it, how many
// are new to this person and who is writing now, and `here` the names of the members its State says are here.
import { useEffect, useState } from "react";
import "./widget.css";
import "./community-widget.css";

export type Busy = { id: string; name: string; by: string; text: string; fresh: number; writing?: string };
const HERE = ["Mei", "Tomás", "Ana", "Ida", "Sam", "Noor", "Ben"];
const SAMPLE: Busy[] = [
  { id: "1", name: "general", by: "Mei", text: "The boat is in the water!", fresh: 3 },
  { id: "2", name: "show", by: "Tomás", text: "It finally floats. Pictures inside", fresh: 0 },
  { id: "3", name: "help", by: "Ida", text: "Solved, thank you both", fresh: 0 },
];
/** What is said next, on the made-up ones. */
const NEXT = [
  { id: "2", by: "Ana", text: "That blue is perfect" },
  { id: "1", by: "Ben", text: "Who's bringing the towels?" },
  { id: "3", by: "Sam", text: "How long does the glue take to dry?" },
  { id: "1", by: "Noor", text: "Me. And the good coffee" },
  { id: "2", by: "Mei", text: "First trip is on Sunday" },
  { id: "3", by: "Ida", text: "A day, or two if it rains" },
  { id: "1", by: "Mei", text: "The boat is in the water!" },
];

export default function CommunityWidget({ name = "Boat builders", here = HERE, channels: given, onOpen }: { name?: string; here?: string[]; channels?: Busy[]; onOpen?: (channel: string) => void }) {
  const [made, setMade] = useState(SAMPLE);
  /** How many of each channel's new ones they have seen here. */
  const [seen, setSeen] = useState<Record<string, number>>({});
  const channels = given ?? made;
  // Read elsewhere: what comes after that is new again.
  const read = channels.find((one) => (seen[one.id] ?? 0) > one.fresh);
  if (read) setSeen({ ...seen, [read.id]: read.fresh });
  useEffect(() => {
    if (given || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let turn = 0;
    const change = (id: string, to: (one: Busy) => Busy) => setMade((was) => was.map((one) => (one.id === id ? to(one) : one)));
    const write = () => {
      const { id, ...said } = NEXT[turn++ % NEXT.length]!;
      change(id, (one) => ({ ...one, writing: said.by }));
      timer = setTimeout(() => {
        change(id, (one) => ({ ...one, ...said, writing: undefined, fresh: one.fresh + 1 }));
        timer = setTimeout(write, 3600);
      }, 1900);
    };
    let timer = setTimeout(write, 1800);
    return () => clearTimeout(timer);
  }, [given]);
  return (
    <div className="widget is-card community-widget">
      <header>
        <strong>{name}</strong>
        <small title={here.join(", ")}>{here.length} here now</small>
      </header>
      {channels.slice(0, 3).map((one) => {
        const fresh = Math.max(0, one.fresh - (seen[one.id] ?? 0));
        return (
          <button key={one.id} type="button" onClick={() => (setSeen({ ...seen, [one.id]: one.fresh }), onOpen?.(one.id))}>
            <span># {one.name}</span>
            {one.writing ? (
              <small key="writing" className="community-widget-writes">
                {one.writing} is writing
                <i />
                <i />
                <i />
              </small>
            ) : (
              <small key={one.text}>
                {one.by}: {one.text}
              </small>
            )}
            {fresh > 0 && (
              <b key={fresh} aria-label={`${fresh} new`}>
                {fresh > 9 ? "9+" : fresh}
              </b>
            )}
          </button>
        );
      })}
    </div>
  );
}
