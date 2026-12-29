import { useState } from "react";
import { PinIcon } from "@hugeicons/core-free-icons";
import { LikeButton, LikeIcon } from "alto-ui/kit/like-button";
import { MenuItem } from "./menu";
import { Tooltip } from "./tooltip";

/** Pin: the kit's LikeButton with a pin, on a ground of its own, as it stands over a file's picture. */
export const PinButton = ({ pinned, name, onChange, className }: { pinned: boolean; name: string; onChange: (pinned: boolean) => void; className?: string }) => (
  <Tooltip trigger={<LikeButton disc icon={PinIcon} liked={pinned} label={`${pinned ? "Unpin" : "Pin"} ${name}`} className={className} onChange={onChange} />} side="bottom">
    {pinned ? "Unpin" : "Pin"}
  </Tooltip>
);

/** Pin in a menu, as that button: the pin fills with a pop and a burst, and the menu stays, so it is seen, unless what it is the menu of moves or goes with the pin, as a row of the sidebar does. `to`: where it is pinned, where that isn't the sidebar. */
export function PinItem({ pinned, onChange, to }: { pinned: boolean; onChange: (pinned: boolean) => void; to?: string }) {
  const [pops, setPops] = useState(0);
  return (
    <MenuItem
      keepOpen
      media={<LikeIcon key={pops} icon={PinIcon} on={pinned} pops={pops} />}
      onClick={() => {
        if (!pinned) setPops(pops + 1);
        onChange(!pinned);
      }}
    >
      {pinned ? "Unpin" : "Pin"}
      {to && ` ${pinned ? "from" : "to"} ${to}`}
    </MenuItem>
  );
}
