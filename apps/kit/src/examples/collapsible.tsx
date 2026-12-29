import { Clock01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { Collapsible } from "alto-ui/kit";

const SOURCES = ["Launch plan, section 2", "Board notes from March", "Pricing sheet"];
const STEPS = ["Read the plan", "Compared the prices", "Wrote the summary"];

export default function Sections() {
  return (
    <div style={{ width: "min(280px, 100%)" }}>
      <Collapsible label="Sources" icon={Search01Icon} end={SOURCES.length} open>
        {SOURCES.map((source) => (
          <p key={source}>{source}</p>
        ))}
      </Collapsible>
      <Collapsible label="Steps taken" icon={Clock01Icon} end={STEPS.length}>
        {STEPS.map((step) => (
          <p key={step}>{step}</p>
        ))}
      </Collapsible>
    </div>
  );
}
