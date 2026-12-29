import { ComputerTerminal01Icon, File01Icon, SentIcon } from "@hugeicons/core-free-icons";
import { PageCard } from "alto-ui/kit";

const MADE = [
  { name: "Landing page", when: "1h ago", icon: ComputerTerminal01Icon, about: "A site for the spring launch" },
  { name: "Research agent", when: "5h ago", icon: SentIcon, about: "Reads the web and writes it up" },
  { name: "Code assistant", when: "2d ago", icon: ComputerTerminal01Icon, about: "A workspace that starts in the terminal" },
  { name: "Meeting notes", when: "2d ago", icon: File01Icon, about: "Strategy and ideas for the roadmap" },
  { name: "Prompt library", when: "2d ago", icon: File01Icon, about: "Prompts to use again" },
];

export default function Artifacts() {
  return (
    <div style={{ width: "min(640px, 100%)" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <h2 style={{ fontSize: 18, fontWeight: 400 }}>Artifacts</h2>
        <button type="button" className="solid-btn">New artifact</button>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))", gap: "28px 20px" }}>
        {MADE.map((one) => (
          <PageCard key={one.name} {...one} onClick={() => {}} />
        ))}
      </div>
    </div>
  );
}
