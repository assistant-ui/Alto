import { useState } from "react";
import { Critter, type CritterName } from "alto-ui/kit";
import "./widget.css";
import "./agents.css";

export type Agent = { name: string; critter: CritterName; state: "working" | "waiting" | "done"; doing: string };
const SAMPLE: Agent[] = [
  { name: "Scout", critter: "orb", state: "working", doing: "Reading 12 sources on heat pumps" },
  { name: "Pip", critter: "pip", state: "waiting", doing: "Can I send the invoice to Ana?" },
  { name: "Mo", critter: "arch", state: "working", doing: "Fixing the login page, 3 files in" },
  { name: "Duo", critter: "duo", state: "done", doing: "Sorted 34 emails, then fell asleep" },
];
const SAID = { working: "Working", waiting: "Needs you", done: "Done" };

/** Up to four of them. Who needs somebody speaks first. */
export default function Agents({ agents = SAMPLE, onOpen }: { agents?: Agent[]; onOpen?: (name: string) => void }) {
  const [on, setOn] = useState(() => Math.max(0, agents.findIndex((a) => a.state === "waiting")));
  const one = agents[on];
  return (
    <div className="widget is-card agents">
      {one && (
        <p key={one.name} aria-live="polite">
          <small>
            {one.name}
            <i data-state={one.state}>{SAID[one.state]}</i>
          </small>
          {one.doing}
        </p>
      )}
      <div>
        {agents.slice(0, 4).map(({ name, critter, state }, i) => (
          <button key={name} type="button" data-state={state} aria-pressed={i === on} aria-label={`${name}: ${SAID[state]}`} onClick={() => (setOn(i), onOpen?.(name))}>
            <Critter name={critter} size={72} asleep={state === "done"} />
          </button>
        ))}
      </div>
    </div>
  );
}
