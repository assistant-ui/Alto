import { Icon, ScrollFade, Skeleton, SkeletonReveal } from "alto-ui/kit";
import { type ReactNode } from "react";
import { pathTo } from "alto-ui/files";
import { countOf, holderOf, hostLabel, items, unlisted, type Place } from "./files";
import { useBrowse } from "./browse-context";

// --- The path, under the pane

/** To what is selected, wherever it is, or else to this place. */
export function PathBar() {
  const b = useBrowse();
  const index = b.index;
  // They couldn't be listed, which the page says: nothing here is on its way.
  if (!index && b.failed) return <footer className="path" />;
  const found = index && b.gathered && b.picked ? holderOf(index, b.picked) : undefined;
  const place = found ?? b.place;
  const crumbs: { label: ReactNode; to?: Place; drop?: string }[] = [];
  if (b.query && !found) crumbs.push({ label: "Search" });
  else if (place.at === "trash") crumbs.push({ label: "Library", to: { at: "library" } }, { label: "Trash", to: place });
  else if (place.at !== "folder") crumbs.push({ label: "Library" });
  else if (!index) crumbs.push(...(place.folder ? [72, 48] : [72]).map((width) => ({ label: <Skeleton width={width} /> })));
  else {
    const path = pathTo(index, place.host, place.folder);
    crumbs.push({ label: hostLabel(index, place.host), to: { ...place, folder: "" }, drop: "" });
    for (const d of path) crumbs.push({ label: d.name, to: { ...place, folder: d.id }, drop: d.id });
  }
  if (b.picked) crumbs.push({ label: b.picked.name });
  else delete crumbs.at(-1)!.to;
  // The place alone is the page's name already.
  if (crumbs.length === 1) crumbs.pop();
  return (
    <footer className="path">
      <ScrollFade x className="path-crumbs">
        {crumbs.map((c, i) => {
          const id = `crumb:${c.drop}`;
          const drop = c.drop !== undefined && place.at === "folder" ? { "data-over": b.over === id || undefined, ...b.dropOn(id, place.host, c.drop) } : {};
          return (
            <span key={i} className="path-crumb">
              {i > 0 && <Icon name="chevron-right" size={12} />}
              {c.to ? (
                <button type="button" onClick={() => b.go(c.to!)} {...drop}>
                  {c.label}
                </button>
              ) : (
                <span aria-current={i === crumbs.length - 1 ? "page" : undefined} {...drop}>
                  {c.label}
                </span>
              )}
            </span>
          );
        })}
      </ScrollFade>
      <span className="path-note" role="status">
        {/* Wherever this is, of every host. One not heard from yet has a skeleton for its count. */}
        {index && unlisted(index, { at: "library" }, "")}
      </span>
      {b.short !== "unread" && (
        <SkeletonReveal loading={b.short === "waiting"} skeleton={<Skeleton width={44} />}>
          <span className="path-count" role="status">{b.several.length > 0 ? `${countOf(b.several)} selected` : [b.entries.length < b.total && `${b.entries.length} of`, b.query ? `${b.total} found` : items(b.total)].filter(Boolean).join(" ")}</span>
        </SkeletonReveal>
      )}
    </footer>
  );
}
