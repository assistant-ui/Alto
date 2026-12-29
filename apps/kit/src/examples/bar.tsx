import { Comment01Icon, Copy01Icon, Delete02Icon, Download01Icon, Note01Icon, PanelLeftCloseIcon, PanelLeftOpenIcon, PencilEdit02Icon, PinIcon, Redo02Icon, Settings01Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { AppPill, IconButton, Item, Line, Menu, NamePill, SharePill, Tip, useNarrow } from "alto-ui/kit";
import { LikeButton } from "alto-ui/kit/like-button";
import { useState } from "react";

export default function Bar() {
  const narrow = useNarrow();
  const [listed, setListed] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [side, setSide] = useState<"about" | "people" | "comments" | "settings">();
  const show = (next: typeof side) => setSide(side === next ? undefined : next);
  return (
    <header className="bar">
      <div className="bar-side">
        <AppPill name="Plans" icon="/icon.svg" on={side === "about"} onClick={() => show("about")} />
        <div className="pill">
          <IconButton swap icon={listed ? PanelLeftCloseIcon : PanelLeftOpenIcon} label={listed ? "Hide plans" : "Show plans"} on={listed} onClick={() => setListed(!listed)} />
        </div>
        <Menu label="Plan" trigger={<NamePill icon={Note01Icon} name="Lisbon in May" />}>
          <Item icon={PencilEdit02Icon}>Rename</Item>
          <Item icon={Copy01Icon}>Duplicate</Item>
          <Item icon={Download01Icon}>Download</Item>
          <Line />
          <Item icon={Delete02Icon} danger>Delete</Item>
        </Menu>
        {/* A phone has no room for them beside the name. */}
        {!narrow && (
          <div className="pill">
            <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" />
            <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled />
          </div>
        )}
      </div>
      <div className="bar-side">
        <div className="pill">
          <Tip label={pinned ? "Unpin" : "Pin"}>
            <LikeButton icon={PinIcon} liked={pinned} label={pinned ? "Unpin plan" : "Pin plan"} onChange={setPinned} />
          </Tip>
          <IconButton icon={Comment01Icon} label="Comments" on={side === "comments"} onClick={() => show("comments")} />
          <IconButton icon={Settings01Icon} label="Settings" on={side === "settings"} onClick={() => show("settings")} />
        </div>
        <SharePill people={[{ name: "Ana Sousa" }, { name: "Ben Ito" }, { name: "Bo Lind" }]} on={side === "people"} onPeople={() => show("people")} onShare={() => {}} />
      </div>
    </header>
  );
}
