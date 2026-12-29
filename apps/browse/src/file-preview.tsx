// What a file is like, at the top of its Info: the file itself, live in its own app, only to see (pane.tsx LiveFile). On the
// colors of its app's icon, as an app's sandbox is (alto-ui/app-info/sandbox).
import { ReloadIcon, SidebarRight01Icon } from "@hugeicons/core-free-icons";
import { AppPicture } from "alto-ui/app-info";
import { Ground, useSeen } from "alto-ui/app-info/sandbox";
import { IconButton } from "alto-ui/kit";
import { useRef, useState } from "react";
import { opensHere, roleOf, type FileEntry } from "./files";
import { Glyph, LiveFile, useBrowse } from "./pane";

/** A file as it is now, at `address` (files.ts seenAt). What draws it is named: a file goes by its app nowhere else in sight. */
export function FilePreview({ entry, address }: { entry: FileEntry; address: string }) {
  const b = useBrowse();
  const { app } = entry.file;
  const [runs, setRuns] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box);
  return (
    <section className="sandbox" aria-label="Preview">
      <Ground icon={app.icon} />
      <div className="sandbox-bar">
        <div className="sandbox-pill sandbox-app">
          <AppPicture app={app} size={18} />
          <span className="sandbox-path">{app.name}</span>
        </div>
        <div className="sandbox-pill">
          {opensHere(b.index!) && <IconButton icon={SidebarRight01Icon} label="Open here" onClick={() => b.openHere(entry)} />}
          <IconButton icon={ReloadIcon} label="Reload" onClick={() => setRuns(runs + 1)} />
        </div>
      </div>
      <div ref={box} className="sandbox-box">
        <div className="sandbox-live">
          <Glyph entry={entry} size={56} />
          {seen && <LiveFile key={runs} address={address} />}
        </div>
      </div>
      {roleOf(entry.file) !== "viewer" && <p className="sandbox-foot">Open it to make changes</p>}
    </section>
  );
}
