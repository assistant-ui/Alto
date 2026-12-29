import { DataTable, type AnyIcon } from "alto-ui/kit";
import { AppleMusicLogo, ClaudeIconLogo, CursorIconLogo, DoordashLogo, IcloudLogo, OpenaiLogo, TargetLogo, UberLogo } from "alto-ui/kit/logos";

type Subscription = { id: string; logo: AnyIcon; plan: string; price: number; next?: string; ended?: boolean; kind: string };

const SUBSCRIPTIONS: Subscription[] = [
  { id: "Cursor", logo: CursorIconLogo, plan: "Pro", price: 20, next: "2026-11-19", kind: "Software" },
  { id: "iCloud", logo: IcloudLogo, plan: "Plus", price: 2.99, next: "2026-11-27", kind: "Storage" },
  { id: "ChatGPT", logo: OpenaiLogo, plan: "Plus", price: 20, next: "2026-12-05", kind: "Software" },
  { id: "Uber", logo: UberLogo, plan: "One", price: 9.99, next: "2026-11-09", kind: "Delivery" },
  { id: "Claude", logo: ClaudeIconLogo, plan: "Max", price: 100, next: "2026-11-26", kind: "Software" },
  { id: "Apple Music", logo: AppleMusicLogo, plan: "Family", price: 13, kind: "Music" },
  { id: "DoorDash", logo: DoordashLogo, plan: "DashPass", price: 4.99, next: "2026-12-03", ended: true, kind: "Delivery" },
  { id: "Target", logo: TargetLogo, plan: "Circle 360", price: 10.99, next: "2026-11-30", ended: true, kind: "Shopping" },
];
const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default function Subscriptions() {
  return (
    <DataTable
      label="Subscriptions"
      rows={SUBSCRIPTIONS}
      icon={(row) => row.logo}
      onOpen={() => {}}
      columns={[
        { name: "Name", cell: (row) => row.id, by: (row) => row.id.toLowerCase() },
        { name: "Plan", cell: (row) => row.plan, quiet: true },
        { name: "Price", cell: (row) => `$${row.price.toFixed(2)}`, by: (row) => row.price },
        { name: "Paid", cell: () => "Monthly", quiet: true },
        { name: "Next", cell: (row) => row.next && day(row.next), by: (row) => row.next ?? "9999", faded: (row) => !!row.ended },
        { name: "Kind", cell: (row) => row.kind, by: (row) => row.kind, quiet: true },
      ]}
    />
  );
}
