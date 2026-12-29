import { docPath, type Doc } from "./doc-list";

// The outline still works when an article fails. Carry the latest known section into a new tab,
// leaving the original shell and its other work in place. The page draws anew when the address changes (explore.tsx).
export function FreshDocLink({ doc, children }: { doc?: Doc; children: string }) {
  const hash = location.hash;
  const section = doc?.headings.some((heading) => "#" + heading.id === hash) ? hash : "";
  return <a href={doc ? docPath(doc) + section : "/docs"} target="_blank" rel="noopener">{children}</a>;
}
