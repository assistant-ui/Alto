// The sidebar: the examples as a file tree (@pierre/trees, as Source's), one folder per feature area and each example a
// file in it, in the areas' and examples' own order, then the Docs folder, its pages and folders in their order (gallery/Docs.tsx).
// Folders collapse; the open page is selected, and picking one opens it in the URL.
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useState } from "react";
import { DOCS, DOCS_AREA, type DocPage } from "./Docs.tsx";
import { examples, type Example } from "./examples.ts";

/** An example's row in the tree. */
export const pathOf = (e: Example) => `${e.area}/${e.title}`;
/** A Docs page's row in the tree. */
export const docPathOf = (d: DocPage) => `${DOCS_AREA}/${d.group ? `${d.group}/` : ""}${d.title}`;

const rows = [...examples.map((e) => ({ path: pathOf(e), slug: e.slug })), ...DOCS.map((d) => ({ path: docPathOf(d), slug: d.slug }))];

/** A row's place: a folder by its first page, a page by itself. */
function order(row: string): number {
  const path = row.replace(/\/$/, "");
  return rows.findIndex((r) => r.path === path || r.path.startsWith(`${path}/`));
}

/** `current`: the open page's row, an example's pathOf or a Docs page's docPathOf. */
export function Sidebar({ current }: { current: string }) {
  const [bySlug] = useState(() => new Map(rows.map((r) => [r.path, r.slug] as const)));
  const { model } = useFileTree({
    paths: rows.map((r) => r.path),
    sort: (a, b) => order(a.path) - order(b.path),
    initialExpansion: "open",
    initialSelectedPaths: [current],
    onSelectionChange: (selected) => {
      const slug = selected.map((p) => bySlug.get(p)).find(Boolean);
      if (slug && location.hash.split("/")[1] !== slug) location.hash = `#/${slug}`;
    },
  });
  // A page opened by the URL (the phone's picker, a link, Back) is the one selected.
  useEffect(() => {
    for (const p of model.getSelectedPaths()) if (p !== current) model.getItem(p)?.deselect();
    if (!model.getSelectedPaths().includes(current)) model.getItem(current)?.select();
  }, [model, current]);
  return <FileTree model={model} className="tree" aria-label="Examples" />;
}
