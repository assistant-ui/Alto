import { Clock01Icon, Notification01Icon, Settings01Icon } from "@hugeicons/core-free-icons";
import { IconButton, Tip } from "alto-ui/kit";

export default function Tooltip() {
  return (
    <>
      <IconButton icon={Clock01Icon} label="Activity" shortcut="alt+mod+u" />
      <IconButton icon={Notification01Icon} label="Notifications" />
      <IconButton icon={Settings01Icon} label="Settings" shortcut="mod+," side="top" />
      <Tip label="Everyone with the link can open it">
        <button type="button" className="outline-btn">Copy link</button>
      </Tip>
    </>
  );
}
