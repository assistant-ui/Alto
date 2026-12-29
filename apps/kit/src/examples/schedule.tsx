import { Add01Icon, CallIcon, Menu02Icon } from "@hugeicons/core-free-icons";
import { AskBar, Bubbles, Critter, IconButton, Layers, Schedule } from "alto-ui/kit";
import { useEffect, useState } from "react";

const TALK = [
  { id: "1", text: "Northstar overlaps Ana's handoff. Ben's free. Should I ask him to cover?" },
  { id: "2", mine: true, text: "Yes, please!" },
  { id: "3", text: "Ben's in. Invite updated. Ana knows." },
];

export default function Studio() {
  const [talk, setTalk] = useState(TALK);
  const waiting = talk.at(-1)!.mine;
  useEffect(() => {
    if (!waiting) return;
    const answer = setTimeout(() => setTalk((now) => [...now, { id: String(now.length + 1), text: "On it." }]), 1800);
    return () => clearTimeout(answer);
  }, [waiting]);
  return (
    <Layers
      front={
        <div style={{ display: "grid", gap: 20, padding: 14, borderRadius: 32, background: "var(--surface)" }}>
          <header style={{ display: "flex", alignItems: "start", justifyContent: "space-between" }}>
            <IconButton icon={Menu02Icon} label="Menu" />
            <span style={{ display: "grid", justifyItems: "center" }}>
              <Critter name="orb" color="#f08a9b" size={56} />
              Iggy
            </span>
            <IconButton icon={CallIcon} label="Call Iggy" />
          </header>
          <Bubbles label="Iggy" color="#c93a7e" messages={talk} typing={waiting} />
          <AskBar label="Message" add={<IconButton icon={Add01Icon} label="Add" />} onSend={(text) => setTalk([...talk, { id: String(talk.length + 1), mine: true, text }])} onSpeak={() => {}} />
        </div>
      }
    >
      <Schedule
        title="Design studio schedule"
        day="Thursday"
        times={["9–10 AM", "10–11 AM", "11–12 AM"]}
        people={[
          { name: "Ana", items: [{ at: 0, title: "Design prep" }, { at: 1, title: "Juniper", about: "Handoff", color: "#6d3fd4" }] },
          { name: "Ben", items: [{ at: 1, title: "Northstar", about: "App review", state: "Confirmed", color: "#c93a7e" }] },
          { name: "Bo", items: [{ at: 0, span: 2, title: "Fieldwork", about: "Interviews", color: "#1d7ff2" }] },
        ]}
      />
    </Layers>
  );
}
