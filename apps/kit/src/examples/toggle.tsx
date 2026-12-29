import { PinIcon, StarIcon, TextBoldIcon, TextItalicIcon, TextUnderlineIcon } from "@hugeicons/core-free-icons";
import { Separator, Toggle, ToggleGroup } from "alto-ui/kit";
import { useState } from "react";

export default function Toggles() {
  const [pinned, setPinned] = useState(true);
  const [starred, setStarred] = useState(false);
  const [format, setFormat] = useState(["bold"]);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 8 }}>
      <Toggle icon={PinIcon} on={pinned} onChange={setPinned}>
        Pin
      </Toggle>
      <Toggle icon={StarIcon} label="Star" on={starred} onChange={setStarred} />
      <Separator vertical />
      <ToggleGroup label="Format" multiple value={format} onChange={setFormat}>
        <Toggle value="bold" icon={TextBoldIcon} label="Bold" />
        <Toggle value="italic" icon={TextItalicIcon} label="Italic" />
        <Toggle value="underline" icon={TextUnderlineIcon} label="Underline" />
      </ToggleGroup>
    </div>
  );
}
