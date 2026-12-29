import { ArrowLeft01Icon, Copy01Icon, Delete02Icon, Download01Icon, FavouriteIcon, Share03Icon } from "@hugeicons/core-free-icons";
import { GlassBar, GlassGroup, GlassMenu, IconButton, Item } from "alto-ui/kit";
import { useState } from "react";
import blossom from "./flowers/blossom.jpg";
import blue from "./flowers/blue.jpg";
import hydrangea from "./flowers/hydrangea.jpg";

export default function Album() {
  const [liked, setLiked] = useState(false);
  return (
    <div style={{ position: "relative", width: "min(420px, 100%)", height: 460, overflow: "hidden", borderRadius: 32, boxShadow: "var(--shadow-card)" }}>
      <div tabIndex={0} role="region" aria-label="Pictures" style={{ display: "grid", gap: 6, height: "100%", overflowY: "auto", scrollbarWidth: "none" }}>
        {[hydrangea, blue, blossom].map((picture) => (
          <img key={picture} src={picture} alt="" style={{ width: "100%", height: 300, objectFit: "cover" }} />
        ))}
      </div>
      <GlassBar label="Album" title="Flowers" start={<GlassGroup><IconButton icon={ArrowLeft01Icon} label="Back" size={20} /></GlassGroup>}>
        <GlassGroup>
          <IconButton icon={FavouriteIcon} label="Like" on={liked} size={18} onClick={() => setLiked(!liked)} />
          <IconButton icon={Share03Icon} label="Share" size={18} />
        </GlassGroup>
        <GlassMenu label="More">
          <Item icon={Copy01Icon}>Copy</Item>
          <Item icon={Download01Icon}>Download</Item>
          <Item icon={Delete02Icon} danger>Delete</Item>
        </GlassMenu>
      </GlassBar>
    </div>
  );
}
