import { ScrollFade } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useLayoutEffect, useRef } from "react";
import { backTo, placeName, type Entry } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark, lineOf, MainButton } from "./entry-parts";
import { useOption, leadOf } from "./use-option";

function Thumb({ entry, lead, shown }: { entry: Entry; lead: boolean; shown: boolean }) {
  return (
    <div className="thumb" data-open={shown || undefined} {...useOption(entry, lead, { tapPicks: true })}>
      <Glyph entry={entry} size={40} />
      <span>
        <Name entry={entry} />
      </span>
    </div>
  );
}

/** Scrolls a gallery's strip to what is shown. */
const center = (strip: HTMLElement, behavior: ScrollBehavior) => strip.querySelector("[data-open]")!.scrollIntoView({ inline: "center", block: "nearest", behavior });

/** A gallery: the selected thing large, the first one until there is one, over a strip of everything here. */
export function Gallery() {
  useMinute();
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  const at = b.entries.findIndex((e) => e.id === lead);
  const shown = b.entries[at]!;
  // The strip keeps what is shown in its middle: it glides there from thing to thing and as the order changes, and starts there in another place.
  const strip = useRef<HTMLDivElement>(null);
  const where = b.query ? `?${b.query}` : JSON.stringify(b.place);
  const was = useRef("");
  useLayoutEffect(() => {
    center(strip.current!, was.current === where ? "smooth" : "instant");
    was.current = where;
  }, [lead, at, where]);
  // And as the Info panel takes its room.
  useEffect(() => {
    const sizes = new ResizeObserver(() => center(strip.current!, "smooth"));
    sizes.observe(strip.current!);
    return () => sizes.disconnect();
  }, []);
  return (
    <div className="gallery">
      <div className="gallery-stage" data-id={shown.id}>
        <Glyph entry={shown} size={144} />
        <h3>
          <Name entry={shown} />
        </h3>
        <p>{lineOf(b, shown)}</p>
        <span className="gallery-shared">
          <SharedMark entry={shown} lead />
        </span>
        {backTo([shown]) && <p>{backTo([shown])}</p>}
        <MainButton entry={shown} className="outline-btn" />
      </div>
      <div className="gallery-strip" ref={strip}>
        <ScrollFade x>
          <div className="thumbs" role="listbox" aria-orientation="horizontal" aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
            {b.entries.map((entry) => (
              <Thumb key={entry.id} entry={entry} lead={entry.id === lead} shown={entry.id === lead} />
            ))}
          </div>
        </ScrollFade>
      </div>
    </div>
  );
}
