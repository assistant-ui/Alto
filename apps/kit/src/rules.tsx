// The rules that are easiest to get wrong, right and wrong side by side, then all of them: design.md, as agents read it.
import { Cancel01Icon, Layers01Icon, PlayIcon, Route01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cx, Icon, ToastCard } from "alto-ui/kit";
import type { ReactNode } from "react";
import design from "../../../.claude/skills/alto-app/design.md?raw";
import { Doc } from "./doc";

const PAIRS: { rule: string; yes: ReactNode; no: ReactNode }[] = [
  {
    rule: "One main button in sight",
    yes: (
      <>
        <span className="outline-btn">Cancel</span>
        <span className="solid-btn">Create</span>
      </>
    ),
    no: (
      <>
        <span className="solid-btn">Cancel</span>
        <span className="solid-btn">Create</span>
      </>
    ),
  },
  {
    rule: "A button says what it does",
    yes: <span className="solid-btn is-danger">Move to Trash</span>,
    no: <span className="solid-btn is-danger">OK!</span>,
  },
  {
    rule: "An icon alone is one everybody knows",
    yes: (
      <span className="pill">
        <span className="tb">
          <Icon name={PlayIcon} />
          Present
        </span>
      </span>
    ),
    no: (
      <span className="pill">
        <span className="ib">
          <Icon name={Layers01Icon} />
        </span>
        <span className="ib">
          <Icon name={Route01Icon} />
        </span>
      </span>
    ),
  },
  {
    rule: "Group with space, not with boxes",
    yes: (
      <span className="mock">
        <b>Saturday</b>
        <span>Dinner at eight</span>
      </span>
    ),
    no: (
      <span className="mock is-boxed">
        <b>Saturday</b>
        <span>Dinner at eight</span>
      </span>
    ),
  },
  {
    rule: "Color means something",
    yes: (
      <span className="mock">
        <span className="picked">Selected</span>
        <span>Not selected</span>
      </span>
    ),
    no: (
      <span className="mock">
        <span style={{ background: "#ffe3c2", color: "#7a3b00" }}>Dinner</span>
        <span style={{ background: "#d9f5dd", color: "#0b5a1b" }}>Flight</span>
      </span>
    ),
  },
  {
    rule: "Say what went wrong, then what to do",
    yes: <ToastCard toast={{ problem: true, text: "That picture is too large", detail: "Use one under 10 MB" }} />,
    no: <ToastCard toast={{ problem: true, text: "Error 413: upload failed" }} />,
  },
];

export function Rules() {
  return (
    <>
      <ul className="grid is-roomy pairs">
        {PAIRS.map(({ rule, yes, no }) => (
          <li key={rule} className="cell">
            <h3>{rule}</h3>
            {[yes, no].map((what, i) => (
              <div key={i} className={cx("pair", i === 1 && "is-no")}>
                <div className="pair-stage">{what}</div>
                <p>
                  <Icon name={i ? Cancel01Icon : Tick02Icon} />
                  {i ? "Don't" : "Do"}
                </p>
              </div>
            ))}
          </li>
        ))}
      </ul>
      <div className="column">
        <Doc source={design} name="design.md" />
      </div>
    </>
  );
}
