// Files as cards, as a new tab's page has the ones used last (shell/tabs/new-tab-pane.tsx): the file itself, live and only to
// see, as a sheet of paper that comes up on its app's colors, over its name and when it was used. The file runs once its
// card is in sight; until then, and where it can't be shown, the sheet has its app's icon.
import { useEffect, useRef, useState } from "react";
import type { HomeFile } from "../listing/entries";
import { AppIcon } from "../../components/app-icon";
import { FileName, extOf } from "../../components/file-name";
import { LiveFile } from "../../shell/sidebar/row-picture";

/** How long the cards are there before a file runs: a page that is only passed through runs none. */
const REST_MS = 250;
/** How large a file is drawn on its sheet, of its own size. */
const SCALE = 0.22;

const DAY = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const YEAR = new Intl.DateTimeFormat("en", { month: "short", year: "numeric" });
/** The day it was used, in the little room beside a name. */
function dayOf(ms: number): string {
  const at = new Date(ms);
  const today = new Date();
  if (at.toDateString() === today.toDateString()) return "Today";
  return (at.getFullYear() === today.getFullYear() ? DAY : YEAR).format(at);
}

/** `used`: when it was used, 0 where that isn't known. `live`: the page they are on is in front, so their files may run. */
export const FileCards = ({ files, live, onOpen }: { files: { file: HomeFile; used: number }[]; live: boolean; onOpen: (file: HomeFile) => void }) => (
  <ul className="list-none m-0 p-0 grid grid-cols-2 @min-[480px]:grid-cols-3 gap-3">
    {files.map(({ file, used }) => (
      <FileCard key={file.key} file={file} used={used} live={live} onOpen={() => onOpen(file)} />
    ))}
  </ul>
);

function FileCard({ file, used, live, onOpen }: { file: HomeFile; used: number; live: boolean; onOpen: () => void }) {
  const card = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!live) return setSeen(false);
    let look: IntersectionObserver | undefined;
    const rest = setTimeout(() => {
      look = new IntersectionObserver((told) => {
        if (!told.some((at) => at.isIntersecting)) return;
        look!.disconnect();
        setSeen(true);
      }, { threshold: 0.3 });
      look.observe(card.current!);
    }, REST_MS);
    return () => {
      clearTimeout(rest);
      look?.disconnect();
    };
  }, [live]);
  return (
    <li ref={card} className="group relative min-w-0 flex flex-col overflow-hidden rounded-[16px] bg-popover [box-shadow:0_0_0_1px_var(--tile-edge)]">
      <div className="relative aspect-[2/1] overflow-hidden bg-muted pointer-events-none select-none" aria-hidden inert>
        {file.app.icon && <img className="absolute inset-0 size-full object-cover scale-200 blur-2xl opacity-35" src={file.app.icon} alt="" draggable={false} />}
        <div className="absolute inset-x-[12%] top-[20%] -bottom-2 overflow-hidden rounded-t-[8px] bg-popover [box-shadow:0_0_0_1px_var(--tile-edge),0_2px_8px_#0000000f] motion-safe:[transition:translate_200ms_var(--kit-ease)] group-hover:-translate-y-1 group-focus-within:-translate-y-1">
          <div className="absolute inset-0 grid place-items-center [--icon:32px]">
            <AppIcon name={file.app.name} icon={file.app.icon} appKey={file.app.key} />
          </div>
          {seen && <LiveFile file={file} scale={SCALE} />}
        </div>
      </div>
      {/* The button is its words, and its press the whole card's. */}
      <button
        type="button"
        className="w-full h-9 flex items-center gap-2 py-0 px-3 border-0 rounded-none bg-popover text-ink text-ui leading-ui [font-family:inherit] font-normal text-start outline-none [box-shadow:0_-1px_var(--tile-edge)] [transition:background-color_120ms_ease-out] group-hover:bg-kit-hover focus-visible:bg-kit-hover active:bg-kit-press after:content-[''] after:absolute after:inset-0"
        onClick={onOpen}
      >
        <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          <FileName name={file.title} ext={extOf(file)} />
        </span>
        {used > 0 && <span className="flex-none text-caption leading-caption text-(color:--kit-ink-3)">{dayOf(used)}</span>}
      </button>
    </li>
  );
}
