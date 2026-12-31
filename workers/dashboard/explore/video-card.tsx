// Alto's video at the foot of Explore, which plays in its place, and the bar at the bottom of the page that leads to it. The kit's
// styles are kept inside .explore-video, as the page around it is drawn in another design system's, and named
// here one by one, as the shell takes none by itself.
import "alto-ui/kit/shared.css?scoped=explore-video";
import "alto-ui/kit.css?scoped=explore-video";
import "alto-ui/kit/controls.css?scoped=explore-video";
import "alto-ui/kit/motion.css?scoped=explore-video";
import "alto-ui/kit/glass.css?scoped=explore-video";
import "alto-ui/kit/toasts.css?scoped=explore-video";
import { Glass } from "alto-ui/kit/glass";
import { ToastCard } from "alto-ui/kit/toasts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInView } from "../../../apps/registry/src/widgets/parts/playing";
import { ALTO_VIDEO, ALTO_VIDEO_LENGTH, ALTO_VIDEO_POSTER } from "../src/name";
import { Film, PlayGlass } from "./film";
import "./video-card.css";

/** Kept on this device once the bar was closed, or the video played. Not with alto-ui/kept, whose names the shell moves as it starts. */
const DONE = "alto:explore-video-done";
const isDone = () => {
  try {
    return !!localStorage.getItem(DONE);
  } catch {
    return false;
  }
};

/** The one Welcome has, in a row with what is `beside` it, and until it is near, a bar at the bottom of the page that leads to it. `site`: a page of Alto's, whose files these are: the Explore app is on another address. In English, as the video is. */
export function VideoCard({ site, beside }: { site: string; beside: ReactNode }) {
  const card = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [offered, setOffered] = useState(false);
  // Until it is known where the video is, no bar.
  const near = useInView(card, 0.35, true);
  useEffect(() => setOffered(!isDone()), []);
  const file = (path: string) => new URL(path, new URL(site, location.href)).href;
  const done = () => {
    try {
      localStorage.setItem(DONE, "1");
    } catch {}
    setOffered(false);
  };
  const play = () => {
    done();
    setOpen(true);
  };
  const lead = () => {
    play();
    card.current?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  return (
    <>
      <div className="ex-foot">
        {beside}
        <div className="explore-video" lang="en">
          <article ref={card} className="story">
            {open ? (
              <Film src={file(ALTO_VIDEO)} poster={file(ALTO_VIDEO_POSTER)} label="The video about Alto" name="Meet Alto.mp4" />
            ) : (
              <>
                <img src={file(ALTO_VIDEO_POSTER)} alt="" loading="lazy" draggable={false} />
                <div className="film-over film-play">
                  <Glass className="film-glass film-round">
                    <span className="film-face">
                      <PlayGlass />
                    </span>
                  </Glass>
                </div>
                <span className="story-length">{ALTO_VIDEO_LENGTH}</span>
                <button type="button" className="story-open" aria-label={`Play the video about Alto, ${ALTO_VIDEO_LENGTH}`} onClick={play} />
              </>
            )}
          </article>
        </div>
      </div>
      {offered && (
        <div className="explore-video story-bar" lang="en" dir="ltr" inert={near}>
          <ToastCard toast={{ text: "Meet Alto", detail: "Apps you can send like files. See how it works in under three minutes.", action: { label: "Watch the video", run: lead } }} onClose={done} />
        </div>
      )}
    </>
  );
}
