import { Add01Icon, Calendar03Icon, Delete02Icon, Edit02Icon, Folder01Icon, Logout03Icon, MoreHorizontalIcon, PencilEdit02Icon, Search01Icon, Settings01Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { IconButton, Item, Menu, Sidebar, SidebarAccount, SidebarGroup, SidebarItem, SidebarSection } from "alto-ui/kit";
import { useState } from "react";

export default function Trips() {
  const [at, setAt] = useState("Lisbon in four days");
  const row = (name: string) => (
    <SidebarItem
      key={name}
      selected={at === name}
      onClick={() => setAt(name)}
      end={
        <Menu label={name} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
          <Item icon={Edit02Icon} onSelect={() => {}}>Rename</Item>
          <Item icon={Delete02Icon} onSelect={() => {}}>Remove</Item>
        </Menu>
      }
    >
      {name}
    </SidebarItem>
  );
  const page = { onClick: () => {} };
  return (
    <div className="card" style={{ width: 272, height: 520, padding: 0 }}>
      <Sidebar
        label="Trips"
        name="Trips"
        end={<IconButton icon={Search01Icon} label="Search" shortcut="⌘K" />}
        nav={
          <>
            <SidebarItem icon={Add01Icon} {...page}>New trip</SidebarItem>
            <SidebarItem icon={SparklesIcon} badge="Beta" {...page}>Ideas</SidebarItem>
            <SidebarItem icon={Folder01Icon} {...page}>Bookings</SidebarItem>
            <SidebarItem icon={Calendar03Icon} note={3} {...page}>Calendar</SidebarItem>
          </>
        }
        foot={
          <Menu label="Account" side="top" width="trigger" trigger={<SidebarAccount name="Ana Reis" detail="ana@example.com" />}>
            <Item icon={Settings01Icon} onSelect={() => {}}>Settings</Item>
            <Item icon={Logout03Icon} onSelect={() => {}}>Sign out</Item>
          </Menu>
        }
      >
        <SidebarSection label="Pinned">{row("Lisbon in four days")}</SidebarSection>
        <SidebarSection label="Recents" end={<IconButton icon={PencilEdit02Icon} label="New trip" />}>
          <SidebarGroup label="Today">
            {row("Kyoto in spring")}
            {row("A long weekend in Oslo with the whole family")}
          </SidebarGroup>
          <SidebarGroup label="Yesterday">
            {row("Oaxaca")}
            {row("Home for the holidays")}
          </SidebarGroup>
        </SidebarSection>
      </Sidebar>
    </div>
  );
}
