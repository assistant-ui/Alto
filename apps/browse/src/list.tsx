import { ScrollFade } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { memo, useRef } from "react";
import { placeName, type Entry } from "./files";
import { useBrowse, type Browse } from "./browse-context";
import { Glyph, Name, SharedMark, lineOf, MoreButton } from "./entry-parts";
import { useOption, leadOf } from "./use-option";
import { Grouped } from "./grouped";

/** What is in a row: apart from the row, which each selection draws again, with thousands of others. */
const InRow = memo(function InRow({ entry, lead, index, gathered }: { entry: Entry; lead: boolean } & Pick<Browse, "index" | "gathered">) {
  useMinute();
  return (
    <>
      <Glyph entry={entry} size={36} />
      <span className="row-words">
        <span className="row-title">
          <span>
            <Name entry={entry} />
          </span>
          <SharedMark entry={entry} lead={lead} />
        </span>
        <span className="item-line">{(entry.kind === "app" && entry.app.description) || lineOf({ index, gathered }, entry)}</span>
      </span>
    </>
  );
});

export function ListItem({ entry, lead }: { entry: Entry; lead: boolean }) {
  const b = useBrowse();
  const option = useRef<HTMLDivElement>(null);
  return (
    <div className="item" data-namesake={b.namesakes?.has(entry.id) || undefined} ref={option} {...useOption(entry, lead)}>
      <InRow entry={entry} lead={lead} index={b.index} gathered={b.gathered} />
      <MoreButton entry={entry} lead={lead} option={option} />
    </div>
  );
}

/** A list, in two columns where there is room: each thing's picture, its name and a line about it. */
export function List() {
  const b = useBrowse();
  const lead = leadOf(b.entries, b.selected);
  return (
    <ScrollFade className="pane-scroll">
      <div className="list" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <ListItem key={entry.id} entry={entry} lead={entry.id === lead} />}</Grouped>
      </div>
    </ScrollFade>
  );
}
