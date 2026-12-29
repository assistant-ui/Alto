// Kit: the design system of Alto apps, to look at. Opened by itself it is the whole kit: a page for each part, listed in
// its bar, and the kit's own pieces for everything. Each piece opens as a file of its own (files.ts), which shows that piece alone
// (file.tsx). A new file nobody picked a piece for yet is the whole kit too: the one opened there is what it becomes.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { cx, ScrollFade, Skeleton, SkeletonReveal, Toasts, type Toast } from "alto-ui/kit";
import { ThemeToggle } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import skill from "../../../.claude/skills/alto-app/SKILL.md?raw";
import { Grid } from "./components";
import { Doc } from "./doc";
import { PieceFile } from "./file";
import { openPiece, refused } from "./files";
import { Foundations } from "./foundations";
import { Icons } from "./icons";
import { Mark } from "./mark";
import { COMPONENTS, DATA, MOTION, type Pieces } from "../shared/pieces";
import { PAGES, usePage, type Page } from "./route";
import { Rules } from "./rules";

const ABOUT: Record<Page, string> = {
  components: "The pieces every Alto app is made of. Try them, then copy the code.",
  motion: "Small motions that say something changed, came or is on its way. One at a time.",
  data: "Numbers, drawn. Charts come from Diagrammatic, which has about 70: these are the ones to reach for first, in the kit's colors.",
  foundations: "Colors, type, corners, shadows, space and motion. Each color is shown in light, then dark.",
  rules: "How the pieces are used, so apps look like one family.",
  icons: "Icons are Hugeicons, with the line they come with. Nobody draws their own or makes one bolder. A brand is its own mark, in its own colors.",
  build: "The skill an agent follows. Ask for an app in the Alto repo and it reads this by itself.",
};
const LIST = Object.keys(PAGES) as Page[];
/** The pages that are a grid of pieces. */
const GRIDS: Partial<Record<Page, Pieces>> = { components: COMPONENTS, motion: MOTION, data: DATA };

/** The pages, in a pill of the bar. Where they don't all fit they scroll sideways, and the open one comes into sight. */
function Pages({ page }: { page: Page }) {
  const nav = useRef<HTMLElement>(null);
  // scrollIntoView would scroll what the bar is in too.
  useLayoutEffect(() => {
    const scroller = nav.current!.querySelector(".scroll-fade")!;
    const [box, link] = [scroller, scroller.querySelector("[aria-current]")!].map((el) => el.getBoundingClientRect()) as [DOMRect, DOMRect];
    scroller.scrollLeft += Math.min(0, link.left - box.left - 24) + Math.max(0, link.right - box.right + 24);
  }, [page]);
  return (
    <nav ref={nav} className="pill kit-pages" aria-label="Pages">
      <ScrollFade x>
        {LIST.map((to) => (
          <a key={to} className="tb" href={`#${to}`} aria-current={to === page ? "page" : undefined}>
            {PAGES[to]}
          </a>
        ))}
      </ScrollFade>
    </nav>
  );
}

/** The whole kit. `onOpen`: what opening a piece does, none for who may only look. `only`: that page alone, with no bar. */
function Kit({ onOpen, only }: { onOpen?: (piece: string) => Promise<void>; only?: Page }) {
  const hash = usePage();
  const page = only ?? hash;
  const top = useRef<HTMLElement>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (text: string, problem?: boolean) => {
    const id = Date.now();
    setToasts([{ id, text, problem }]);
    setTimeout(() => setToasts((now) => now.filter((t) => t.id !== id)), problem ? 8000 : 3000);
  };
  // One at a time: a second press while a file is made would make two.
  const opening = useRef(false);
  const open =
    onOpen &&
    ((piece: string) => {
      if (opening.current) return;
      opening.current = true;
      void onOpen(piece)
        .catch((e: unknown) => say(refused(e), true))
        .finally(() => (opening.current = false));
    });
  useLayoutEffect(() => void top.current!.scrollTo(0, 0), [page]);
  return (
    <>
      <main ref={top} className={cx("page is-kit", only && "is-only")}>
        <h1 className="sr-only">{PAGES[page]}</h1>
        {!only && <p className="about lead">{ABOUT[page]}</p>}
        {GRIDS[page] && <Grid key={page} pieces={GRIDS[page]} open={open} />}
        {page === "foundations" && <Foundations />}
        {page === "rules" && <Rules />}
        {page === "icons" && <Icons say={say} />}
        {page === "build" && (
          <div className="column">
            <Doc source={skill} name="SKILL.md" />
          </div>
        )}
      </main>
      {!only && <header className="bar">
        <div className="bar-side">
          <span className="pill kit-mark">
            <Mark />
            <span className="sr-only"><AppName /></span>
          </span>
          <Pages page={page} />
        </div>
        <div className="bar-side">
          <div className="pill">
            <ThemeToggle />
          </div>
        </div>
      </header>}
      <Toasts connection={{ degraded: false, reconnect() {} }} toasts={toasts} onClose={(id) => setToasts((now) => now.filter((t) => t.id !== id))} />
    </>
  );
}

/** A new file: the whole kit, until a piece is picked for it. */
function NewFile({ worker, onPick }: { worker: LiveWorker; onPick: (piece: string) => void }) {
  const canEdit = useCanWrite(worker);
  return <Kit onOpen={canEdit ? async (piece) => onPick(await worker.call("show", piece)) : undefined} />;
}

/** What Alto opened the app on: the whole kit, or a file, whose piece is null while nobody picked one. */
type At = { worker?: LiveWorker; piece?: string | null };

async function find(): Promise<At> {
  // Outside Alto there is no file, and one made on this device has no host to keep its piece: both are the whole kit.
  const file = await alto.liveFile().catch((e: unknown) => {
    if (e instanceof CloudError && e.code === "no-shell") return undefined;
    throw e;
  });
  if (!file?.actor) return {};
  const worker = await alto.liveWorkers.open(file.actor);
  return { worker, piece: await worker.call<string | null>("piece") };
}

function App() {
  const [at, setAt] = useState<At>();
  const [problem, setProblem] = useState<string>();
  const load = useCallback(() => {
    setProblem(undefined);
    find().then(setAt, (e: unknown) => setProblem(refused(e)));
  }, []);
  useEffect(load, [load]);
  if (problem)
    return (
      <div className="alone" role="alert">
        <p>{problem}</p>
        <button type="button" className="outline-btn" onClick={load}>
          Try again
        </button>
      </div>
    );
  return (
    <SkeletonReveal loading={!at} skeleton={<Wait />}>
      {at && (at.piece ? <PieceFile piece={at.piece} /> : at.worker ? <NewFile worker={at.worker} onPick={(piece) => setAt({ ...at, piece })} /> : <Kit onOpen={openPiece} />)}
    </SkeletonReveal>
  );
}

/** A piece on its way: when to use it, and its stage. */
const Wait = () => (
  <div className="page">
    <div className="column">
      <div>
        <Skeleton width="70%" />
        <Skeleton width="100%" height={240} radius={16} />
      </div>
    </div>
  </div>
);

// Shown inside another page (Alto's Home shows a file as a widget, Browse a preview): the piece alone (styles.css).
// A page of the kit another app shows, by its path (the manifest's alto.embeddable: a page of Pages shows /components), is that page alone.
const only = Object.keys(PAGES).find((page): page is Page => location.pathname === `/${page}`);
if (!only) alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

createRoot(document.getElementById("root")!).render(only ? <Kit only={only} /> : <App />);
