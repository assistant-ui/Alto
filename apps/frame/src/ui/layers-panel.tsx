import { memo, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { ancestorsOf, childrenOf, isAncestor, isContainer } from "../../shared/model/tree";
import type { Doc, SceneNode } from "../../shared/model/types";
import { reparentOps } from "../model/hierarchy-ops";
import { deleteSelection } from "../state/actions";
import { useEditor, useEditorState } from "../state/editor";
import { Icon } from "./icons";
import { shortcutKey } from "alto-ui/keys";
import { NameField } from "alto-ui/name-field";

interface Row {
  node: SceneNode;
  depth: number;
}

type DropZone = "above" | "below" | "into";

/** Visible rows, topmost layer first (the reverse of drawing order). */
function flatten(doc: Doc, collapsed: ReadonlySet<string>, parentId: string | null = null, depth = 0): Row[] {
  return [...childrenOf(doc, parentId)].reverse().flatMap((node) => [{ node, depth }, ...(collapsed.has(node.id) ? [] : flatten(doc, collapsed, node.id, depth + 1))]);
}

/** What a row does, as the panel has it now: in a box that stays, so a row is drawn again only for what shows in it. */
interface Acts {
  focused(id: string): void;
  focusRow(id: string | undefined, select?: boolean): void;
  pick(e: MouseEvent, id: string): void;
  rename(id: string | null): void;
  toggleCollapsed(id: string): void;
  setProps(node: SceneNode, props: Partial<Pick<SceneNode, "visible" | "locked" | "name">>): void;
  onKeyDown(e: KeyboardEvent, id: string): void;
  onDragStart(e: DragEvent, node: SceneNode): void;
  onDragOver(e: DragEvent, node: SceneNode): void;
  onDrop(e: DragEvent, node: SceneNode): void;
  onDragEnd(): void;
}

interface LayerRowProps extends Row {
  selected: boolean;
  hasChildren: boolean;
  collapsed: boolean;
  tabbable: boolean;
  renaming: boolean;
  zone: DropZone | null;
  readOnly: boolean;
  acts: RefObject<Acts>;
}

const LayerRow = memo(function LayerRow({ node, depth, selected, hasChildren, collapsed, tabbable, renaming, zone, readOnly, acts }: LayerRowProps) {
  return (
    <div
      data-layer={node.id}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={hasChildren ? !collapsed : undefined}
      aria-keyshortcuts={readOnly ? undefined : "Enter H L Delete"}
      tabIndex={tabbable ? 0 : -1}
      draggable={!readOnly && !renaming}
      onFocus={() => acts.current.focused(node.id)}
      onClick={(e) => acts.current.pick(e, node.id)}
      onDoubleClick={() => !readOnly && acts.current.rename(node.id)}
      onKeyDown={(e) => e.target === e.currentTarget && acts.current.onKeyDown(e, node.id)}
      onDragStart={(e) => acts.current.onDragStart(e, node)}
      onDragOver={(e) => acts.current.onDragOver(e, node)}
      onDrop={(e) => acts.current.onDrop(e, node)}
      onDragEnd={() => acts.current.onDragEnd()}
      className={`group relative flex h-7 cursor-default items-center gap-1 pr-1 text-[12px] focus-visible:-outline-offset-2 ${
        selected ? "bg-mark-soft" : "hover:bg-hover"
      } ${zone === "into" ? "outline-2 -outline-offset-2 outline-mark" : ""} ${node.visible ? "" : "text-dim"}`}
      style={{ paddingLeft: 4 + depth * 12 }}
    >
      {zone === "above" && <span className="absolute inset-x-0 top-0 h-0.5 bg-mark" />}
      {zone === "below" && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-mark" />}
      {hasChildren ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={collapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
          onClick={(e) => {
            e.stopPropagation();
            acts.current.toggleCollapsed(node.id);
          }}
          className="flex size-4 items-center justify-center text-dim hover:text-fg"
        >
          <Icon name="chevron" className={`size-3 transition-transform ${collapsed ? "" : "rotate-90"}`} />
        </button>
      ) : (
        <span className="size-4 shrink-0" />
      )}
      <Icon name={node.type} className="size-3.5 text-dim" />
      {renaming ? (
        <NameField
          aria-label="Layer name"
          name={node.name}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClose={(key) => {
            acts.current.rename(null);
            // The row takes the focus back: on the page, the next arrow would move the layer.
            if (key) acts.current.focusRow(node.id, false);
          }}
          onName={(name) => name !== node.name && acts.current.setProps(node, { name })}
          className="h-6 min-w-0 flex-1 rounded-sm bg-field px-1 outline-2 outline-mark"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
      )}
      <button
        type="button"
        tabIndex={-1}
        aria-label={node.locked ? `Unlock ${node.name}` : `Lock ${node.name}`}
        aria-pressed={node.locked}
        disabled={readOnly}
        onClick={(e) => {
          e.stopPropagation();
          acts.current.setProps(node, { locked: !node.locked });
        }}
        className={`flex size-6 pointer-coarse:size-7 items-center justify-center rounded-sm text-dim hover:text-fg disabled:pointer-events-none ${node.locked ? "" : "opacity-0 disabled:invisible group-hover:opacity-100 group-focus-within:opacity-100 group-aria-selected:opacity-100 pointer-coarse:opacity-100"}`}
      >
        <Icon name={node.locked ? "lock" : "unlock"} className="size-3.5" />
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={node.visible ? `Hide ${node.name}` : `Show ${node.name}`}
        aria-pressed={!node.visible}
        disabled={readOnly}
        onClick={(e) => {
          e.stopPropagation();
          acts.current.setProps(node, { visible: !node.visible });
        }}
        className={`flex size-6 pointer-coarse:size-7 items-center justify-center rounded-sm text-dim hover:text-fg disabled:pointer-events-none ${node.visible ? "opacity-0 disabled:invisible group-hover:opacity-100 group-focus-within:opacity-100 group-aria-selected:opacity-100 pointer-coarse:opacity-100" : ""}`}
      >
        <Icon name={node.visible ? "eye" : "eyeOff"} className="size-3.5" />
      </button>
    </div>
  );
});

export function LayersPanel() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const selection = useEditorState((s) => s.selection);
  const readOnly = useEditorState((s) => s.readOnly);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const dragged = useRef<string[]>([]);
  const treeRef = useRef<HTMLDivElement>(null);
  if (readOnly && renaming) setRenaming(null);
  const rows = flatten(doc, collapsed);
  const picked = new Map(selection.map((id) => [id, doc.nodes[id]!]));

  const previous = useRef(new Map<string, SceneNode>());
  useEffect(() => {
    // Only a new pick or a move into another frame opens a fold. A deletion can shrink the selection.
    const reveal = selection.filter((id) => previous.current.get(id)?.parentId !== doc.nodes[id]?.parentId);
    const hidden = reveal.flatMap((id) => ancestorsOf(doc, id).map((a) => a.id)).filter((id) => collapsed.has(id));
    if (hidden.length) {
      setCollapsed((c) => new Set([...c].filter((id) => !hidden.includes(id))));
      return; // Scroll once the rows are mounted.
    }
    const last = selection.at(-1);
    const target = last && previous.current.get(last)?.index !== doc.nodes[last]?.index ? last : reveal.at(-1);
    previous.current = picked;
    if (target) treeRef.current?.querySelector(`[data-layer="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selection, doc.nodes, collapsed]);

  const toggleCollapsed = (id: string) => setCollapsed((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set([...c, id])));
  const setProps: Acts["setProps"] = (node, props) => editor.commit([{ type: "set", id: node.id, props }]);

  const focusRow = (id: string | undefined, select = true) => {
    if (!id) return;
    setFocusId(id);
    if (select) editor.select([id]);
    treeRef.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent, id: string) => {
    const i = rows.findIndex((row) => row.node.id === id);
    const row = rows[i];
    if (!row) return;
    const { node } = row;
    const keys: Record<string, () => void> = {
      ArrowDown: () => focusRow(rows[i + 1]?.node.id),
      ArrowUp: () => focusRow(rows[i - 1]?.node.id),
      Home: () => focusRow(rows[0]?.node.id),
      End: () => focusRow(rows.at(-1)?.node.id),
      ArrowRight: () => (isContainer(node) && collapsed.has(node.id) ? toggleCollapsed(node.id) : focusRow(rows[i + 1]?.depth === row.depth + 1 ? rows[i + 1]?.node.id : undefined)),
      ArrowLeft: () => (isContainer(node) && !collapsed.has(node.id) && childrenOf(doc, node.id).length ? toggleCollapsed(node.id) : focusRow(node.parentId ?? undefined)),
      ...(!readOnly && {
        Enter: () => setRenaming(node.id),
        F2: () => setRenaming(node.id),
        Delete: () => deleteSelection(editor),
        Backspace: () => deleteSelection(editor),
        // Once for a key that is held.
        h: () => e.repeat || setProps(node, { visible: !node.visible }),
        l: () => e.repeat || setProps(node, { locked: !node.locked }),
      }),
    };
    const run = !e.metaKey && !e.ctrlKey && !e.altKey ? (keys[e.key] ?? (e.shiftKey ? undefined : keys[shortcutKey(e)])) : undefined;
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };

  const zoneFor = (e: DragEvent, node: SceneNode): DropZone => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientY - r.top) / r.height;
    // Under an open container's row its children begin: a line there would promise a place inside it, not under it.
    const open = !collapsed.has(node.id) && childrenOf(doc, node.id).length > 0;
    if (isContainer(node) && f > 0.25 && (open || f < 0.75)) return "into";
    return f < 0.5 ? "above" : "below";
  };

  const onDrop = (e: DragEvent, target: SceneNode) => {
    e.preventDefault();
    const zone = drop?.zone ?? zoneFor(e, target);
    setDrop(null);
    // Only a layer dragged here moves: text dragged from a field drops nothing.
    const layers = dragged.current;
    dragged.current = [];
    const ids = layers.filter((id) => id !== target.id && !isAncestor(doc, id, target.id));
    if (ids.length === 0) return;
    if (zone === "into") {
      editor.commit(reparentOps(doc, ids, target.id));
      return;
    }
    const siblings = childrenOf(doc, target.parentId).filter((s) => !ids.includes(s.id));
    const at = siblings.findIndex((s) => s.id === target.id);
    editor.commit(reparentOps(doc, ids, target.parentId, zone === "above" ? at + 1 : at));
  };

  const acts = useRef<Acts>(null!);
  acts.current = {
    focused: setFocusId,
    focusRow,
    pick: (e, id) => editor.select(e.shiftKey || e.metaKey || e.ctrlKey ? (picked.has(id) ? selection.filter((s) => s !== id) : [...selection, id]) : [id]),
    rename: setRenaming,
    toggleCollapsed,
    setProps,
    onKeyDown,
    onDragStart: (e, node) => {
      // Text dragged out of the name field starts a drag here too: it moves no layer.
      if (e.target !== e.currentTarget) return void (dragged.current = []);
      dragged.current = picked.has(node.id) ? selection : [node.id];
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", node.name);
    },
    onDragOver: (e, node) => {
      if (readOnly) return;
      e.preventDefault();
      const next = zoneFor(e, node);
      if (drop?.id !== node.id || drop.zone !== next) setDrop({ id: node.id, zone: next });
    },
    onDrop,
    onDragEnd: () => {
      dragged.current = [];
      setDrop(null);
    },
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="flex h-10 shrink-0 items-center border-b border-line px-3 text-[12px] font-semibold">Layers</h2>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-dim">No layers yet</p>
      ) : (
        <div ref={treeRef} role="tree" aria-label="Layers" aria-multiselectable="true" className="min-h-0 flex-1 overflow-y-auto py-1" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
          {rows.map(({ node, depth }, i) => (
            <LayerRow
              key={node.id}
              node={node}
              depth={depth}
              selected={picked.has(node.id)}
              hasChildren={isContainer(node) && childrenOf(doc, node.id).length > 0}
              collapsed={collapsed.has(node.id)}
              tabbable={focusId ? focusId === node.id : i === 0}
              renaming={renaming === node.id}
              zone={!readOnly && drop?.id === node.id ? drop.zone : null}
              readOnly={readOnly}
              acts={acts}
            />
          ))}
        </div>
      )}
    </div>
  );
}
