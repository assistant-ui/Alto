// The right side of Search (quick-open.tsx), as Agentbase's: the row the pointer or the keys are on. What there is to see of is a
// card with its name under it: a file itself, live and only to see, a guide's page, an app's picture from Explore. A place or a
// setting is its icon, its name and its line, in the middle. What Enter does is at the foot.
import { useEffect, useState } from "react";
import { FileName } from "../../components/file-name";
import { picture } from "../../../explore/picture";
import { HitIcon, isOurs, type Hit } from "./results";
import { LiveFile, PagePicture } from "../sidebar/row-picture";

/** How long a row is the one before its page is drawn or its file runs: one passed by isn't. */
const REST_MS = 200;
/** How large a file is drawn, of its own size. */
const FILE_SCALE = 0.5;

/** `hit`'s: another's is another of these (its key), so nothing of the last one stays. */
export function FoundPreview({ hit }: { hit: Hit }) {
  const [rested, setRested] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setRested(true), REST_MS);
    return () => clearTimeout(timer);
  }, []);
  const { shows, icon } = hit;
  const shot = shows && "app" in shows ? picture(shows.app) : undefined;
  const file = shows && "file" in shows ? shows.file : undefined;
  const page = shows && "page" in shows ? shows.page : undefined;
  const name = (
    <p className="m-0 text-ink text-body leading-body [overflow-wrap:anywhere]">
      <FileName name={hit.name} ext={hit.ext} ours={isOurs(hit)} />
    </p>
  );
  const about = <p className="m-0 text-kit-ink-2 text-ui leading-5 text-pretty">{hit.meta}</p>;
  // An app's own icon is bare; one of Alto's stands on a tile.
  const still = <span className={`grid place-items-center size-10 [--icon:40px] text-kit-ink-2 ${typeof icon === "string" ? "command-tile mb-0! [&_svg]:size-4" : ""}`}><HitIcon icon={icon} /></span>;
  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col items-center overflow-y-auto p-5 *:my-auto">
        {shot || file || page ? (
          <div className={`flex flex-col gap-2 ${file ? "w-56" : "w-80"} max-w-full`}>
            <div className={`relative w-full overflow-hidden rounded-[16px] bg-background [box-shadow:0_0_0_1px_var(--tile-edge)] pointer-events-none select-none ${file ? "aspect-[4/5]" : "aspect-[8/5]"}`} aria-hidden inert>
              {shot ? <img className="block size-full object-cover" src={shot} alt="" width={800} height={500} /> : page ? <PagePicture at={page} icon={still} on={rested} /> : <div className="absolute inset-0 grid place-items-center">{still}</div>}
              {file && rested && <LiveFile file={file} scale={FILE_SCALE} />}
            </div>
            <div className="flex flex-col gap-0.5 px-1" aria-live="polite">
              {name}
              {about}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 w-60 max-w-full text-center">
            {still}
            <div className="flex flex-col gap-1 w-full [&>p]:text-balance" aria-live="polite">
              {name}
              {about}
            </div>
          </div>
        )}
      </div>
      <p className="command-foot m-0">
        <kbd>↵</kbd>
        {hit.does}
      </p>
    </>
  );
}
