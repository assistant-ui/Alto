import { ScrollFade } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { backTo, placeName } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark, lineOf, MainButton } from "./entry-parts";
import { optionOf, leadOf, useGiven, type Given } from "./use-option";

const Thumb = memo(function Thumb(given: Given) {
  const { entry, lead } = given;
  return (
    <div className="thumb" data-open={lead || undefined} {...optionOf(given, { tapPicks: true })}>
      <Glyph entry={entry} size={40} />
      <span>
        <Name entry={entry} />
      </span>
    </div>
  );
});

/** Scrolls a gallery's strip to what is shown. */
const center = (strip: HTMLElement, behavior: ScrollBehavior) => strip.querySelector("[data-open]")!.scrollIntoView({ inline: "center", block: "nearest", behavior });

/** A gallery: the selected thing large, the first one until there is one, over a strip of everything here. */
export function Gallery() {
  useMinute();
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  const at = b.entries.findIndex((e) => e.id === lead);
  const shown = b.entries[at]!;
  const given = useGiven(b.entries);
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
              <Thumb key={entry.id} {...given(entry)} />
            ))}
          </div>
        </ScrollFade>
      </div>
    </div>
  );
}
