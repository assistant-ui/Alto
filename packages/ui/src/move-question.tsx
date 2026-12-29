import { useRef } from "react";
import { Dialog } from "./kit";
import type { MoveQuestion as Question } from "./move-in";

/** The question before what this browser kept goes into a file (useMoveIn), in a page drawn with the kit. Closed without an answer, it stays here. */
export function MoveQuestion({ question: now }: { question?: Question }) {
  // Its words stay while it closes.
  const last = useRef(now);
  if (now) last.current = now;
  const question = last.current;
  return (
    <Dialog
      open={!!now}
      onOpenChange={(open) => !open && question?.keep.run()}
      title={question?.title ?? ""}
      about={question?.text}
      foot={
        <>
          <button type="button" className="muted-btn" onClick={question?.keep.run}>
            {question?.keep.label}
          </button>
          <button type="button" className="solid-btn" onClick={question?.move.run}>
            {question?.move.label}
          </button>
        </>
      }
    />
  );
}
