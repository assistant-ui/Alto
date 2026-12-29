import type { FolderLook } from "alto-ui/folder";
import { LookFields, LookPicture } from "alto-ui/kit/folder-look";
import { useState } from "react";

export default function Folder() {
  const [look, setLook] = useState<FolderLook>({ color: "", icon: "travel" });
  return (
    <div style={{ display: "grid", gap: 14, width: "min(296px, 100%)" }}>
      <LookPicture look={look} />
      <LookFields look={look} onChange={setLook} />
    </div>
  );
}
