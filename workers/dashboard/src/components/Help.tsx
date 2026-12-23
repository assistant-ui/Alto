import { useState } from "react";
import { setHomeView, useHomeView } from "../lib/home-view";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { DOCS, PRODUCT_NAME, SOURCE, SOURCE_OPEN } from "../name";
import { VideoDialog } from "./AltoVideo";
import { IconButton } from "./Button";
import { GooeyPlus, type GooeyAction } from "./GooeyPlus";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import { useTipsLeft } from "./Tips";
import { floatBar } from "./looks";

/**
 * Home's Help: an item in the account's menu (components/HeaderMenus.tsx) that lets out, from under the account's bar,
 * what tells how Alto works, as the gooey plus lets out its actions. Tips turns Home's tour on (components/Tips.tsx);
 * Docs opens Alto's docs (Explore's Docs, readable signed out) in a tab of its own; Video plays Alto's video in a dialog; Source on GitHub
 * shows once the repository is open (name.ts SOURCE_OPEN); and, where
 * this browser can install Alto as an app of its own, Install does: Chromium's install dialog, or on an iPhone the hint
 * that says how. While the tips are on, Tips is not among them: it is out in the header (TipsBar).
 */
export function HelpGoo({ open, onClose }: { open: boolean; onClose: (refocus: boolean) => void }) {
  const { actions, video } = useHelp();
  return (
    <>
      <GooeyPlus className="header-goo [&.header-goo]:[--size:32px] [--goo-ink:var(--bar-surface)] [--goo-glyph:var(--bar-icon)] [--goo-edge:#0000000d] [--goo-shade:#0000000d] [&.header-goo]:dark:[--goo-edge:#ffffff12] [&.header-goo]:dark:[--goo-shade:#00000047] [&.header-goo]:data-[toward=down]:[--step:38px] [&_.goo-blobs]:[filter:url(#goo-filter)_drop-shadow(0_0_1px_var(--goo-edge))_drop-shadow(0_4px_8px_var(--goo-shade))] [&_button_svg]:w-4 [&_button_svg]:h-4 [&_button:is(:hover,_:focus-visible)]:bg-(color:--bar-hover) [&&.header-goo]:[&_button:active]:bg-(color:--bar-press) account-goo [&.goo]:absolute top-0 left-0 -z-1" label="Help" toward="down" actions={actions} open={open} onClose={onClose} />
      {video}
    </>
  );
}

/** What Help has, for the goo and for the rows under Help in the menu the sidebar's person opens (NavSidebar.tsx). Render `video`: the dialog Video plays in. */
export function useHelp() {
  const view = useHomeView();
  const { canInstall } = usePwa();
  const [video, setVideo] = useState(false);
  const actions: GooeyAction[] = [
    ...(view.tips ? [] : [{ icon: "bulb", label: "Tips", onClick: () => setHomeView({ tips: true }) } satisfies GooeyAction]),
    { icon: "book-open-01", label: "Docs", onClick: () => void window.open(DOCS, "_blank", "noopener,noreferrer") },
    { icon: "play-circle", label: "Video", onClick: () => setVideo(true) },
    ...(SOURCE_OPEN ? [{ icon: "source-code", label: "Source on GitHub", onClick: () => void window.open(SOURCE, "_blank", "noopener,noreferrer") } satisfies GooeyAction] : []),
  ];
  if (canInstall || (isIosSafari() && !isStandalone())) {
    actions.push({ icon: "download-01", label: `Install ${PRODUCT_NAME}`, onClick: () => (canInstall ? void promptInstall() : void window.dispatchEvent(new Event(SHOW_IOS_HINT))) });
  }
  return { actions, video: video && <VideoDialog onClose={() => setVideo(false)} /> };
}

/**
 * Home's tips while they are on: a bar of its own in the header, beside the account's, with the bulb lit and a badge
 * that counts the tips left, one fewer with each card pressed. A press turns them off, and Tips is back under Help.
 */
export function TipsBar() {
  const view = useHomeView();
  const left = useTipsLeft();
  if (!view.tips) return null;
  return (
    // Home's tips while they are on: the lit bulb in a bar of its own beside the account's, which comes in as its
    // badge does. On it: how many tips are left, in the badge's blue with the bar's surface for its edge. A new number
    // drops in from over the old, as the kit's NumberPop has a number that shrinks (packages/ui/src/kit/motion.css number-down).
    <div className={`${floatBar} tips-bar relative [animation:tips-count-in_150ms_cubic-bezier(0.4,0,0.2,1)] motion-reduce:[animation:none]!`}>
      <IconButton label={`Tips: ${left} left`} tip="Tips" icon="idea-01" aria-pressed onClick={() => setHomeView({ tips: false })} />
      {left > 0 && (
        <span className="tips-count absolute -top-[5px] -right-[5px] min-w-4 h-4 py-0 px-1 grid place-items-center rounded-full bg-badge [box-shadow:0_0_0_2px_var(--bar-surface)] text-white text-[length:10px] [font-weight:600] leading-none tabular-nums [perspective:300px] pointer-events-none [animation:tips-count-in_150ms_cubic-bezier(0.4,0,0.2,1)] [&>span]:block [&>span]:[transform-origin:50%_60%] [&>span]:[animation:tips-count-down_400ms_cubic-bezier(0.34,1.36,0.64,1)_both] motion-reduce:[animation:none]! [&.tips-count]:motion-reduce:[&>span]:[animation:none]!" aria-hidden>
          <span key={left}>{left}</span>
        </span>
      )}
    </div>
  );
}
