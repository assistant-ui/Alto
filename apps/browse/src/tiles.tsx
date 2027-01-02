import { ScrollFade } from "alto-ui/kit";
import { daysLeft } from "alto-ui/files";
import { useMinute } from "alto-ui/use-minute";
import { memo } from "react";
import { placeName, type Entry } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark } from "./entry-parts";
import { optionOf, useGiven, type Given } from "./use-option";
import { Grouped } from "./grouped";

export const Tile = memo(function Tile(given: Given) {
  return (
    <div className="tile" {...optionOf(given)}>
      <OnTile entry={given.entry} namesake={given.where} />
    </div>
  );
});

/** What is on a tile: apart from the tile, which is drawn again as it is selected, with thousands of others at once. */
const OnTile = memo(function OnTile({ entry, namesake }: { entry: Entry; namesake?: string }) {
  useMinute();
  const where = entry.kind === "trashed" ? `${daysLeft(entry.file.purgeAt)} left` : namesake;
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
  const given = useGiven(b.entries);
  return (
    <ScrollFade className="pane-scroll">
      <div className="tiles" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <Tile key={entry.id} {...given(entry)} />}</Grouped>
      </div>
    </ScrollFade>
  );
}
