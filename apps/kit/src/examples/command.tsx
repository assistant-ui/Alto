import { Calendar03Icon, Moon02Icon, Note01Icon, PencilEdit02Icon, SidebarLeft01Icon, UserAdd01Icon } from "@hugeicons/core-free-icons";
import { Command } from "alto-ui/kit";
import { useState } from "react";

export default function Palette() {
  const [open, setOpen] = useState(false);
  const [ran, setRan] = useState("Search or run");
  const run = (label: string) => ({ value: label, label, onSelect: () => setRan(label) });
  return (
    <>
      <button type="button" className="outline-btn" onClick={() => setOpen(true)}>
        {ran}
      </button>
      <Command
        open={open}
        onOpenChange={setOpen}
        label="Search commands, settings and trips"
        placeholder="Search commands, settings and trips"
        groups={[
          {
            label: "Actions",
            items: [
              { ...run("New trip"), icon: PencilEdit02Icon, about: "Start with a place and a few days.", action: "Start" },
              { ...run("Invite somebody"), icon: UserAdd01Icon, about: "They can see the plan and change it.", action: "Invite", shortcut: "mod+i" },
              { ...run("Show or hide the sidebar"), icon: SidebarLeft01Icon, about: "More room for the plan.", action: "Do it", shortcut: "mod+b" },
            ],
          },
          { label: "Settings", items: [{ ...run("Dark theme"), icon: Moon02Icon, about: "Until you pick one, it follows your computer.", action: "Turn on", keywords: ["night", "appearance"] }, { ...run("Calendar"), icon: Calendar03Icon, about: "Where your trips show, besides here.", action: "Open in Settings" }] },
          { label: "Trips", items: ["Lisbon in May", "Kyoto in spring", "A long weekend in Oslo", "Home for the holidays"].map((trip) => ({ ...run(trip), icon: Note01Icon, about: "Changed yesterday", action: "Open the trip" })) },
        ]}
      />
    </>
  );
}
