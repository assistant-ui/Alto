// The top of Explore: what Alto is for, on wide cards in the kit's Carousel, after the App Store's stories. A card's words are at
// its side and its picture beside them (./featured-art.tsx), and a press on it goes to the page that is about it. The first is Alto's video, which plays in its place. The kit's
// styles are kept inside .explore-top (./scoped-css.ts), as the page around it is drawn in another design system's, and named
// here one by one, as the shell takes none by itself.
import "alto-ui/kit/shared.css?scoped=explore-top";
import "alto-ui/kit.css?scoped=explore-top";
import "alto-ui/kit/controls.css?scoped=explore-top";
import "alto-ui/kit/motion.css?scoped=explore-top";
import "alto-ui/kit/glass.css?scoped=explore-top";
import "alto-ui/kit/glass-bar.css?scoped=explore-top";
import "alto-ui/kit/carousel.css?scoped=explore-top";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { Carousel } from "alto-ui/kit/carousel";
import { Glass } from "alto-ui/kit/glass";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { inWindow } from "../src/components/use-film";
import { ALTO_VIDEO, ALTO_VIDEO_LENGTH, ALTO_VIDEO_POSTER } from "../src/name";
import type { App } from "./app-details";
import { AppsArt, AgentArt, FilesArt, MacArt, MakeArt, TogetherArt } from "./featured-art";
import { Film, PlayGlass } from "./film";
import type { Strings } from "./strings";
import "./featured.css";

/** A link to one of Alto's pages by its path: a page of the shell's or the landing page's own, or, in the Explore app, a tab of the browser. */
export type LinkTo = (path: string) => { href: string; onClick?: (e: MouseEvent) => void; target?: "_blank" };

/** `to`: the page it goes to. Without one it goes down to the apps. `bg`: one of the kit's wallpapers. In English, as the docs are. */
type Story = { about: string; title: string; text: string; to?: string; bg: string; art: (apps: App[], onDetails: (app: App) => void) => ReactNode };
const STORIES: Story[] = [
  { about: "Make your own", title: "Say it, and it’s an app", text: "Tell Chat what you need, try it, then keep it on Home.", to: "/chat", bg: "dusk", art: () => <MakeArt /> },
  { about: "Get started", title: "Apps for everyday work", text: "Think on a board, write a page, give a talk. Press one to look inside.", bg: "ember", art: (apps, onDetails) => <AppsArt apps={apps} onDetails={onDetails} /> },
  { about: "Agents", title: "Your agent works here too", text: "Connect the assistant you already use to a file, and work on it together.", to: "/docs/connect-an-agent", bg: "lagoon", art: () => <AgentArt /> },
  { about: "Work together", title: "Everyone on the same board", text: "Invite people to a file and see each other’s changes as they happen.", to: "/docs/sharing", bg: "meadow", art: () => <TogetherArt /> },
  { about: "Yours to keep", title: "What you make is a file you own", text: "Keep it private, share it, or take a copy with you.", to: "/docs/web-apps-as-files", bg: "sky", art: (apps) => <FilesArt apps={apps} /> },
  { about: "Alto for Mac", title: "Alto in your Dock", text: "A window of its own, with the same apps and files.", to: "/mac", bg: "slate", art: (apps) => <MacArt apps={apps} /> },
];

/** Alto's video, the one Welcome has (../src/shell/home/welcome.tsx). `site`: a page of Alto's, whose files these are: the Explore app is on another address. */
function VideoStory({ site }: { site: string }) {
  const [open, setOpen] = useState(false);
  const file = (path: string) => new URL(path, new URL(site, location.href)).href;
  const card = useRef<HTMLElement>(null);
  // It stops once another card is in its place, but not in a window of its own. The card is what is watched, as the player leaves it for a full screen.
  useEffect(() => {
    if (!open) return;
    const film = card.current!.querySelector("video")!;
    let front = true;
    const stop = () => front || inWindow(film) || film.pause();
    // Less than half of it: beside the card in its place a phone still shows its edge.
    const seen = new IntersectionObserver((told) => ((front = told.at(-1)!.intersectionRatio >= 0.5), stop()), { root: card.current!.closest(".carousel-view"), threshold: 0.5 });
    seen.observe(card.current!);
    film.addEventListener("leavepictureinpicture", stop);
    return () => {
      seen.disconnect();
      film.removeEventListener("leavepictureinpicture", stop);
    };
  }, [open]);
  return (
    <article ref={card} className="story story-film" style={{ background: bgGradient(bgColors("slate", true)) }}>
      {!open && <button type="button" className="story-open" aria-label={`Play the video about Alto, ${ALTO_VIDEO_LENGTH}`} onClick={() => setOpen(true)} />}
      <div className="story-words">
        <span>Watch the video</span>
        <h2>Meet Alto</h2>
        <p>Apps you can send like files. See how it works in under three minutes.</p>
      </div>
      <div className="story-video">
        {open ? (
          <Film src={file(ALTO_VIDEO)} poster={file(ALTO_VIDEO_POSTER)} label="The video about Alto" name="Meet Alto.mp4" />
        ) : (
          <>
            <img src={file(ALTO_VIDEO_POSTER)} alt="" draggable={false} />
            <div className="film-over film-play">
              <Glass className="film-glass film-round">
                <span className="film-face">
                  <PlayGlass />
                </span>
              </Glass>
            </div>
            <span className="story-length">{ALTO_VIDEO_LENGTH}</span>
          </>
        )}
      </div>
    </article>
  );
}

/** `shelves`: goes to the apps under the cards. */
export function Featured({ apps, t, link, shelves, onDetails }: { apps: App[]; t: Strings; link: LinkTo; shelves: () => void; onDetails: (app: App) => void }) {
  return (
    <div className="explore-top" lang="en">
      <Carousel label={t.featured} large>
        <VideoStory key="video" site={link("/explore").href} />
        {STORIES.map(({ about, title, text, to, bg, art }) => (
          // The wallpaper's dark colors in both themes, for the white words on it.
          <article key={title} className="story" style={{ background: bgGradient(bgColors(bg, true)) }}>
            {to ? <a className="story-open" aria-label={title} {...link(to)} /> : <button type="button" className="story-open" aria-label={title} onClick={shelves} />}
            <div className="story-words">
              <span>{about}</span>
              <h2>{title}</h2>
              <p>{text}</p>
            </div>
            <div className="story-art">
              <div>{art(apps, onDetails)}</div>
            </div>
          </article>
        ))}
      </Carousel>
    </div>
  );
}
