import "alto-ui/kit/shared.css?scoped=video-dialog";
import "alto-ui/kit.css?scoped=video-dialog";
import "alto-ui/kit/controls.css?scoped=video-dialog";
import "alto-ui/kit/motion.css?scoped=video-dialog";
import { Film } from "../../explore/film";
import { ALTO_VIDEO, ALTO_VIDEO_POSTER } from "../name";
import { Dialog } from "./dialog";

/** Alto's video (Help's Video, components/help.tsx) alone in a dialog, to its edges, as wide as the window and its height let 16:9 be, in the player Explore's first card and Welcome have. It plays as it opens. */
export function VideoDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog className="[&.dialog]:w-[min(960px,100vw_-_32px,(var(--vv-height,100dvh)_-_32px_-_var(--safe-top)_-_var(--safe-bottom))_*_16_/_9)] [&.dialog]:p-0 overflow-hidden" aria-label="Alto, the video" dismissOnBackdrop onClose={onClose}>
      <div className="video-dialog aspect-video bg-black [&_:is(button,input)]:outline-none!">
        <Film src={ALTO_VIDEO} poster={ALTO_VIDEO_POSTER} label="The video about Alto" name="Meet Alto.mp4" />
      </div>
    </Dialog>
  );
}
