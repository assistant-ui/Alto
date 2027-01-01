import { ScrollFade } from "alto-ui/kit";
import { daysLeft } from "alto-ui/files";
import { memo } from "react";
import { placeName, type Entry } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark } from "./entry-parts";
import { useOption, leadOf } from "./use-option";
import { Grouped } from "./grouped";

export function Tile({ entry, lead }: { entry: Entry; lead: boolean }) {
  const namesake = useBrowse().namesakes?.get(entry.id);
  const where = entry.kind === "trashed" ? `${daysLeft(entry.file.purgeAt)} left` : namesake;
  return (
    <div className="tile" {...useOption(entry, lead)}>
      <OnTile entry={entry} where={where} />
    </div>
  );
}

/** What is on a tile: apart from the tile, which each selection draws again, with thousands of others. */
const OnTile = memo(function OnTile({ entry, where }: { entry: Entry; where?: string }) {
  return (
    <>
      <Glyph entry={entry} size={48} />
      <span className="tile-name">
        <Name entry={entry} />
      </span>
      {where && <span className="tile-where">{where}</span>}
      <SharedMark entry={entry} brief />
    </>
  );
});

export function Tiles() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <Tile key={entry.id} entry={entry} lead={entry.id === lead} />}</Grouped>
      </div>
    </ScrollFade>
  );
}
