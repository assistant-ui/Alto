import { Attachment01Icon, Globe02Icon, Image01Icon, LeftToRightListBulletIcon, Note01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { IconButton, Pop, ThreadSummary, type SummarySections } from "alto-ui/kit";
import { GmailLogo } from "alto-ui/kit/logos";

const open = () => {};
const SECTIONS: SummarySections = [
  {
    label: "Outputs",
    items: [
      { label: "Lisbon itinerary", icon: Note01Icon, end: "Doc", onSelect: open },
      { label: "Map of day two", icon: Image01Icon, end: "Image", onSelect: open },
    ],
  },
  {
    label: "Sources",
    items: [
      { label: "Lisbon tram routes and tickets", icon: Globe02Icon, end: "carris.pt", href: "https://www.carris.pt" },
      { label: "Trains from Rossio to Sintra", icon: Globe02Icon, end: "cp.pt", href: "https://www.cp.pt" },
      { label: "flights.pdf", icon: Attachment01Icon, end: "File", onSelect: open },
    ],
  },
  {
    label: "Tools",
    items: [
      { label: "Web search: Sintra day trip", icon: Search01Icon, end: "Done", onSelect: open },
      { label: "Gmail: hotel confirmation", icon: GmailLogo, end: "Done", onSelect: open },
    ],
  },
];

export default function Summary() {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8, width: "min(356px, 100%)" }}>
      <div className="card" style={{ flex: 1, minWidth: 0 }}>
        <ThreadSummary sections={SECTIONS} />
      </div>
      <Pop label="Summary" align="end" className="summary-pop" trigger={<IconButton icon={LeftToRightListBulletIcon} label="Summary" />}>
        <ThreadSummary sections={SECTIONS} />
      </Pop>
    </div>
  );
}
