import {
  ArrowDown02Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  ArrowUp02Icon,
  Cancel01Icon,
  PinIcon,
  FilterIcon,
  LayoutTable01Icon,
  MoreHorizontalIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons";
import { Words } from "alto-ui/app-info";
import { Checkbox, cx, Icon, IconButton, Item, Line, ScrollFade, Menu, SkeletonReveal, Sub, Tip } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { useLayoutEffect, useRef, useState } from "react";
import { backTo, items, placeName, unlisted, type Entry } from "./files";
import { PAGE_SIZES, useBrowse, type ColumnId } from "./browse-context";
import { Glyph, Name, SharedMark, lineOf, APART, MoreButton } from "./entry-parts";
import { type Column, orderOf, useColumns } from "./table-columns";
import { offers, ChoiceItems } from "./view-menus";
import { useDoings, MenuItems } from "./entry-menu";
import { useOption, leadOf } from "./use-option";
import { Grouped } from "./grouped";

/** A checkbox leaves the focus where it is, but not on a row: a menu that closes gives it back there, which would select that row alone. */
const letGo = () => void (document.activeElement?.matches(".row") && (document.activeElement as HTMLElement).blur());

function Row({ entry, lead, columns, line }: { entry: Entry; lead: boolean; columns: Column[]; line?: boolean }) {
  useMinute();
  const b = useBrowse();
  const option = useRef<HTMLDivElement>(null);
  const on = b.markedIds.has(entry.id);
  return (
    <div className="row" data-namesake={b.namesakes?.has(entry.id) || undefined} ref={option} {...useOption(entry, lead)}>
      <span className="row-start">
        <span {...APART}>
        {/* The row says itself whether it is selected, and is the tab stop. */}
        <Checkbox label={`Select ${entry.name}`} checked={on} tabIndex={-1} onChange={() => (letGo(), b.mark(on ? b.marked.filter((id) => id !== entry.id) : [...b.marked, entry.id]))} />
      </span>
      <span className="row-name">
        <Glyph entry={entry} size={20} />
        <span className="row-words">
          <span className="row-title">
            <span>
              <Name entry={entry} />
            </span>
            {/* These have columns of their own, where there is room for any. */}
            {line && <SharedMark entry={entry} lead={lead} />}
          </span>
          <span className="row-meta">{lineOf(b, entry)}</span>
        </span>
      </span>
      </span>
      {columns.map((column) => (
        <span key={column.id} className="row-cell" data-column={column.id}>
          {column.cell(entry, lead)}
        </span>
      ))}
      <span className="row-end">
        <MoreButton entry={entry} lead={lead} option={option} />
      </span>
    </div>
  );
}

/** What is over a column: a press opens what can be done with it. `beside`: the columns shown on each side of it, which the name has none of. */
function Head({ column, beside, onHide }: { column: Column; beside?: [Column | undefined, Column | undefined]; onHide?: () => void }) {
  const b = useBrowse();
  const { id, label, sort } = column;
  const button = useRef<HTMLButtonElement>(null);
  const { by, back } = b.order;
  // What Search found is best match first.
  const sorted = !b.query && sort?.value === by;
  /** Whether a way runs up: A to Z does, and the oldest or the smallest first. */
  const up = (back: boolean) => (sort!.value === "size" || sort!.value === "date") === back;
  const filter = column.filter?.map((by) => b.choices.find((c) => c.by === by)).find((c) => c && offers(b, c));
  const move = (to: Column | undefined, after: number) => {
    const order = orderOf(b).filter((one) => one !== id);
    order.splice(order.indexOf(to!.id as ColumnId) + after, 0, id as ColumnId);
    b.setColumns({ ...b.columns, order });
  };
  return (
    <Menu
      label={label}
      width={200}
      // Not back to a row, which that would select.
      refocus={() => button.current}
      trigger={
        <button ref={button} type="button" className="head-btn" aria-label={sorted ? `${label}, ${sort!.ways[back ? 1 : 0]}` : label}>
          <span>{label}</span>
          {sorted && <Icon name={up(back) ? ArrowUp02Icon : ArrowDown02Icon} size={14} />}
        </button>
      }
    >
      {sort?.ways.map((way, i) => (
        <Item key={way} icon={up(i === 1) ? ArrowUp02Icon : ArrowDown02Icon} checked={sorted && back === (i === 1)} disabled={!!b.query} onSelect={() => b.setOrder({ by: sort.value, back: i === 1 })}>
          {way}
        </Item>
      ))}
      {filter && (
        <>
          {sort && <Line />}
          <Sub icon={FilterIcon} label={(b.filter[filter.by] ?? []).length ? "Filter, on" : "Filter"}>
            <ChoiceItems of={filter} />
          </Sub>
        </>
      )}
      {beside && (
        <>
          {(sort || filter) && <Line />}
          <Item icon={ArrowLeft02Icon} disabled={!beside[0]} onSelect={() => move(beside[0], 0)}>Move left</Item>
          <Item icon={ArrowRight02Icon} disabled={!beside[1]} onSelect={() => move(beside[1], 1)}>Move right</Item>
          <Item icon={ViewOffIcon} onSelect={onHide}>Hide column</Item>
        </>
      )}
    </Menu>
  );
}

/** A table: a column for each thing there is to say, each with a menu of its own. Its name and menu stay as the rest scroll sideways. It has pages (TableFoot). */
export function Rows() {
  const b = useBrowse();
  const table = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const chooser = () => head.current?.querySelector<HTMLElement>(".row-end button") ?? null;
  /** Whether there are columns past either side of what is seen. */
  const [sides, setSides] = useState({ before: false, after: false });
  const { all, shown, line, style } = useColumns(b, table);
  const { at, size } = b.page;
  const entries = b.entries.slice(at * size, (at + 1) * size);
  useLayoutEffect(() => {
    const self = table.current!.querySelector<HTMLElement>(".pane-scroll")!;
    const measure = () => {
      const from = Math.abs(self.scrollLeft);
      const now = { before: from > 0, after: self.scrollWidth - self.clientWidth - from > 1 };
      setSides((had) => (had.before === now.before && had.after === now.after ? had : now));
    };
    measure();
    self.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(self);
    watch.observe(self.firstElementChild!);
    return () => (self.removeEventListener("scroll", measure), watch.disconnect());
  }, []);
  const lead = leadOf(entries, b.selected);
  const chosen = entries.filter((e) => b.markedIds.has(e.id)).length;
  // Another page starts at its top. The first one drawn may be scrolled still, after a reload.
  const was = useRef(at);
  useLayoutEffect(() => {
    if (was.current !== at) table.current!.querySelector(".pane-scroll")!.scrollTop = 0;
    was.current = at;
  }, [at]);
  const { off } = b.columns;
  const turn = (id: ColumnId) => b.setColumns({ ...b.columns, off: off.includes(id) ? off.filter((o) => o !== id) : [...off, id] });
  const every = chosen === entries.length;
  /** All on this page, or none of them. What is selected on another stays so. */
  const turnAll = () => {
    const others = b.marked.filter((id) => !entries.some((e) => e.id === id));
    letGo();
    b.mark(every ? others : [...others, ...entries.map((e) => e.id)]);
  };
  return (
    <div className="rows" ref={table} data-line={line} style={style}>
      <ScrollFade className="pane-scroll" data-before={sides.before || undefined} data-after={sides.after || undefined}>
        <div className="rows-head" ref={head} {...APART}>
          <span className="row-start">
            <Checkbox label={`${every ? "Deselect" : "Select"} all${b.page.of > 1 ? " on this page" : ""}`} checked={every} mixed={chosen > 0 && !every} onChange={turnAll} />
            <Head column={{ id: "name", label: "Name", sort: b.sorts[0], least: 0, track: "", cell: () => "" }} />
          </span>
          {shown.map((column, i) => (
            <Head
              key={column.id}
              column={column}
              beside={[shown[i - 1], shown[i + 1]]}
              // Its own button goes with it, so the focus is on the one that brings it back.
              onHide={() => (turn(column.id as ColumnId), requestAnimationFrame(() => chooser()?.focus({ preventScroll: true })))}
            />
          ))}
          <span className="row-end">
            <Menu label="Columns" align="end" width={180} refocus={chooser} trigger={<IconButton icon={LayoutTable01Icon} label="Columns" />}>
              {all.map(({ id, label }) => (
                <Item key={id} checked={!off.includes(id as ColumnId)} keepOpen onSelect={() => turn(id as ColumnId)}>
                  {label}
                </Item>
              ))}
            </Menu>
          </span>
        </div>
        <div className="rows-body" role="listbox" aria-multiselectable aria-label={b.query ? "Found" : placeName(b.index, b.place)}>
          <Grouped entries={entries}>{(entry) => <Row key={entry.id} entry={entry} lead={entry.id === lead} columns={shown} line={line} />}</Grouped>
        </div>
      </ScrollFade>
    </div>
  );
}

/** Under a table, in place of the path: one pill with its pages, and with what can be done with what is selected. */
export function TableFoot() {
  const b = useBrowse();
  const { page, turnTo } = b;
  const { at, of, size } = page;
  const chosen = b.several.length ? b.several : b.picked ? [b.picked] : [];
  const doings = useDoings(chosen);
  const waiting = b.short === "waiting";
  // What was selected before a reload is known before the things are.
  const n = chosen.length || (b.index ? 0 : b.marked.length);
  const first = at * size + 1;
  const last = Math.min(first + size - 1, b.entries.length);
  const range = `${first === last ? first : `${first}–${last}`}${b.short === "unread" ? "" : ` of ${b.entries.length}`}`;
  const all = b.entries.length < b.total ? `${b.entries.length} of ${items(b.total)}` : b.query ? `${b.total} found` : items(b.total);
  const text = of > 1 || b.short === "unread" ? range : all;
  // With no more than the least a page may have, there is nothing to choose.
  const sized = (b.index ? b.entries.length : b.had.here) > Number(PAGE_SIZES[0]);
  const pages = waiting || (b.entries.length > 0 && (sized || !b.short));
  const again = backTo(chosen);
  const note = again ?? (b.index && unlisted(b.index, { at: "library" }, ""));
  return (
    <footer className={cx("table-foot", again && "is-told")}>
      <span className="path-note" role="status">
        {note}
      </span>
      {(pages || n > 0) && (
        <div className="pill">
          {pages && (
            <nav className="table-pages" aria-label="Pages">
              {of > 1 && <IconButton icon={ArrowLeft02Icon} label="Previous page" side="top" disabled={at === 0} onClick={() => turnTo(at - 1)} />}
              <SkeletonReveal loading={waiting} skeleton={<Words width={sized ? 76 : 40} line={16} />}>
                {sized ? (
                  <Menu
                    label="Items at once"
                    side="top"
                    align="center"
                    width={160}
                    tip="Items at once"
                    trigger={
                      <button type="button" className="tb table-size">
                        {text}
                        <Icon name="chevron-down" size={14} />
                      </button>
                    }
                  >
                    {PAGE_SIZES.map((one) => (
                      <Item key={one} checked={one === b.perPage} onSelect={() => b.setPerPage(one)}>
                        {one === "all" ? "All" : one}
                      </Item>
                    ))}
                  </Menu>
                ) : (
                  <span className="table-count">{text}</span>
                )}
              </SkeletonReveal>
              {of > 1 && <IconButton icon={ArrowRight02Icon} label="Next page" side="top" disabled={at >= of - 1} onClick={() => turnTo(at + 1)} />}
            </nav>
          )}
          {n > 0 && (
            <div className="table-chosen" role="toolbar" aria-label="Selected">
              {pages && <span className="pill-line" />}
              <span className="table-count" role="status">
                {n}
                <span> selected</span>
              </span>
              {doings.map((d) => (
                <Tip key={d.icon === PinIcon ? "pin" : d.danger ? "drop" : d.word} label={d.not ?? d.label} shortcut={d.danger && !d.not ? "mod+delete" : undefined} side="top">
                  <button type="button" className={cx("tb", d.danger && "is-danger")} aria-label={d.word} aria-disabled={!!d.not || undefined} onClick={d.not ? undefined : d.run}>
                    <Icon name={d.icon} size={16} />
                    <span>{d.word}</span>
                  </button>
                </Tip>
              ))}
              {chosen.length > 0 && (
                <Menu label={n > 1 ? items(n) : chosen[0]!.name} side="top" align="end" width={220} trigger={<IconButton icon={MoreHorizontalIcon} label="More actions" side="top" />}>
                  <MenuItems />
                </Menu>
              )}
              <IconButton icon={Cancel01Icon} label="Deselect" shortcut="esc" side="top" onClick={() => b.mark([])} />
            </div>
          )}
        </div>
      )}
    </footer>
  );
}
