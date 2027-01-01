import { useEffect, useRef, useState } from "react";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { onPageAway } from "alto-ui/on-page-away";
import { multiply, transformPoint, translate, worldMatrix } from "../../shared/model/geometry";
import { FONT_STACKS, LINE_HEIGHT } from "../../shared/model/text";
import { useEditor, useEditorState } from "../state/editor";
import { measureText } from "./measure";
import { commitTextEdit, newLayer, saveTextEdit } from "./tools";

/** How long after the last key what is written is saved, with the text still open. */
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
  const field = useRef<HTMLTextAreaElement>(null);
  // Keeps the caret in sight as the window gets shorter (a phone's keyboard) and as the words go past its edge. A browser
  // would scroll the canvas's own box for that, all it shows with it, which the viewport doesn't know of.
  const see = useRef(() => {});
  useEffect(() => {
    const canvas = field.current!.parentElement!;
    const now = () => see.current();
    addEventListener("resize", now);
    canvas.addEventListener("scroll", now);
    return () => {
      removeEventListener("resize", now);
      canvas.removeEventListener("scroll", now);
    };
  }, []);
  useEffect(() => {
    if (written.current === value) return;
    written.current = value;
    // Not as the input comes: the field would be drawn again with the words it had.
    see.current();
    const timer = setTimeout(() => saveTextEdit(editor, value), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [editor, value]);
  useEffect(() => {
    // Before what the file is still sent.
    return onPageAway(() => saveTextEdit(editor, written.current), undefined, true);
  }, [editor]);
  if (!textEdit) return null;
  const node = newLayer(doc, textEdit);
  // A new node isn't in the document yet; add it so its parents' transforms apply.
  const withNode = { ...doc, nodes: { ...doc.nodes, [node.id]: node } };
  // Beside its words the field has `room` for the caret: on the side they aren't aligned to, or half on each, so they don't move as it opens.
  const room = node.fontSize;
  const m = multiply(multiply([viewport.zoom, 0, 0, viewport.zoom, viewport.x, viewport.y], worldMatrix(withNode, node)), translate(-room * { left: 0, center: 0.5, right: 1 }[node.align], 0));
  const size = measureText({ ...node, content: value || " " });
  const fill = node.fills[0];
  see.current = () => {
    const el = field.current;
    if (!el) return;
    const canvas = el.parentElement!;
    canvas.scrollTo(0, 0);
    const lines = el.value.slice(0, el.selectionDirection === "backward" ? el.selectionStart : el.selectionEnd).split("\n");
    const wide = (content: string) => measureText({ ...node, content }).width;
    const spare = Math.max(wide(el.value), node.width) + room - wide(el.value.split("\n")[lines.length - 1]!);
    const x = wide(lines.at(-1)!) + (node.align === "center" ? spare / 2 : node.align === "right" ? spare : 0);
    const high = node.fontSize * LINE_HEIGHT;
    const [a, b] = [transformPoint(m, { x, y: (lines.length - 1) * high }), transformPoint(m, { x, y: lines.length * high })];
    const by = (from: number, to: number, low: number, top: number) => (from < low ? low - from : Math.max(low - from, Math.min(0, top - to)));
    // Clear of the buttons at a phone's foot.
    const [right, down] = [by(Math.min(a.x, b.x), Math.max(a.x, b.x), 16, canvas.clientWidth - 16), by(Math.min(a.y, b.y), Math.max(a.y, b.y), 8, canvas.clientHeight - 56)];
    if (right || down) editor.setViewport({ ...viewport, x: viewport.x + right, y: viewport.y + down });
  };
  return (
    <textarea
      ref={field}
      data-canvas-ignore
      aria-label="Text content"
      autoFocus
      spellCheck={false}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => commitTextEdit(editor, value)}
      onKeyDown={(e) => {
        // The Enter that opened it, still held: all the words are selected, and it would take their place.
        if (e.key === "Enter" && e.repeat && value === textEdit.from && !composing(e)) e.preventDefault();
        // Once the key has moved the caret. Another key, such as Shift, leaves the canvas where the person moved it.
        if (/^(Arrow|Home|End|Page)/.test(e.key)) requestAnimationFrame(() => see.current());
        if (escapes(e) || (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e) && !commitFirst(e))) e.currentTarget.blur();
      }}
      className="absolute top-0 left-0 m-0 resize-none overflow-hidden border-0 bg-transparent p-0 whitespace-pre outline-1 outline-mark"
      style={{
        transform: `matrix(${m.join(",")})`,
        transformOrigin: "0 0",
        width: Math.max(size.width, node.width) + room,
        height: size.height,
        font: `${node.fontWeight} ${node.fontSize}px/${LINE_HEIGHT} ${FONT_STACKS[node.fontFamily]}`,
        color: fill?.color ?? "#000000",
        opacity: fill?.opacity ?? 1,
        textAlign: node.align,
      }}
    />
  );
}
