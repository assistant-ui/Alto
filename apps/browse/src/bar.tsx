import { Add01Icon, FilterIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { cx, Icon, IconButton, Menu, Skeleton } from "alto-ui/kit";
import { startTransition, useOptimistic, type RefObject } from "react";
import { flushSync } from "react-dom";
import { TRASH_ABOUT } from "alto-ui/files";
import { filters } from "./facets";
import { folderId, placeName, type Place } from "./files";
import { useBrowse } from "./browse-context";
import { KindTabs } from "./cards";
import { filterOn, NewItems, ShowItems } from "./view-menus";

// --- The bar, in the main panel's header, the same on every page. Left: the page's name, as Explore has its own, over a
// line about it. Right: Search, what is shown and how (the views, the order and the filter, in one menu), then New.

/** The field, always open: `/` goes to it (App). */
function Search({ box }: { box: RefObject<HTMLInputElement | null> }) {
  const { typed: query, find, focusSoon } = useBrowse();
  // The letters show at once, though of many files what they find takes a while to draw.
  const [typed, show] = useOptimistic(query);
  const type = (text: string) => startTransition(() => (show(text), find(text)));
  /** Draws what is found now, for a key that goes to it. */
  const settle = () => void (typed !== query && flushSync(() => find(typed)));
  return (
    <div className="pill search">
      <Icon name={Search01Icon} />
      <input
        ref={box}
        role="searchbox"
        aria-label="Search files, folders and apps by name"
        placeholder="Search"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={typed}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          // While an input method is choosing a word, its keys are its own.
          if (composing(e)) return;
          if (escapes(e)) {
            e.preventDefault();
            if (typed) type("");
            else e.currentTarget.blur();
          } else if (e.key === "ArrowDown" || e.key === "Enter") {
            // Down to what it found.
            if (commitFirst(e)) return;
            e.preventDefault();
            settle();
            focusSoon();
          } else if (e.key === "Tab") settle();
        }}
      />
      {typed && <IconButton icon="close" label="Clear search" size={14} onClick={() => (type(""), box.current?.focus())} />}
    </div>
  );
}

/** The line under the page's name: what Library or its Trash is, or for a folder what it is in, which it leads to. */
function About() {
  const { index, place, query, go } = useBrowse();
  if (place.at === "trash") return <p>{TRASH_ABOUT}</p>;
  if (place.at === "library" || query) return <p>Your files, folders and apps, all in one place.</p>;
  if (!index)
    return (
      <p>
        <Skeleton width={96} />
      </p>
    );
  const parent: Place = place.folder ? { ...place, folder: index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "" } : { at: "library" };
  return (
    <p>
      In{" "}
      <button type="button" onClick={() => go(parent, place.folder && folderId(place.host, place.folder))}>
        {parent.at === "library" ? "Library" : placeName(index, parent)}
      </button>
    </p>
  );
}

export function Bar({ box }: { box: RefObject<HTMLInputElement | null> }) {
  const b = useBrowse();
  const filtered = filters(filterOn(b));
  // With the Info panel open the bar may be short of room on a wide page too, so where its tools go is by its own width.
  return (
    <div className="page-head">
      <h1>{b.place.at !== "folder" || b.query ? "Library" : b.index ? placeName(b.index, b.place) : <Skeleton width={120} />}</h1>
      <About />
      <div className="page-tools">
        <Search box={box} />
        <div className="pill">
          <Menu label="Filter" align="end" width={200} trigger={<IconButton icon={FilterIcon} label={filtered ? "Filter, on" : "Filter"} className={cx(filtered && "is-on")} />}>
            <ShowItems />
          </Menu>
        </div>
        {b.place.at === "trash" ? (
          <button type="button" className="outline-btn" disabled={!b.trash.length} onClick={b.emptyTrash}>
            Empty Trash
          </button>
        ) : (
          <Menu
            label="New"
            align="end"
            width={160}
            trigger={
              <button type="button" className="solid-btn">
                <Icon name={Add01Icon} />
                <span>New</span>
              </button>
            }
          >
            <NewItems />
          </Menu>
        )}
      </div>
      <KindTabs />
    </div>
  );
}
