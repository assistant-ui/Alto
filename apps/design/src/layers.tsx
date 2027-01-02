import { cut } from "../../../packages/protocol/src/cut";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, ArtboardIcon, File01Icon, Image01Icon, Layers01Icon, MoreHorizontalIcon, Search01Icon, SquareIcon, SquareLock01Icon, SquareUnlock01Icon, TextFontIcon, ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons";
import { nameMatch } from "alto-ui/find";
import { Confirm, Dialog, Item, Menu, Icon, IconButton, Panel, Segments, TextField, useNarrow } from "alto-ui/kit";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Sheet, PageEdit } from "../backend/src/store";
import { VectorPreview } from "./render";
import { container, layers, make, moveTo, shownText, type Design, type Layer, type Op } from "../shared/model";

export type LibrarySection = "Tokens" | "Data" | "Fonts";
type PagesProps = {
  pageScroll: React.RefObject<number>;
  pages: Sheet[]; page: string; choose: (id: string) => void;
  revision: number;
  manage?: (id: string, op: PageEdit, revision?: number) => Promise<boolean>;
};

function Pages({ pageScroll, pages, page, revision, manage, choose }: PagesProps) {
  /** `was`: the name Rename opened with. Left as it was, there is nothing to send: someone else's new name stays. */
  const [draft, setDraft] = useState<{ id: string; type: "create" | "rename"; name: string; was?: string }>();
  /** The page Delete asks about, and the file as it was seen then: what somebody else adds meanwhile doesn't go with it. */
  const [removing, remove] = useState<{ page: Sheet; revision: number }>();
  const [saving, save] = useState(false);
  const [folded, fold] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const index = pages.findIndex((p) => p.id === page);
  const active = pages[index]!;
  useLayoutEffect(() => {
    const el = list.current;
    const row = el?.children[index];
    if (!el || !row) return;
    el.scrollTop = pageScroll.current;
    const reveal = () => {
      const bounds = el.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      if (item.top < bounds.top) el.scrollTop += item.top - bounds.top;
      else if (item.bottom > bounds.bottom) el.scrollTop += item.bottom - bounds.bottom;
      pageScroll.current = el.scrollTop;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(el);
    return () => resize.disconnect();
  }, [index, page, folded, pageScroll]);
  const label = draft?.type === "create" ? "New page" : "Rename page";
  return <div className="design-pages">
    <div className="design-layer-head">
      <button className="tb" type="button" aria-expanded={!folded} onClick={() => fold(!folded)}>
        <Icon name={folded ? ArrowRight01Icon : ArrowDown01Icon} /><span>{folded ? active.name : "Pages"}</span>
      </button>
      {manage && <IconButton label="New page" icon={Add01Icon} onClick={() => setDraft({ id: page, type: "create", name: "Page " + (pages.length + 1) })} />}
    </div>
    {!folded && <div className="design-page-list" ref={list} onScroll={(e) => { pageScroll.current = e.currentTarget.scrollTop; }}>
      {pages.map((p, i) => <div key={p.id} className="design-branch" data-chosen={p.id === page || undefined}>
        <button className="design-row" type="button" aria-current={p.id === page ? "page" : undefined} onClick={() => choose(p.id)}>
          <Icon name={File01Icon} /><span>{p.name}</span>
        </button>
        {manage && <Menu label={"Options for " + p.name} trigger={<IconButton icon={MoreHorizontalIcon} label={"Options for " + p.name} />}>
          <Item onSelect={() => setDraft({ id: p.id, type: "rename", name: p.name, was: p.name })}>Rename page…</Item>
          <Item onSelect={() => void manage(p.id, { type: "create", name: cut(p.name, 95) + " copy", copy: true })}>Duplicate page</Item>
          {!!i && <Item onSelect={() => void manage(p.id, { type: "reorder", index: i - 1 })}>Move up</Item>}
          {i < pages.length - 1 && <Item onSelect={() => void manage(p.id, { type: "reorder", index: i + 1 })}>Move down</Item>}
          {pages.length > 1 && <Item onSelect={() => remove({ page: p, revision })}>Delete page…</Item>}
        </Menu>}
      </div>)}
    </div>}
    {draft && manage && <Dialog open title={label} onOpenChange={(v) => !v && setDraft(undefined)}>
      <form className="design-form" onSubmit={async (e) => {
        e.preventDefault();
        if (saving || !draft.name.trim()) return;
        if (draft.name.trim() === draft.was) return setDraft(undefined);
        const form = e.currentTarget;
        save(true);
        if (await manage(draft.id, { type: draft.type, name: draft.name })) {
          // Not another one, opened since.
          if (form.isConnected) setDraft(undefined);
          fold(false);
        }
        save(false);
      }}>
        <TextField autoFocus label="Page name" value={draft.name} maxLength={100} onFocus={(e) => e.target.select()} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <div className="design-actions">
          <button type="button" className="muted-btn" onClick={() => setDraft(undefined)}>Cancel</button>
          <button type="submit" className="solid-btn" disabled={!draft.name.trim() || saving}>{draft.type === "create" ? "Create" : "Rename"}</button>
        </div>
      </form>
    </Dialog>}
    <Confirm open={!!removing} onOpenChange={(v) => !v && remove(undefined)} title="Delete this page?" action="Delete"
      onAction={() => { if (removing) void manage?.(removing.page.id, { type: "delete" }, removing.revision); remove(undefined); }}>
      This removes {removing?.page.name} and all its artboards for everyone in this file.
    </Confirm>
  </div>;
}

type Props = PagesProps & {
  doc: Design; chosen: string[]; width: number; size: (width: number) => void;
  pick: (id: string, extend: boolean) => void; close: () => void;
  edit?: (ops: Op[]) => Promise<boolean>; library: (section: LibrarySection) => void;
  insert: (node: Layer) => void;
};

type Side = "before" | "after" | "inside";
type RowActions = {
  toggle: (id: string) => void;
  set: (id: string, fields: { locked?: boolean; hidden?: boolean }) => void;
  pick: (id: string, extend: boolean) => void;
  drag: (id?: string) => void;
  over: (id: string, e: React.DragEvent) => void;
  drop: (id: string, e: React.DragEvent) => void;
};

/** A layer's row. Every edit makes all the layers anew, so it takes what it shows and not the layer: only rows that look different are drawn again. */
const Row = memo(function Row({ id, name, label, icon, depth, foldable, closed, chosen, drop, locked, held, hidden, canEdit, on }: {
  id: string; name: string; label: string; icon: typeof SquareIcon; depth: number; foldable: boolean; closed: boolean; chosen: boolean; drop?: Side;
  /** `held`: a layer around it is locked. */
  locked: boolean; held: boolean; hidden: boolean; canEdit: boolean; on: React.RefObject<RowActions>;
}) {
  return <div className="design-branch" data-drop={drop} onDragOver={(e) => on.current.over(id, e)} onDrop={(e) => on.current.drop(id, e)}
    data-chosen={chosen || undefined} data-muted={hidden || undefined} style={{ paddingLeft: Math.min(7, depth) * 12 }}>
    {foldable
      ? <IconButton label={(closed ? "Expand " : "Collapse ") + label} icon={closed ? ArrowRight01Icon : ArrowDown01Icon} onClick={() => on.current.toggle(id)} />
      : <span className="design-indent" />}
    <button type="button" className="design-row" draggable={canEdit && !held && !locked}
      onDragStart={(e) => { on.current.drag(id); e.dataTransfer.setData("text/plain", name); e.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => on.current.drag()}
      aria-label={hidden ? `${label}, hidden` : undefined} aria-pressed={chosen} onClick={(e) => on.current.pick(id, e.shiftKey || e.metaKey || e.ctrlKey)}>
      <Icon name={icon} /><span>{label}</span>
    </button>
    {canEdit && <div className="design-row-tools" data-active={locked || hidden || undefined}>
      <IconButton icon={locked ? SquareLock01Icon : SquareUnlock01Icon} label={(locked ? "Unlock " : "Lock ") + label} disabled={held} onClick={() => on.current.set(id, { locked: !locked })} />
      <IconButton icon={hidden ? ViewOffIcon : ViewIcon} label={(hidden ? "Show " : "Hide ") + label} disabled={held || locked} onClick={() => on.current.set(id, { hidden: !hidden })} />
    </div>}
  </div>;
});

export function LayerList({ doc, chosen, width, size, pick, close, edit, library, insert, ...pages }: Props) {
  const [tab, setTab] = useState("Layers");
  const [query, search] = useState("");
  const [choices, fold] = useState<Map<string, boolean>>(() => new Map());
  const [multi, chooseMany] = useState(false);
  const dragging = useRef<string>(undefined);
  const [drop, setDrop] = useState<{ id: string; side: Side }>();
  const tree = useRef<HTMLUListElement>(null);
  const narrow = useNarrow();
  const needle = query.trim();
  const matches = (n: Layer) => [n.name, n.kind, shownText(doc, n)].some((value) => value && nameMatch(value, needle) !== undefined);
  const { all, parents, collapsed } = useMemo(() => {
    const all = layers(doc.boards);
    const parents = new Map<string, string>();
    const collapsed = new Set<string>();
    for (const n of all) {
      for (const c of n.children) parents.set(c.id, n.id);
      if (all.length > 40 && n.children.length && (parents.has(parents.get(n.id) ?? "") || n.children.length > 12)) collapsed.add(n.id);
    }
    return { all, parents, collapsed };
  }, [doc.boards]);
  const isClosed = (id: string) => choices.get(id) ?? collapsed.has(id);
  const folded = all.some((n) => n.children.length && isClosed(n.id));
  const components = all.filter((n) => n.component && matches(n));
  const { pictures, vectors } = useMemo(() => {
    const pictures = new Map<string, Layer[]>();
    const vectors = new Map<string, Layer[]>();
    if (tab === "Assets") for (const n of all) {
      for (const ref of new Set([n.src, n.fill])) {
        if (!ref) continue;
        const uses = pictures.get(ref);
        if (uses) uses.push(n); else pictures.set(ref, [n]);
      }
      if (n.vector) {
        const key = JSON.stringify([n.vector, n.style.color]);
        const uses = vectors.get(key);
        if (uses) uses.push(n); else vectors.set(key, [n]);
      }
    }
    return { pictures: [...pictures], vectors: [...vectors.values()] };
  }, [all, tab]);
  const active = chosen[0];

  useEffect(() => {
    if (!active || tab !== "Layers" || needle) return;
    fold((old) => {
      let next = old;
      for (let id = parents.get(active); id; id = parents.get(id)) {
        if (old.get(id) ?? collapsed.has(id)) {
          if (next === old) next = new Map(old);
          next.set(id, false);
        }
      }
      return next;
    });
    const frame = requestAnimationFrame(() => tree.current?.querySelector('[aria-pressed="true"].design-row')?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [active, tab, needle]);

  function rows(nodes: Layer[], depth: number, locked = false): React.ReactNode[] {
    return nodes.flatMap((n): React.ReactNode[] => {
      const closed = !needle && isClosed(n.id);
      const children = !closed ? rows(n.children, depth + 1, locked || n.locked) : [];
      if (needle && !matches(n) && !children.length) return [];
      const icon = n.kind === "text" ? TextFontIcon : n.kind === "image" ? Image01Icon : n.frame ? ArtboardIcon : n.component || n.source ? Layers01Icon : SquareIcon;
      const label = n.kind === "text" && n.name === "Text" ? shownText(doc, n) || n.name : n.name;
      return [<li key={n.id}>
        <Row id={n.id} name={n.name} label={label} icon={icon} depth={depth} foldable={n.children.length > 0 && !needle} closed={closed}
          chosen={chosen.includes(n.id)} drop={drop?.id === n.id ? drop.side : undefined} locked={!!n.locked} held={!!locked} hidden={!!n.hidden} canEdit={!!edit} on={on} />
        {children.length > 0 && <ul>{children}</ul>}
      </li>];
    });
  }

  const now: RowActions = {
    toggle: (id) => fold(new Map(choices).set(id, !isClosed(id))),
    set: (id, fields) => void edit?.([{ type: "set", id, fields }]),
    pick: (id, extend) => pick(id, extend || multi),
    drag(id) {
      dragging.current = id;
      if (!id) setDrop(undefined);
    },
    over(id, e) {
      if (!dragging.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / rect.height;
      const side = container(all.find((n) => n.id === id)!) && ratio > 0.25 && ratio < 0.75 ? "inside" : ratio < 0.5 ? "before" : "after";
      if (!moveTo(doc, dragging.current, id, side)) return setDrop(undefined);
      e.preventDefault();
      setDrop({ id, side });
    },
    drop(id, e) {
      if (dragging.current && drop?.id === id && edit) {
        e.preventDefault();
        const op = moveTo(doc, dragging.current, id, drop.side);
        if (op) void edit([op]);
      }
      setDrop(undefined);
      dragging.current = undefined;
    },
  };
  const on = useRef(now);
  useLayoutEffect(() => { on.current = now; });
  const list = tab === "Layers" ? rows(doc.boards, 0) : [];
  return <Panel name="Layers" left width={width} onWidth={narrow ? undefined : size} onClose={close}
    actions={tab === "Layers" && edit && <button type="button" className="tb" aria-pressed={multi} onClick={() => chooseMany(!multi)}>{multi ? "Done" : "Select"}</button>}>
    <div className="design-browser">
      <Pages {...pages} />
      <Segments label="Browse" value={tab} onChange={(tab) => { setTab(tab); search(""); }} options={["Layers","Assets"].map((value) => ({ label: value, value }))} />
      <TextField label="Search layers and assets" placeholder="Search" icon={Search01Icon} clear value={query} onChange={(e) => search(e.target.value)} />
      {tab === "Layers" ? <>
        {!needle && <div className="design-layer-head">
          <span>{doc.boards.length === 1 ? "1 artboard" : doc.boards.length + " artboards"}</span>
          <button type="button" className="tb" onClick={() => fold(new Map(all.filter((n) => n.children.length).map((n) => [n.id, !folded])))}>{folded ? "Expand all" : "Collapse all"}</button>
        </div>}
        <ul className="design-tree" ref={tree}>{list}</ul>
        {!list.length && <p>{needle ? "No matching layers" : "No artboards on this page"}</p>}
      </> : <>
        {edit && <div className="design-actions">{(["Tokens","Fonts","Data"] as const).map((section) =>
          <button key={section} className="tb" type="button" onClick={() => library(section)}>{section}</button>)}</div>}
        <h3>Components</h3><div>
          {components.map((c) => <button type="button" key={c.id} className="design-row" onClick={() => edit ? insert(make("instance", c.name, { source: c.id })) : pick(c.id, false)}>
            <Icon name={Layers01Icon}/><span>{c.name}</span>
          </button>)}
          {!components.length && <p>{needle ? "No matching components" : "Mark a layer as a component to reuse it here."}</p>}
        </div>
        {vectors.length > 0 && <>
          <h3>Vectors</h3>
          <div className="design-images">
            {vectors.map((uses) => {
              const n = uses.find(matches);
              if (!n) return null;
              const style = Object.fromEntries(Object.entries(n.style).filter(([key]) => ["color", "width", "height", "flexShrink", "display"].includes(key)));
              return <button key={n.id} type="button" aria-label={(edit ? "Insert " : "Find ") + n.name} onClick={() =>
                edit ? insert(make("vector", n.name, { vector: n.vector, style })) : pick(n.id, false)}>
                <VectorPreview shape={n.vector!} color={style.color} tokens={doc.tokens} />
                <span>{n.name}</span>
              </button>;
            })}
          </div>
        </>}
        <h3>Images</h3>
        <div className="design-images">
          {pictures.map(([ref, uses]) => {
            const n = uses.find(matches);
            if (!n) return null;
            return <button key={ref} type="button" aria-label={(edit ? "Insert " : "Find ") + n.name} onClick={() => edit ? insert(make("image", n.name, { text: n.text, src: ref, style: { width: "100%" } })) : pick(n.id, false)}>
              <img src={doc.assets[ref]} alt="" /><span>{uses.length} {uses.length === 1 ? "use" : "uses"}</span>
            </button>;
          })}
        </div>
        {!pictures.length && <p>Images you add appear here.</p>}
      </>}
    </div>
  </Panel>;
}
