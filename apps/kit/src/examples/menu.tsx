import { Copy01Icon, Delete02Icon, Edit02Icon, SortByDown02Icon } from "@hugeicons/core-free-icons";
import { Icon, Item, Line, Menu, Sub } from "alto-ui/kit";
import { useState } from "react";

export default function MenuExample() {
  const [by, setBy] = useState("Name");
  return (
    <Menu
      label="Plan"
      width={220}
      trigger={
        <button type="button" className="pill is-words">
          Plan
          <Icon name="chevron-down" />
        </button>
      }
    >
      <Item icon={Edit02Icon}>Rename</Item>
      <Item icon={Copy01Icon} shortcut="mod+d">Duplicate</Item>
      <Sub icon={SortByDown02Icon} label="Sort by" width={160}>
        {["Name", "Date"].map((name) => (
          <Item key={name} checked={by === name} onSelect={() => setBy(name)}>
            {name}
          </Item>
        ))}
      </Sub>
      <Line />
      <Item icon={Delete02Icon} danger>Move to Trash</Item>
    </Menu>
  );
}
