import { useState } from "react";
import { Eyes } from "./eyes";
import "./widget.css";
import "./approval.css";

/** `id`: the question's own. Another one is asked anew, in the same words too. */
export default function Approval({ question = "Send the invoice to Ana?", id = question, onAnswer }: { question?: string; id?: string; onAnswer?: (allowed: boolean) => void }) {
  const [said, setSaid] = useState<{ to: string; allowed: boolean }>();
  const answer = said?.to === id ? said.allowed : undefined;
  const say = (allowed: boolean) => (setSaid({ to: id, allowed }), onAnswer?.(allowed));
  return (
    <div className="widget is-card approval">
      <Eyes size={44} mood={answer === undefined ? undefined : answer ? "happy" : "down"} />
      <p key={String(answer)} aria-live="polite">
        {answer === undefined ? question : answer ? "On it." : "Okay, I won't."}
      </p>
      {answer === undefined && (
        <div>
          <button type="button" onClick={() => say(false)}>
            No
          </button>
          <button type="button" onClick={() => say(true)}>
            Yes
          </button>
        </div>
      )}
    </div>
  );
}
