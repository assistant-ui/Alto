// One sticky on the board: its words, typed into where it is; at its head a handle that moves it by a drag or the
// arrow keys; and at its foot its color menu and Remove button.
import { ColorsIcon, Delete02Icon, DragDropHorizontalIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Menu } from "alto-ui/kit";
import { useSharedDraft, type Kept } from "alto-ui/shared-draft";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { COLORS, MAX_CHARS, place, type Color, type Note, type Position } from "../shared/board";

/** Characters as the board counts them: an emoji is one. */
const count = (text: string) => [...text].length;

const NAMES: Record<Color, string> = { yellow: "Yellow", pink: "Pink", blue: "Blue", green: "Green", purple: "Purple", gray: "Gray" };

/**
 * One sticky: its words, typed into where it is; at its head a handle that moves it, by a drag or the arrow keys; and
 * at its foot its color and Remove. The handle and the foot show under the pointer or the caret. `placed`: it stands
 * where it was put, and can be moved; in a list it does neither.
 */
export function Sticky({ note, current, canEdit, placed, focus, onWrite, onFull, onPaint, onMove, onRemove }: {
  note: Note;
  current: () => Note;
  canEdit: boolean;
  placed: boolean;
  focus: boolean;
  onWrite: (text: string, from: string) => Promise<Kept>;
  /** What came doesn't fit on it any more and didn't go in: typed, or `pasted`. */
  onFull: (pasted: boolean) => void;
  onPaint: (color: Color) => void;
  onMove: (x: number, y: number, from: Position) => Promise<boolean>;
  onRemove: () => void;
}) {
  const draft = useSharedDraft(note.text, onWrite);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    box.current?.focus();
    box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
  }, [focus]);
  // The field's own maxLength would keep the start of a long paste, and leave the rest out without a word.
  const full = useRef(onFull);
  full.current = onFull;
  useEffect(() => {
    const el = box.current!;
    const before = (e: InputEvent) => {
      const text = (e.data ?? e.dataTransfer?.getData("text/plain") ?? (/^insert(LineBreak|Paragraph)$/.test(e.inputType) ? "\n" : "")).replace(/\r\n?/g, "\n");
      // maxLength counts an emoji as two: it gets the room that those here and those coming take.
      el.maxLength = MAX_CHARS + el.value.length - count(el.value) + text.length - count(text);
      if (!e.inputType.startsWith("insert") || count(el.value) - count(el.value.slice(el.selectionStart, el.selectionEnd)) + count(text) <= MAX_CHARS) return;
      // A word being composed can't be stopped: the field takes what fits of it.
      e.preventDefault();
      full.current(/Paste|Drop|Yank/.test(e.inputType));
    };
    el.addEventListener("beforeinput", before);
    return () => el.removeEventListener("beforeinput", before);
  }, []);
  /** Where it is while it is in hand, and after until the board has it there. */
  const [held, setHeld] = useState<{ x: number; y: number; dragging: boolean }>();
  useEffect(() => {
    if (held && !held.dragging && held.x === note.x && held.y === note.y) setHeld(undefined);
  }, [held, note.x, note.y]);
  const at = held ?? note;
  /** Ends a drag without a drop. A handle taken away in the middle (view only now, a list, the sticky removed) gets no pointerup. */
  const letGo = useRef<() => void>(undefined);
  useEffect(() => (canEdit && placed ? () => letGo.current?.() : undefined), [canEdit, placed]);

  /** Lets it go at `to`: it stays there, unless the board refuses. */
  const drop = (to: Position, { x, y }: Position) => {
    if (to.x === x && to.y === y) return setHeld(undefined);
    setHeld({ ...to, dragging: false });
    void onMove(to.x, to.y, { x, y }).then(() => {
      // A queued move can be refused after the page has let go. The board shows what still waits.
      setHeld((held) => (held && !held.dragging && held.x === to.x && held.y === to.y ? undefined : held));
    });
  };
  function grab(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    letGo.current?.();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const sheet = handle.parentElement!;
    const ground = sheet.parentElement!;
    const page = ground.parentElement!;
    // Measured on the board, not in the window: the board can scroll under a sticky in hand.
    const origin = current();
    const pointer = { x: e.clientX, y: e.clientY };
    const from = ground.getBoundingClientRect();
    const start = { x: at.x - pointer.x + from.left, y: at.y - pointer.y + from.top };
    let to = { x: at.x, y: at.y };
    const follow = () => {
      const box = ground.getBoundingClientRect();
      to = place(start.x + pointer.x - box.left, start.y + pointer.y - box.top);
      // The ground it made by going past the edge stays till it is let go: shrinking, it would scroll, and carry it along.
      ground.style.width = `${Math.max(box.width, to.x + sheet.offsetWidth)}px`;
      ground.style.height = `${Math.max(box.height, to.y + sheet.offsetHeight)}px`;
      setHeld({ ...to, dragging: true });
    };
    const move = (ev: globalThis.PointerEvent) => {
      pointer.x = ev.clientX;
      pointer.y = ev.clientY;
      follow();
    };
    const off = (letGo.current = () => {
      letGo.current = undefined;
      page.removeEventListener("scroll", follow);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      ground.style.width = ground.style.height = "";
      setHeld(undefined);
    });
    const end = () => {
      off();
      drop(to, origin);
    };
    page.addEventListener("scroll", follow);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  /** The arrow keys move it a step, a long one with Shift. */
  function nudge(e: KeyboardEvent) {
    const step = e.shiftKey ? 64 : 16;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by) return;
    e.preventDefault();
    const origin = current();
    drop(place(origin.x + by[0]!, origin.y + by[1]!), origin);
  }

  return (
    <li className={held?.dragging ? "sticky is-held" : "sticky"} data-color={note.color} style={placed ? { left: at.x, top: at.y } : undefined}>
      {canEdit && placed && (
        <button type="button" className="sticky-handle" aria-label="Move" onPointerDown={grab} onKeyDown={nudge}>
          <Icon name={DragDropHorizontalIcon} />
        </button>
      )}
      <textarea ref={box} aria-label="Sticky" placeholder={canEdit ? "Write something" : ""} readOnly={!canEdit} {...draft} />
      {canEdit && (
        <div className="pill sticky-tools">
          <Menu label="Color" align="end" side="top" width={160} trigger={<IconButton icon={ColorsIcon} label="Color" />}>
            {COLORS.map((c) => (
              <Item key={c} media={<span className="sticky-dot" data-color={c} />} checked={c === note.color} onSelect={() => onPaint(c)}>
                {NAMES[c]}
              </Item>
            ))}
          </Menu>
          <IconButton icon={Delete02Icon} label="Remove" onClick={onRemove} />
        </div>
      )}
    </li>
  );
}
