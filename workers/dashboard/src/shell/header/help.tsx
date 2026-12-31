import { BookOpen01Icon, BulbIcon, PlayCircleIcon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { lazy, useState } from "react";
import { useNavigate } from "react-router";
import { setHomeView, useHomeView } from "../home/home-view";
import { DOCS } from "../../name";
import { IconButton } from "../../components/button";
import { LazyPart } from "../../components/error-boundary";
import { useTipsLeft } from "../home/tips";
import { goAsLink } from "../tabs/navigation/history";
import { headerBar } from "../../components/looks";

/** Its code and the kit's, which come as the menu that has it opens: Safari lets it play only right after the press. */
export const loadVideo = () => import("./alto-video");
const VideoDialog = lazy(() => loadVideo().then((m) => ({ default: m.VideoDialog })));

/** A row under Help. */
export interface HelpRow {
  icon: IconSvgElement;
  label: string;
  onClick: () => void;
}

/**
 * What Help has, as rows under Help in Alto's menu: what tells how Alto works. Docs is Alto's docs (/docs, readable signed out),
 * and Set up your phone its page on that; Video plays Alto's video in a dialog, `video`, to be rendered. Tips turns Home's tour on, and is
 * left out away from Home (`tips`) and while they are on, when it is out in the header (TipsBar).
 */
export function useHelp({ tips = true }: { tips?: boolean } = {}) {
  const view = useHomeView();
  const navigate = useNavigate();
  const [video, setVideo] = useState(false);
  const close = () => setVideo(false);
  const actions: HelpRow[] = [
    { icon: SmartPhone01Icon, label: "Set up your phone", onClick: () => goAsLink(`${DOCS}/devices`, navigate) },
    { icon: BookOpen01Icon, label: "Docs", onClick: () => goAsLink(DOCS, navigate) },
    { icon: PlayCircleIcon, label: "Video", onClick: () => setVideo(true) },
    ...(view.tips || !tips ? [] : [{ icon: BulbIcon, label: "Tips", onClick: () => setHomeView({ tips: true }) }]),
  ];
  return { actions, video: video && <LazyPart name="help-video" title="The video" onFail={close}><VideoDialog onClose={close} /></LazyPart> };
}

/**
 * Home's tips while they are on: a bar of its own at the header's end, with the bulb lit and a badge
 * that counts the tips left, one fewer with each card pressed. A press turns them off, and Tips is back under Help.
 */
export function TipsBar() {
  const view = useHomeView();
  const left = useTipsLeft();
  if (!view.tips) return null;
  return (
    // Home's tips while they are on: the lit bulb in a bar of its own, which comes in as its
    // badge does. On it: how many tips are left, in the badge's blue with the bar's surface for its edge. A new number
    // drops in from over the old, as the kit's NumberPop has a number that shrinks (number-down).
    <div className={`${headerBar} tips-bar relative [animation:tips-count-in_150ms_cubic-bezier(0.4,0,0.2,1)] motion-reduce:[animation:none]!`}>
      <IconButton label={`Tips: ${left} left`} tip="Tips" icon="idea-01" aria-pressed onClick={() => setHomeView({ tips: false })} />
      {left > 0 && (
        <span className="tips-count absolute -top-[5px] -right-[5px] min-w-4 h-4 py-0 px-1 grid place-items-center rounded-full bg-badge [box-shadow:0_0_0_2px_var(--bar-surface)] text-white text-[length:10px] [font-weight:600] leading-none tabular-nums [perspective:300px] pointer-events-none [animation:tips-count-in_150ms_cubic-bezier(0.4,0,0.2,1)] [&>span]:block [&>span]:[transform-origin:50%_60%] [&>span]:[animation:tips-count-down_400ms_cubic-bezier(0.34,1.36,0.64,1)_both] motion-reduce:[animation:none]! [&.tips-count]:motion-reduce:[&>span]:[animation:none]!" aria-hidden>
          <span key={left}>{left}</span>
        </span>
      )}
    </div>
  );
}
