import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ancestorsOf, childrenOf, isAncestor, isContainer } from "../../shared/model/tree";
import type { Doc, SceneNode } from "../../shared/model/types";
import { reparentOps } from "../model/hierarchy-ops";
import { deleteSelection } from "../state/actions";
import { useEditor, useEditorState } from "../state/editor";
import { Icon } from "./icons";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";

interface Row {
  node: SceneNode;
  depth: number;
}

type DropZone = "above" | "below" | "into";

/** Visible rows, topmost layer first (the reverse of drawing order). */
function flatten(doc: Doc, collapsed: ReadonlySet<string>, parentId: string | null = null, depth = 0): Row[] {
  return [...childrenOf(doc, parentId)].reverse().flatMap((node) => [{ node, depth }, ...(collapsed.has(node.id) ? [] : flatten(doc, collapsed, node.id, depth + 1))]);
}

export function LayersPanel() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.doc);
  const selection = useEditorState((s) => s.selection);
  const readOnly = useEditorState((s) => s.readOnly);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The name its field began with: left as it was, it puts nothing over a name somebody gave meanwhile. */
  const began = useRef("");
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const dragged = useRef<string[]>([]);
  const treeRef = useRef<HTMLDivElement>(null);
  if (readOnly && renaming) setRenaming(null);
  const rows = flatten(doc, collapsed);

  // Reveal layers selected on the canvas. Runs on selection changes only, so collapsing by hand sticks.
  useEffect(() => {
    const hidden = selection.flatMap((id) => ancestorsOf(doc, id).map((a) => a.id)).filter((id) => collapsed.has(id));
    if (hidden.length) setCollapsed((c) => new Set([...c].filter((id) => !hidden.includes(id))));
    const last = selection.at(-1);
    if (last) treeRef.current?.querySelector(`[data-layer="${CSS.escape(last)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selection]);

  const toggleCollapsed = (id: string) => setCollapsed((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set([...c, id])));
  const setProps = (node: SceneNode, props: Partial<Pick<SceneNode, "visible" | "locked" | "name">>) => editor.commit([{ type: "set", id: node.id, props }]);

  const focusRow = (id: string | undefined, select = true) => {
    if (!id) return;
    setFocusId(id);
    if (select) editor.select([id]);
    treeRef.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent, row: Row, i: number) => {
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
        h: () => setProps(node, { visible: !node.visible }),
        l: () => setProps(node, { locked: !node.locked }),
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
    if (isContainer(node) && f > 0.25 && f < 0.75) return "into";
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="flex h-10 shrink-0 items-center border-b border-line px-3 text-[12px] font-semibold">Layers</h2>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-dim">No layers yet</p>
      ) : (
        <div ref={treeRef} role="tree" aria-label="Layers" aria-multiselectable="true" className="min-h-0 flex-1 overflow-y-auto py-1" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
          {rows.map((row, i) => {
            const { node, depth } = row;
            const selected = selection.includes(node.id);
            const hasChildren = isContainer(node) && childrenOf(doc, node.id).length > 0;
            const tabbable = focusId ? focusId === node.id : i === 0;
            const zone = !readOnly && drop?.id === node.id ? drop.zone : null;
            return (
              <div
                key={node.id}
                data-layer={node.id}
                role="treeitem"
                aria-level={depth + 1}
                aria-selected={selected}
                aria-expanded={hasChildren ? !collapsed.has(node.id) : undefined}
                aria-keyshortcuts={readOnly ? undefined : "Enter H L Delete"}
                tabIndex={tabbable ? 0 : -1}
                draggable={!readOnly && renaming !== node.id}
                onFocus={() => setFocusId(node.id)}
                onClick={(e) => editor.select(e.shiftKey || e.metaKey || e.ctrlKey ? (selected ? selection.filter((id) => id !== node.id) : [...selection, node.id]) : [node.id])}
                onDoubleClick={() => !readOnly && setRenaming(node.id)}
                onKeyDown={(e) => e.target === e.currentTarget && onKeyDown(e, row, i)}
                onDragStart={(e) => {
                  // Text dragged out of the name field starts a drag here too: it moves no layer.
                  if (e.target !== e.currentTarget) return void (dragged.current = []);
                  dragged.current = selected ? selection : [node.id];
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", node.name);
                }}
                onDragOver={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  const next = zoneFor(e, node);
                  if (drop?.id !== node.id || drop.zone !== next) setDrop({ id: node.id, zone: next });
                }}
                onDrop={(e) => onDrop(e, node)}
                onDragEnd={() => {
                  dragged.current = [];
                  setDrop(null);
                }}
                className={`group relative flex h-7 cursor-default items-center gap-1 pr-1 text-[12px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mark ${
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
                    aria-label={collapsed.has(node.id) ? `Expand ${node.name}` : `Collapse ${node.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapsed(node.id);
                    }}
                    className="flex size-4 items-center justify-center text-dim hover:text-fg"
                  >
                    <Icon name="chevron" className={`size-3 transition-transform ${collapsed.has(node.id) ? "" : "rotate-90"}`} />
                  </button>
                ) : (
                  <span className="size-4 shrink-0" />
                )}
                <Icon name={node.type} className="size-3.5 text-dim" />
                {renaming === node.id ? (
                  <input
                    autoFocus
                    aria-label="Layer name"
                    defaultValue={node.name}
                    onFocus={(e) => {
                      began.current = e.currentTarget.value;
                      e.currentTarget.select();
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      setRenaming(null);
                      const name = e.currentTarget.value.trim();
                      if (name && e.currentTarget.value !== began.current && name !== node.name) setProps(node, { name });
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      // The row takes the focus back, which ends the field: on the page, the next arrow would move the layer.
                      if (e.key === "Enter" && !composing(e) && !commitFirst(e)) focusRow(node.id, false);
                      if (escapes(e)) {
                        e.currentTarget.value = began.current;
                        focusRow(node.id, false);
                      }
                    }}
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
                    setProps(node, { locked: !node.locked });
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
                    setProps(node, { visible: !node.visible });
                  }}
                  className={`flex size-6 pointer-coarse:size-7 items-center justify-center rounded-sm text-dim hover:text-fg disabled:pointer-events-none ${node.visible ? "opacity-0 disabled:invisible group-hover:opacity-100 group-focus-within:opacity-100 group-aria-selected:opacity-100 pointer-coarse:opacity-100" : ""}`}
                >
                  <Icon name={node.visible ? "eye" : "eyeOff"} className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
