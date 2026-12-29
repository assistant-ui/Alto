import { useEffect, useRef, useState } from "react";
import { commitFirst, escapes } from "alto-ui/keys";
import { onPageAway } from "alto-ui/on-page-away";
import { FONT_STACKS, LINE_HEIGHT, multiply, worldMatrix } from "../model";
import { useEditor, useEditorState } from "../state/editor";
import { measureText } from "./measure";
import { commitTextEdit, saveTextEdit } from "./tools";

/** In a shared file, how long after the last key what is written is saved, with the text still open. In one on this device at once: as the page goes there is no time for it. */
const PAUSE_MS = 600;

/** A textarea laid exactly over the text node being edited. */
export function TextEditor() {
  const textEdit = useEditorState((s) => s.textEdit);
  if (!textEdit) return null;
  return <TextArea key={textEdit.node.id} />;
}

function TextArea() {
  const editor = useEditor();
  const textEdit = useEditorState((s) => s.textEdit);
  const doc = useEditorState((s) => s.doc);
  const viewport = useEditorState((s) => s.viewport);
  const [value, setValue] = useState(textEdit?.node.content ?? "");
  const written = useRef(value);
  useEffect(() => {
    if (written.current === value) return;
    written.current = value;
    if (!editor.shared) return saveTextEdit(editor, value);
    const timer = setTimeout(() => saveTextEdit(editor, value), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [editor, value]);
  useEffect(() => {
    // Before the page's own last save (app.tsx useAutosave), and what a shared file still sends.
    return onPageAway(() => saveTextEdit(editor, written.current), undefined, true);
  }, [editor]);
  if (!textEdit) return null;
  const { node } = textEdit;
  // A new node isn't in the document yet; add it so its parents' transforms apply.
  const withNode = { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
  const m = multiply([viewport.zoom, 0, 0, viewport.zoom, viewport.x, viewport.y], worldMatrix(withNode, node));
  const size = measureText({ ...node, content: value || " " });
  const fill = node.fills[0];
  return (
    <textarea
      data-canvas-ignore
      aria-label="Text content"
      autoFocus
      spellCheck={false}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => commitTextEdit(editor, value)}
      onKeyDown={(e) => {
        if (escapes(e) || (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !commitFirst(e))) e.currentTarget.blur();
      }}
      className="absolute top-0 left-0 m-0 resize-none overflow-hidden border-0 bg-transparent p-0 whitespace-pre outline-1 outline-mark"
      style={{
        transform: `matrix(${m.join(",")})`,
        transformOrigin: "0 0",
        width: Math.max(size.width, node.width) + node.fontSize,
        height: size.height,
        font: `${node.fontWeight} ${node.fontSize}px/${LINE_HEIGHT} ${FONT_STACKS[node.fontFamily]}`,
        color: fill?.color ?? "#000000",
        opacity: fill?.opacity ?? 1,
        textAlign: node.align,
      }}
    />
  );
}
