// Alto's video in Welcome (welcome.tsx), in the player Explore's first card has (../../../explore/film.tsx). The page has
// Welcome in it before any of the scripts, so the shell puts the player in its button's place as that is pressed, or as
// this is here for one that was pressed before.
import "alto-ui/kit/shared.css?scoped=welcome-film";
import "alto-ui/kit.css?scoped=welcome-film";
import "alto-ui/kit/controls.css?scoped=welcome-film";
import "alto-ui/kit/motion.css?scoped=welcome-film";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Film } from "../../../explore/film";
import { ALTO_VIDEO, ALTO_VIDEO_POSTER } from "../../name";

const welcome = document.querySelector<HTMLDialogElement>("#welcome[open]");
const button = welcome?.querySelector<HTMLElement>("[data-video]");

function play() {
  const poster = button!.querySelector("img")?.currentSrc || ALTO_VIDEO_POSTER;
  const root = createRoot(button!.parentElement!);
  // In the press itself, which lets it play with its sound.
  flushSync(() =>
    root.render(
      <div className="welcome-film h-full [&_:is(button,input)]:outline-none! [&_.film:not(:fullscreen)>video]:object-cover!">
        <Film src={ALTO_VIDEO} poster={poster} label="The video about Alto" name="Meet Alto.mp4" />
      </div>,
    ),
  );
  // Before the page's own listener takes Welcome out, and the video with it: one in a small window goes on (use-film.ts).
  welcome!.addEventListener("close", (e) => e.target === welcome && root.unmount(), true);
}

if (button?.ariaBusy) play();
else button?.addEventListener("click", play, { once: true });
