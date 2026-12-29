// The right panel: Info, and beside it the files the person opened there, each in a tab of its own. Such a file is the file
// itself, in its own app and to use, as in a tab of Alto's; the shell runs it over this page (pane.tsx LiveFile).
import { Add01Icon, ArrowUpRight01Icon, SidebarRight01Icon } from "@hugeicons/core-free-icons";
import { IconButton, Item, Menu, Skeleton, TabStrip } from "alto-ui/kit";
import { entryOf, opensHere, type FileEntry } from "./files";
import { Glyph, Info, LiveFile, useBrowse } from "./pane";

/** Info's tab, which the page knows as "". */
const INFO = "info";
/** How many files stay running, the ones shown last. The shell runs four over a page, and Info shows one. */
const RUNNING = 3;

/** The panel's header: its tabs, and what adds one. */
export function SideTabs() {
  const b = useBrowse();
  // An older shell opens no file here.
  if (b.index && !opensHere(b.index)) return <span>Info</span>;
  const file = b.picked?.kind === "file" ? b.picked : undefined;
  // By its name now, and by the one it had when it is listed no more.
  const tabs = b.tabs.map((tab) => (b.index && entryOf(b.index, tab.id)) ?? tab);
  return (
    <TabStrip
      label="Info and open files"
      tabs={[{ id: INFO, label: "Info", fixed: true }, ...tabs.map((entry) => ({ id: entry.id, label: entry.name, media: <Glyph entry={entry} size={16} /> })), ...b.coming.map((id) => ({ id, label: "File", waiting: true }))]}
      value={b.shown[0] || INFO}
      onChange={(id) => b.showTab(id === INFO ? "" : id)}
      onClose={b.closeTab}
      add={
        <Menu label="Add a tab" width={200} disabled={!file} trigger={<IconButton icon={Add01Icon} side="left" label={file ? "Add a tab" : "Select a file to open it here"} />}>
          {file && <AddItems file={file} />}
        </Menu>
      }
    />
  );
}

function AddItems({ file }: { file: FileEntry }) {
  const b = useBrowse();
  return (
    <>
      <Item icon={SidebarRight01Icon} onSelect={() => b.openHere(file)}>Open here</Item>
      <Item icon={ArrowUpRight01Icon} onSelect={() => b.open(file)}>Open in {file.file.app.name}</Item>
    </>
  );
}

/** What the tab shown has in it. A file shown before keeps running out of sight, so it is as the person left it. */
export function Side() {
  const b = useBrowse();
  const running = b.shown.filter(Boolean).slice(0, RUNNING);
  return (
    <div className="side">
      {!b.shown[0] && <Info />}
      {b.coming.includes(b.shown[0]!) && (
        <div className="side-file">
          <Skeleton width={72} height={72} radius={16} />
        </div>
      )}
      {b.tabs.map(
        (tab) =>
          running.includes(tab.id) && (
            <div key={tab.id} className="side-file" role="tabpanel" aria-label={tab.name} hidden={tab.id !== b.shown[0]}>
              <Glyph entry={tab} size={72} />
              <LiveFile address={`use:${tab.file.key}`} away={tab.id !== b.shown[0]} />
            </div>
          ),
      )}
    </div>
  );
}
