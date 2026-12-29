// Use the same groups and reading order for the sidebar links and the phone picker.
// Only the Code tab needs to load a file tree.
import { useLayoutEffect, useRef } from "react";
import { API, CONCEPTS, type DocSection } from "./docs.tsx";
import { examples } from "./examples.ts";

type Section = Exclude<DocSection, "spec">;
type Item = { slug: string; title: string; group?: string };

function groups(pages: readonly Item[]) {
  const rows = new Map<string, Item[]>();
  for (const page of pages) {
    const group = page.group ?? "Guides";
    if (!rows.has(group)) rows.set(group, []);
    rows.get(group)!.push(page);
  }
  return [...rows];
}

const sections = {
  concepts: groups(CONCEPTS),
  api: groups(API),
  examples: groups(examples.map(({ area, title, slug }) => ({ group: area, title, slug }))),
};

export function PageOptions({ section }: { section: Section }) {
  return sections[section].map(([name, pages]) => (
    <optgroup key={name} label={name}>
      {pages.map(({ slug, title }) => (
        <option key={slug} value={slug}>{title}</option>
      ))}
    </optgroup>
  ));
}

export function Sidebar({ section, current }: { section: Section; current: string }) {
  const active = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    // A link in an article or Back can lead into a group the reader collapsed.
    const item = active.current;
    if (!item) return;
    const group = item.closest("details");
    if (group) group.open = true;
    item.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <div className="agenda">
      {sections[section].map(([name, pages]) => (
        <details key={name} open>
          <summary className="agenda-chapter">{name}</summary>
          <ul className="agenda-list">
            {pages.map(({ slug, title }) => (
              <li key={slug}>
                <a
                  className="agenda-item"
                  href={`#/${slug}`}
                  ref={slug === current ? active : undefined}
                  aria-current={slug === current ? "page" : undefined}
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
