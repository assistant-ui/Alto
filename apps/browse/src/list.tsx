import { ScrollFade } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { memo, useRef } from "react";
import { placeName } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark, factsOf, lineFrom, MoreButton } from "./entry-parts";
import { optionOf, useGiven, type Given } from "./use-option";
import { Grouped } from "./grouped";

/** What is in a row: apart from the row, which is drawn again as it is selected, with thousands of others at once. */
const InRow = memo(function InRow({ entry, lead, what, size }: Pick<Given, "entry" | "lead"> & ReturnType<typeof factsOf>) {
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
        <span className="item-line">{(entry.kind === "app" && entry.app.description) || lineFrom({ what, size }, entry)}</span>
      </span>
    </>
  );
});

export const ListItem = memo(function ListItem({ what, size, ...given }: Given & ReturnType<typeof factsOf>) {
  const option = useRef<HTMLDivElement>(null);
  return (
    <div className="item" data-namesake={given.where !== undefined || undefined} ref={option} {...optionOf(given)}>
      <InRow entry={given.entry} lead={given.lead} what={what} size={size} />
      <MoreButton {...given} option={option} />
    </div>
  );
});

/** A list, in two columns where there is room: each thing's picture, its name and a line about it. */
export function List() {
  const b = useBrowse();
  const given = useGiven(b.entries);
  return (
    <ScrollFade className="pane-scroll">
      <div className="list" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
        <Grouped entries={b.entries}>{(entry) => <ListItem key={entry.id} {...given(entry)} {...factsOf(b, entry)} />}</Grouped>
      </div>
    </ScrollFade>
  );
}
