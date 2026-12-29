import { Sidebar, SidebarItem } from "alto-ui/kit";
import { Panels } from "alto-ui/kit/panels";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday"];

export default function Layout() {
  return (
    <Panels
      headers={{ left: "Trips", main: "Lisbon", right: "Details", bottom: "Notes" }}
      sizes={{ left: ["160px", "120px", "240px"], right: ["190px", "150px", "280px"], bottom: ["120px", "88px", "60%"] }}
      defaultOpen={{ right: true }}
      left={
        <Sidebar label="Trips">
          <SidebarItem selected>Lisbon</SidebarItem>
          <SidebarItem>Kyoto</SidebarItem>
        </Sidebar>
      }
      right={<p style={{ padding: "4px 12px", color: "var(--ink-2)" }}>Five days, four friends, one flat.</p>}
      bottom={<p style={{ padding: "4px 12px", color: "var(--ink-2)" }}>Ask about the late check in.</p>}
    >
      <ul style={{ padding: "4px 12px" }}>
        {DAYS.map((day) => (
          <li key={day} style={{ height: 32 }}>
            {day}
          </li>
        ))}
      </ul>
    </Panels>
  );
}
