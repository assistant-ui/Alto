import { ArrowUp02Icon, AudioWave01Icon, FilterHorizontalIcon, Notification01Icon, Search01Icon, SidebarRightIcon, StopIcon } from "@hugeicons/core-free-icons";
import { IconButton } from "alto-ui/kit";
import { useState } from "react";

export default function IconButtons() {
  const [fresh, setFresh] = useState(true);
  const [panel, setPanel] = useState(true);
  const [filters, setFilters] = useState(true);
  return (
    <>
      <IconButton icon={Search01Icon} label="Search" shortcut="mod+f" />
      <IconButton icon={Notification01Icon} label={fresh ? "Notifications, 2 new" : "Notifications"} fresh={fresh} onClick={() => setFresh(!fresh)} />
      <IconButton icon={SidebarRightIcon} label="Details" aria-expanded={panel} data-open={panel || undefined} onClick={() => setPanel(!panel)} />
      <IconButton icon={FilterHorizontalIcon} label="Filters" on={filters} onClick={() => setFilters(!filters)} />
      <span style={{ width: 16 }} />
      <IconButton icon={AudioWave01Icon} label="Speak" className="send" />
      <IconButton icon={ArrowUp02Icon} label="Send" className="send" />
      <IconButton icon={ArrowUp02Icon} label="Send" className="send" disabled />
      <IconButton icon={StopIcon} label="Stop" size={12} className="send is-stop" />
    </>
  );
}
