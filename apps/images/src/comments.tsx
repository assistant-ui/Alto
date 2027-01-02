// Comments on the picture: a pin on the point or the part each is about, with the face of who wrote it. Pressed, it opens
// the thread. A new one is written beside the place it is put on.
import type { CommentEdit } from "alto-ui/lay";
import { CommentFace, CommentField, CommentThread, Pop, commentAuthor, type ThreadComment } from "alto-ui/kit";
import { useEffect, type CSSProperties } from "react";
import { at, MAX_TEXT, type Matrix, type Size, type Thread } from "../shared/picture";

type Who = { name?: string; image?: string };
type Talk = {
  reply: (thread: string, text: string) => void;
  resolve: (thread: string, resolved: boolean) => void;
  react: (thread: string, note: string, emoji: string, on: boolean) => void;
  edit: (thread: string, edit: CommentEdit) => void;
  drop: (thread: string, note: string, saw: string[]) => void;
};
export type Place = { x: number; y: number; w?: number; h?: number };

/** A place as shares of the picture as it shows: its corners, and where its pin stands. */
function shown({ x, y, w = 0, h = 0 }: Place, matrix: Matrix, size: Size) {
  const [x1, y1] = at(matrix, x, y);
  const [x2, y2] = at(matrix, x + w, y + h);
  const [l, t, r, b] = [Math.min(x1, x2) / size.w, Math.min(y1, y2) / size.h, Math.max(x1, x2) / size.w, Math.max(y1, y2) / size.h];
  return { l, t, r, b, part: !!w && !!h };
}
const percent = (n: number) => `${n * 100}%`;

/** The part of the picture a comment is about. */
export function Part({ place, matrix, size, drawn }: { place: Place; matrix: Matrix; size: Size; drawn?: boolean }) {
  const { l, t, r, b, part } = shown(place, matrix, size);
  return part ? <div className="part" data-drawn={drawn || undefined} style={{ left: percent(l), top: percent(t), width: percent(r - l), height: percent(b - t) }} /> : null;
}

/** Beside a pin's popup, which tells of no close when the pin itself goes. */
function Gone({ onGone }: { onGone: () => void }) {
  useEffect(() => onGone, []);
  return null;
}

/** `onOpen`: a thread's popup is opened or closed. `picture`: its version's id. `me`: this person's id. `talk`: for who can write here. */
export function Pins({ picture, threads, onOpen, matrix, size, names, me, talk }: { picture: string; threads: readonly Thread[]; onOpen: (thread: string, open: boolean) => void; matrix: Matrix; size: Size; names: Record<string, Who>; me: string | undefined; talk?: Talk }) {
  return threads.map((thread) => {
    const { l, t, r } = shown(thread, matrix, size);
    // Cropped away with what it is about.
    if (r < 0 || l > 1 || t > 1 || shown(thread, matrix, size).b < 0) return null;
    const comments = thread.notes.map(
      ({ id, by, at, edited, text, reactions }): ThreadComment => ({ id, by: names[by.user] ?? {}, mine: !!me && by.user === me, agent: by.agent, at, edited, text, reactions: reactions.map(({ emoji, users }) => ({ emoji, count: users.length, mine: !!me && users.includes(me) })) }),
    );
    const first = comments[0]!;
    const answers = comments.length - 1;
    return (
      <div key={thread.id} className="spot">
        <div className="pin-at" data-own style={{ left: percent(Math.min(1, r)), top: percent(Math.max(0, t)) } as CSSProperties}>
          <Pop
            label="Comment"
            align="start"
            className="talk-pop"
            onOpenChange={(open) => onOpen(thread.id, open)}
            trigger={
              <button type="button" className="pin" aria-label={`${commentAuthor(first)}: ${first.text}${answers ? `, ${answers} ${answers === 1 ? "reply" : "replies"}` : ""}${thread.resolved ? ", resolved" : ""}`} data-resolved={thread.resolved || undefined}>
                <CommentFace by={first.by} agent={first.agent} />
              </button>
            }
          >
            {(close) => (
              <CommentThread
                keep={`${picture} ${thread.id}`}
                comments={comments}
                resolved={thread.resolved}
                me={(me && names[me]) || {}}
                on="this picture"
                most={MAX_TEXT}
                onReply={talk && ((text) => talk.reply(thread.id, text))}
                onResolve={talk && ((resolved) => (resolved && close(), talk.resolve(thread.id, resolved)))}
                onReact={talk && ((note, emoji) => talk.react(thread.id, note, emoji, !comments.find((one) => one.id === note)?.reactions?.some((one) => one.emoji === emoji && one.mine)))}
                onEdit={talk && ((edit) => talk.edit(thread.id, edit))}
                onRemove={talk && ((note, seen) => (note === first.id && close(), talk.drop(thread.id, note, seen)))}
              />
            )}
          </Pop>
          <Gone onGone={() => onOpen(thread.id, false)} />
        </div>
        <Part place={thread} matrix={matrix} size={size} />
      </div>
    );
  });
}

const WIDTH = 264;
/** A comment before it is sent: its pin, and the field beside it. `x`, `y`: in the stage, which has `room`. `picture`: its version's id, which it is kept by. */
export function NewComment({ picture, x, y, room, me, readOnly, onSend, onCancel }: { picture: string; x: number; y: number; room: Size; me: Who; readOnly: boolean; onSend: (text: string) => void; onCancel: () => void }) {
  const beside = x + 40 + WIDTH < room.w - 8 ? x + 40 : x - WIDTH - 8;
  return (
    <div data-own>
      <div className="pin is-new" style={{ left: x, top: y }}>
        <CommentFace by={me} />
      </div>
      <div className="card new-comment" style={{ width: WIDTH, left: Math.max(8, Math.min(room.w - WIDTH - 8, beside)), top: Math.max(48, Math.min(room.h - 180, y - 40)) }}>
        <CommentField label="Comment" keep={picture} focus most={MAX_TEXT} readOnly={readOnly} onSend={onSend} onCancel={onCancel} />
      </div>
    </div>
  );
}
