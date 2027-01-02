// Local search across titles, headings and the text under each heading. Keep the best passage per page.
import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";
import { destination, openSearch, results } from "./doc-matches";
import { docIcon, plainPress } from "./doc-list";
import { SearchButton } from "./doc-index";
import { Button, Icon, IconButton, SearchField } from "./ds";

type Match = ReturnType<typeof results>[number];

/** Split by a pattern in one group, every second piece is a match. */
const highlight = (text: string, mark?: RegExp) => (mark ? text.split(new RegExp(`(${mark.source})`, mark.flags)).map((piece, i) => (i % 2 ? <mark key={i}>{piece}</mark> : piece)) : text);

/** `open`: opens it from elsewhere on the page. */
export function DocSearch({ go, open }: { go: (path: string) => void; open?: Ref<() => void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<{ among: Match[]; at: number }>();
  const [index, setIndex] = useState<Awaited<ReturnType<typeof openSearch>>>();
  const found = useMemo(() => results(query, index), [query, index]);
  // Once someone has begun to choose, the rows they see stay where they are. What the full text adds comes below them.
  const items = selected ? [...selected.among, ...found.filter(({ doc }) => !selected.among.some((item) => item.doc === doc))] : found;
  const active = selected?.at ?? 0;
  // What is on the screen. New results are in the page a moment before they show, and a key pressed then is about the old ones.
  const drawn = useRef({ query, found });
  useEffect(() => { requestAnimationFrame(() => requestAnimationFrame(() => { drawn.current = { query, found }; })); }, [found]);
  function clearQuery() {
    setQuery("");
    setSelected(undefined);
    dialog.current?.querySelector("input")?.focus();
  }
  function search() {
    setIndex((current) => current?.partial ? undefined : current);
    void openSearch().then(setIndex);
  }
  function show() {
    search();
    dialog.current?.showModal();
    clearQuery();
  }
  useImperativeHandle(open, () => show);
  function point(at: number) {
    if (at !== selected?.at) setSelected({ among: items, at });
  }
  function choose(item: Match) {
    dialog.current?.close();
    go(destination(item));
  }
  function key(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && !escapes(e)) e.preventDefault();
    if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
    if (escapes(e)) {
      e.preventDefault();
      e.stopPropagation();
      dialog.current?.close();
      return;
    }
    const seen = !selected && drawn.current.query === query ? drawn.current.found : items;
    if (!seen.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      choose(seen[active]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (active + (e.key === "ArrowDown" ? 1 : -1) + seen.length) % seen.length;
      setSelected({ among: seen, at: next });
      document.getElementById(list + next)?.scrollIntoView({ block: "nearest" });
    }
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || composing(event)) return;
      // In the shell, Cmd/Ctrl+K belongs to Alto. The standalone docs use it for their own search.
      const inShell = dialog.current?.closest(".explore-page");
      const modified = event.metaKey || event.ctrlKey;
      if (modified ? inShell || shortcutKey(event) !== "k" : event.key !== "/") return;
      if ((event.target as Element)?.closest?.("input, textarea, select, [contenteditable], [role=dialog], dialog")) return;
      // Not where the docs are out of sight or only a picture. Their own box says so: beside an article, the search's bar has none (display: contents).
      if (!dialog.current?.closest(".ex-docs:not([inert] *)")?.getClientRects().length || document.querySelector("dialog[open], [aria-modal=true]")) return;
      event.preventDefault();
      show();
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  return (
    <>
      <SearchButton onClick={show} />
      <dialog className="ex-doc-search" ref={dialog} aria-label="Search Alto docs" onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}>
        <div>
          <div className="ex-search-head">
            <SearchField size="lg" placeholder="Search docs" type="text" maxLength={160} aria-label="Search docs" role="combobox" autoComplete="off" autoCapitalize="none"
              aria-controls={list} aria-expanded aria-autocomplete="list" aria-activedescendant={items.length ? list + active : undefined}
              value={query} onChange={(e) => { setQuery(e.target.value); setSelected(undefined); }} onKeyDown={key} />
            {query && <IconButton icon="cancel-01" label="Clear search" onClick={clearQuery} />}
            <Button variant="ghost" aria-label="Close search" onClick={() => dialog.current?.close()}>Close</Button>
          </div>
          <div className="ex-search-hint" role="status">
            {!query.trim() ? "Quick links" : !index ? "Searching article text…" : index.partial ? (
              <>
                Some articles didn’t load.
                <div className="ex-doc-retry">
                  <Button size="sm" variant="outline" onClick={() => { search(); dialog.current?.querySelector("input")?.focus(); }}>Retry</Button>
                  <a href="/docs" target="_blank" rel="noopener">Open docs in a new tab</a>
                </div>
              </>
            ) : items.length ? "Search results" : "No results. Try a shorter search or a different word."}
          </div>
          <div role="listbox" aria-label="Search results" id={list} key={query}>
            {items.map((item, i) => (
              <a key={item.doc.slug} id={list + i} role="option" href={destination(item)} tabIndex={-1} aria-selected={active === i}
                onMouseMove={() => point(i)} onPointerDown={() => point(i)} onClick={(e) => { if (plainPress(e)) { e.preventDefault(); choose(item); } }}>
                <Icon name={docIcon(item.doc)} size={19} />
                <span>
                  {highlight(item.heading?.title ?? item.doc.title, item.mark)}
                  <small>{highlight(item.heading ? item.doc.title : item.doc.group, item.mark)}</small>
                  {item.excerpt && <span className="ex-excerpt">{highlight(item.excerpt, item.mark)}</span>}
                </span>
                <Icon name="arrow-right-02" size={16} />
              </a>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}
