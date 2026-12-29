import { useEffect, useState, type CSSProperties } from "react";
import blossom from "../../../kit/src/examples/flowers/blossom.jpg";
import blue from "../../../kit/src/examples/flowers/blue.jpg";
import hydrangea from "../../../kit/src/examples/flowers/hydrangea.jpg";
import coffee from "../../../kit/src/examples/places/coffee.jpg";
import rooftops from "../../../kit/src/examples/places/rooftops.jpg";
import "./widget.css";
import "./memories.css";

export type Memory = { src: string; title: string; about: string };
const SAMPLE: Memory[] = [
  { src: rooftops, title: "Over the rooftops", about: "A year ago today" },
  { src: hydrangea, title: "The garden wall", about: "Two years ago" },
  { src: coffee, title: "That tiny café", about: "Last spring" },
  { src: blossom, title: "First warm day", about: "In March" },
  { src: blue, title: "Ana's table", about: "Three weeks ago" },
];
const EACH = 4200;
const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric" });

/** Without `pictures` it has the kit's, and a button to look at your own instead. They stay on this device. */
export default function Memories({ pictures: given, onOpen }: { pictures?: Memory[]; onOpen?: (picture: Memory) => void }) {
  const [own, setOwn] = useState<Memory[]>();
  const pictures = given ?? own ?? SAMPLE;
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  const many = pictures.length;
  useEffect(() => {
    if (held || many < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setAt((was) => (was + 1) % many), EACH);
    return () => clearInterval(timer);
  }, [held, many]);
  const one = pictures[at];
  if (!one) return null;
  return (
    <div className="widget memories" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <div>
        {pictures.map((picture, i) => {
          // How many places from the middle, round the shorter way.
          const from = ((i - at + many + Math.floor(many / 2)) % many) - Math.floor(many / 2);
          return (
            <button key={i} type="button" aria-label={picture.title} aria-current={!from || undefined} style={{ "--from": from, "--far": Math.abs(from), zIndex: many - Math.abs(from) } as CSSProperties} onClick={() => (from ? setAt(i) : onOpen?.(picture))}>
              <img src={picture.src} alt="" draggable={false} />
            </button>
          );
        })}
      </div>
      <p key={at}>
        <strong>{one.title}</strong>
        <small>{one.about}</small>
      </p>
      {!given && (
        <label>
          Choose your own
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])].slice(0, 7);
              if (!files.length) return;
              own?.forEach((picture) => URL.revokeObjectURL(picture.src));
              setAt(0);
              setOwn(files.map((file) => ({ src: URL.createObjectURL(file), title: file.name.replace(/\.\w+$/, ""), about: day.format(file.lastModified) })));
            }}
          />
        </label>
      )}
    </div>
  );
}
