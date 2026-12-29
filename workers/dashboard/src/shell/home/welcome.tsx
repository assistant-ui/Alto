// Welcome to Alto: the dialog over Home on somebody's first visit, which says what Alto is and asks whether to sign in or
// go on as a guest. The build draws it into the page (src/first-home.tsx) with the Home that is in it too, and the page's
// own script (src/welcome-page.ts) decides who sees it and closes it. None of it is in the shell's scripts.
import { ComputerIcon, File01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { Glass } from "alto-ui/kit/glass";
import type { AnyIcon } from "alto-ui/kit/icons";
import { ListRow } from "alto-ui/kit/list-row";
import { Button, IconButton, pillButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Icon } from "../../components/icon";
import { guestDraftsOn } from "../../lib/guest";
import { ALTO_VIDEO_LENGTH, ALTO_VIDEO_POSTER } from "../../name";

/** What Alto is, for somebody who never heard of it: what to do here, what is special, and what trying it takes. True for a guest, or it says what needs an account. */
const LINES: { icon: AnyIcon; title: string; text: string }[] = [
  { icon: ComputerIcon, title: "A desktop in your browser", text: "Draw, write, or open an app you were sent." },
  { icon: File01Icon, title: "Every app is a file", text: "Send one like a photo. Nothing to install." },
  { icon: UserIcon, title: "No account needed to try it", text: guestDraftsOn() ? "What you make in Canvas and Stickies is a draft, deleted 24 hours after it was last open. Sign in to keep it." : "Sign in so your work isn't cleared." },
];

/** In two sides as Explore's first card is, the words and the video, which has the dialog's right to its edges; without the room for that, the video is under the title. */
const sides = "min-[861px]:[&.dialog]:w-[min(1080px,100vw_-_32px)] min-[861px]:[&>*]:box-border min-[861px]:[&>:is(.dialog-body,.dialog-actions)]:w-100 min-[861px]:[--dialog-gutter:28px]";
const videoSide = "relative mt-5 rounded-lg overflow-hidden aspect-[16/9] min-[861px]:absolute min-[861px]:inset-y-0 min-[861px]:right-0 min-[861px]:left-100 min-[861px]:mt-0 min-[861px]:rounded-none min-[861px]:aspect-auto";

/** The two fill their row together. On a phone each has its own, for a finger. */
const wide = "[&.button]:flex-auto! [&.button]:min-h-9 max-xs:w-full max-xs:[&.button]:min-h-11 max-xs:[&.button]:text-body";

export function Welcome() {
  return (
    <Dialog
      id="welcome"
      aria-labelledby="welcome-title"
      onClose={() => {}}
      // Dimmed as Settings is, so Home shows behind it. Both are there with the page's first picture, so neither comes in.
      className={`${sides} [--dialog-width:480px] [&.dialog]:backdrop:bg-[#0000004d] [&.dialog]:[animation:none] [&.dialog]:backdrop:[animation:none] max-xs:[&_.dialog-actions]:flex-wrap-reverse`}
      actions={
        <>
          <Button outlined type="submit" className={wide}>
            Continue as guest
          </Button>
          {/* A link, so it works before any script and without one. */}
          <a href="/api/auth/login?return=%2F" data-sign-in className={`${pillButton} no-underline aria-busy:opacity-50 ${wide}`}>
            Sign in with Alto Cloud
          </a>
          {/* Under both, on a phone too, whose rows go up from the last. Every way to sign in leads there while the gate is on (wrangler.alto.jsonc ALTO_DISCORD_GATE): this goes with it. */}
          <p className="basis-full max-xs:order-first mt-1 mx-0 mb-0 text-center text-caption leading-caption text-muted-foreground">Signing in includes joining Alto's Discord.</p>
        </>
      }
    >
      {/* Over the video it is on the glass the player's controls are on. */}
      <div className="absolute top-3 right-3 z-1">
        <Glass className="film-glass max-[860px]:text-inherit! max-[860px]:[&>.glass-pane]:hidden max-[860px]:[&>button]:filter-none!">
          <IconButton icon="cancel-01" label="Close" data-close className="min-[861px]:text-inherit! min-[861px]:bg-transparent! min-[861px]:hover:bg-[rgb(255_255_255_/_0.14)]!" />
        </Glass>
      </div>
      {/* A quiet word, then the title: the Registry's App of the day. */}
      <p className="m-0 text-muted-foreground">Developer preview</p>
      <h2 id="welcome-title" tabIndex={-1} autoFocus className="mt-0.5 mx-0 mb-0 text-[length:28px] leading-[34px] font-normal outline-none">
        Welcome to Alto
      </h2>
      <div className={videoSide}>
        <button type="button" data-video aria-label={`Play the video about Alto, ${ALTO_VIDEO_LENGTH}`} className="block w-full h-full p-0 border-0 rounded-none bg-muted aria-busy:opacity-50">
          <picture>
            <source type="image/webp" srcSet={`/static/welcome-640.webp 640w, ${ALTO_VIDEO_POSTER} 960w`} sizes="(min-width: 861px) min(680px, 100vw - 432px), min(432px, 100vw - 72px)" />
            <img data-slot="welcome-poster" src="/static/welcome-video-2.jpg" fetchPriority="high" alt="" className="block w-full h-full object-cover" />
          </picture>
          {/* As Explore's first card has it (explore/film.tsx), whose player comes in its place. */}
          <span className="film-over film-play">
            <Glass className="film-glass film-round">
              <span className="film-face">
                <Icon name="play" size={24} />
              </span>
            </Glass>
          </span>
          <span className="absolute right-2.5 bottom-2.5 px-2 rounded-full bg-kit-surface text-kit-ink text-caption leading-[20px] tabular-nums">{ALTO_VIDEO_LENGTH}</span>
        </button>
      </div>
      <ul className="list-none mt-4 mx-0 mb-0 p-0 [--surface:var(--kit-surface)] [--ink-2:var(--kit-ink-2)] [&_.list-words>span]:whitespace-normal! [&_.list-words>span]:text-pretty">
        {LINES.map(({ icon, title, text }) => (
          <li key={title}>
            <ListRow icon={icon} title={title} about={text} />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
