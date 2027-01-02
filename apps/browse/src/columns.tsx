import { Icon, ScrollFade } from "alto-ui/kit";
import { memo, useEffect, useRef } from "react";
import { pathTo } from "alto-ui/files";
import { folderInOrder } from "./facets";
import { hostLabel, placeName } from "./files";
import { useBrowse } from "./browse-context";
import { Glyph, Name, SharedMark } from "./entry-parts";
import { optionOf, useGiven, type Given } from "./use-option";
import { Grouped } from "./grouped";

const ColumnRow = memo(function ColumnRow({ column, open, ...given }: Given & { column?: string; open?: boolean }) {
  const { entry, where } = given;
  return (
    <div className="column-row" data-open={open || undefined} aria-current={open || undefined} {...optionOf(given, { column })}>
      <Glyph entry={entry} size={20} />
      <span>
        <Name entry={entry} />
        {where && <small>{where}</small>}
      </span>
      <SharedMark entry={entry} brief />
      {"folder" in entry && <Icon name="chevron-right" size={14} />}
    </div>
  );
});

/**
 * Columns: the host's top, then each folder on the way down to this one, then what the selected thing holds: a folder's
 * things. A list of its own (Library, what Search found) is one column, and a folder selected in it the next.
 */
export function Columns() {
  const b = useBrowse();
  const index = b.index!;
  const place = b.place.at === "folder" && !b.query ? b.place : undefined;
  const levels = place ? ["", ...pathTo(index, place.host, place.folder).map((d) => d.id)] : [];
  const picked = b.picked;
  const next = picked && "folder" in picked ? picked.folder : undefined;
  const all = next ? [...levels, next.id] : levels;
  const host = place?.host ?? next?.host ?? "";
  const given = useGiven(b.entries);
  // Its right end is where the person is: it comes into view as they go deeper.
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = node.current?.firstElementChild;
    scroller?.scrollTo({ left: scroller.scrollWidth, behavior: "smooth" });
  }, [all.length, picked?.id]);
  // And stays there as the Info panel takes its room.
  useEffect(() => {
    const scroller = node.current?.firstElementChild;
    if (!scroller) return;
    const sizes = new ResizeObserver(() => scroller.scrollTo({ left: scroller.scrollWidth }));
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, []);
  return (
    <div className="columns" ref={node}>
      <ScrollFade x>
        {!place && (
          <div className="column" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(index, b.place)}>
            <Grouped entries={b.entries}>{(entry) => <ColumnRow key={entry.id} {...given(entry)} open={entry.id === picked?.id && !!next} />}</Grouped>
          </div>
        )}
        {all.map((folder, i) => {
          const list = folder === place?.folder ? b.entries : folderInOrder(index, host, folder, b.order);
          const id = `column:${folder}`;
          return (
            <div key={i} className="column" data-folder={folder} role="listbox" aria-multiselectable aria-label={folder ? (index.folders.find((d) => d.host === host && d.id === folder)?.name ?? "") : hostLabel(index, host)} data-over={b.over === id || undefined} {...b.dropOn(id, host, folder)}>
              <Grouped entries={list}>{(entry) => <ColumnRow key={entry.id} {...given(entry)} column={folder} open={entry.kind === "folder" && entry.folder.id === all[i + 1]} />}</Grouped>
              {!list.length && <p className="column-none">Empty</p>}
            </div>
          );
        })}
      </ScrollFade>
    </div>
  );
}
