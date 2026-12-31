import { DashboardSquareAddIcon, FileAddIcon, FolderAddIcon, HardDriveIcon, Upload04Icon } from "@hugeicons/core-free-icons";
import { Plate } from "alto-ui/app-info";
import { firstLetter } from "alto-ui/first-letter";
import { Avatar, Icon, Item, Line, Sub, useNarrow } from "alto-ui/kit";
import { Fragment } from "react";
import { filters, NO_FILTER, type Choices, type Filter } from "./facets";
import { makesApps } from "./files";
import { WIDE, VIEWS, placeIcon, type Browse, useBrowse } from "./browse-context";

// --- The menus. The bar has New and one Filter menu, of the look, the order and the filter; a right press on the page all of them; a right press on a thing, and the
// "…" at the end of its row, have what can be done with it.

/** The views there is room for. */
function useViews() {
  const narrow = useNarrow();
  return VIEWS.filter((v) => !narrow || !WIDE.includes(v.value));
}

export function ViewItems() {
  const b = useBrowse();
  return useViews().map((v) => (
    <Item key={v.value} icon={v.icon} checked={b.view === v.value} onSelect={() => b.setView(v.value)}>
      {v.label}
    </Item>
  ));
}

/** What to go by, then which way. */
export function SortItems() {
  const b = useBrowse();
  const { by, back } = b.order;
  const { sorts } = b;
  return (
    <>
      {sorts.map((s) => (
        <Item key={s.value} checked={by === s.value} onSelect={() => b.setOrder({ by: s.value, back: by === s.value && back })}>
          {s.label}
        </Item>
      ))}
      <Line />
      {sorts.find((s) => s.value === by)?.ways.map((way, i) => (
        <Item key={way} checked={back === (i === 1)} onSelect={() => b.setOrder({ by, back: i === 1 })}>
          {way}
        </Item>
      ))}
    </>
  );
}

/** What the Filter menu has on: in the Default view the kind is its tabs'. */
export function filterOn({ view, filter }: Browse): Filter {
  if (view !== "cards") return filter;
  const { kind: _, ...rest } = filter;
  return rest;
}

/** Takes off what the Filter menu has on, and the tab too when that is all there is. */
export const clearFilter = (b: Browse) => b.setFilter(b.view === "cards" && b.filter.kind && filters(filterOn(b)) ? { kind: b.filter.kind } : NO_FILTER);

/** What the Filter menu has to offer. */
const choicesOf = (b: Browse) => (b.view === "cards" ? b.choices.filter((c) => c.by !== "kind") : b.choices);

/** Whether there is anything to filter by, or a filter to take off. */
export const canFilter = (b: Browse) => choicesOf(b).some((c) => c.tells) || filters(filterOn(b));

/** Whether filtering by it does anything here, or is done. */
export const offers = (b: Browse, { by, tells }: Choices) => tells || !!b.filter[by]?.length;

/** What there is to choose of one thing to filter by: any number of them, and the menu stays for the next. */
export function ChoiceItems({ of: { by, choices } }: { of: Choices }) {
  const b = useBrowse();
  const chosen = b.filter[by] ?? [];
  return choices.map((c) => (
    <Item
      key={c.value}
      icon={by === "host" ? placeIcon({ at: "folder", host: c.value, folder: "" }) : undefined}
      media={c.person ? <Avatar name={c.person.name} image={c.person.image} size={20} /> : by !== "app" ? undefined : c.icon ? <img src={c.icon} alt="" width={16} height={16} /> : <Plate size={16} letter={firstLetter(c.label)} />}
      checked={chosen.includes(c.value)}
      keepOpen
      onSelect={() => b.setFilter({ ...b.filter, [by]: chosen.includes(c.value) ? chosen.filter((v) => v !== c.value) : [...chosen, c.value] })}
    >
      {c.label}
    </Item>
  ));
}

/** All there is to filter by, each with its choices beside it. One that says the same of everything here is off. */
export function FilterItems() {
  const b = useBrowse();
  return (
    <>
      {choicesOf(b).map((of) => {
        const { by, label, choices } = of;
        const chosen = b.filter[by] ?? [];
        const [first, ...more] = choices.filter((c) => chosen.includes(c.value));
        return (
          <Fragment key={by}>
            {(by === "role" || by === "date") && <Line />}
            {offers(b, of) ? (
              <Sub label={first ? `${label}: ${first.label}${more.length ? ` +${more.length}` : ""}` : label}>
                <ChoiceItems of={of} />
              </Sub>
            ) : (
              <Item disabled end={<Icon name="chevron-right" size={16} />}>
                {label}
              </Item>
            )}
          </Fragment>
        );
      })}
      <Line />
      <Item disabled={!filters(filterOn(b))} onSelect={() => clearFilter(b)}>
        Clear filter
      </Item>
    </>
  );
}

/** What is shown and how, in one menu: the view and the order, each by the one that is on, then all there is to filter by. */
export function ShowItems() {
  const b = useBrowse();
  const view = VIEWS.find((v) => v.value === b.view)!;
  return (
    <>
      <Sub label={`View: ${view.label}`} width={180}>
        <ViewItems />
      </Sub>
      {/* What Search found is best match first. */}
      {b.query ? (
        <Item disabled end={<Icon name="chevron-right" size={16} />}>
          Sort: Best match
        </Item>
      ) : (
        <Sub label={`Sort: ${b.sorts.find((s) => s.value === b.order.by)?.label ?? "Name"}`} width={180}>
          <SortItems />
        </Sub>
      )}
      {canFilter(b) && (
        <>
          <Line />
          <FilterItems />
        </>
      )}
    </>
  );
}

/** What New makes. `named`: in a menu with other things in it, so each says New itself. */
export function NewItems({ named }: { named?: boolean }) {
  const b = useBrowse();
  const label = (what: string) => (named ? `New ${what}` : what[0]!.toUpperCase() + what.slice(1));
  return (
    <>
      <Item icon={FolderAddIcon} disabled={!b.newFolder} onSelect={b.newFolder}>{label("folder")}</Item>
      <Item icon={FileAddIcon} disabled={!b.newFile} onSelect={b.newFile}>{label("file")}</Item>
      {b.pickFiles && <Item icon={Upload04Icon} onSelect={b.pickFiles}>Upload files</Item>}
      {(!b.index || makesApps(b.index)) && <Item icon={DashboardSquareAddIcon} disabled={!b.index} onSelect={b.newApp}>{label("app")}</Item>}
      {b.newLocation && <Item icon={HardDriveIcon} onSelect={b.newLocation}>{label("location")}</Item>}
    </>
  );
}

/** The filter with this kind alone, or with any. */
export function kindOnly(filter: Filter, kind: string): Filter {
  const { kind: _, ...rest } = filter;
  return kind ? { ...rest, kind: [kind] } : rest;
}
