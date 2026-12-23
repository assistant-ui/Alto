// Kit: the design system of Alto apps, to look at. Opened by itself it is the whole kit: a page for each part, listed in
// its sidebar, and the kit's own pieces for everything. Each piece opens as a file of its own (files.ts), which shows that piece alone
// (file.tsx). A new file nobody picked a piece for yet is the whole kit too: the one opened there is what it becomes.
import "./styles.css";
import { ChartColumnIcon, ColorsIcon, Layers01Icon, Motion01Icon, RulerIcon, Shapes01Icon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { type AnyIcon, Sidebar, SidebarItem, Skeleton, SkeletonReveal, Toasts, type Toast } from "alto-ui/kit";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { ThemeToggle } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import skill from "../../../.claude/skills/alto-app/SKILL.md?raw";
import { Detail, Grid } from "./components";
import { Doc } from "./doc";
import { PieceFile } from "./file";
import { nameOf, openPiece, refused } from "./files";
import { Foundations } from "./foundations";
import { Icons } from "./icons";
import { Mark } from "./mark";
import { COMPONENTS, DATA, MOTION, type Pieces } from "./pieces";
import { PAGES, usePage, type Page } from "./route";
import { Rules } from "./rules";

const ABOUT: Record<Page, string> = {
  components: "The pieces every Alto app is made of. Try them, then copy the code.",
  motion: "Small motions that say something changed, came or is on its way. One at a time.",
  data: "Numbers, drawn. Charts come from Diagrammatic, which has about 70: these are the ones to reach for first, in the kit's colors.",
  foundations: "Colors, type, corners, shadows, space and motion. Each color is shown in light, then dark.",
  rules: "How the pieces are used, so apps look like one family.",
  icons: "Icons are Hugeicons, with the line they come with. Nobody draws their own or makes one bolder.",
  build: "The skill an agent follows. Ask for an app in the Alto repo and it reads this by itself.",
};
const ICONS: Record<Page, AnyIcon> = { components: Layers01Icon, motion: Motion01Icon, data: ChartColumnIcon, foundations: ColorsIcon, rules: RulerIcon, icons: Shapes01Icon, build: Wrench01Icon };
const LIST = Object.keys(PAGES) as Page[];
/** The pages that are a grid of pieces. */
const GRIDS: Partial<Record<Page, Pieces>> = { components: COMPONENTS, motion: MOTION, data: DATA };

/** The pages, in the sidebar. On a phone it is a sheet, which a page picked there closes. */
function Pages({ page }: { page: Page }) {
  const { closeSheet } = usePanels();
  return (
    <Sidebar
      label="Pages"
      nav={LIST.map((to) => (
        <SidebarItem key={to} icon={ICONS[to]} href={`#${to}`} selected={to === page} onClick={closeSheet}>
          {PAGES[to]}
        </SidebarItem>
      ))}
    />
  );
}

/** The whole kit. `onOpen`: what opening a piece does, none for who may only look. */
function Kit({ onOpen }: { onOpen?: (piece: string) => Promise<void> }) {
  const page = usePage();
  const top = useRef<HTMLElement>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // The piece whose code the right panel shows.
  const [shown, setShown] = useState<string>();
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
      <Panels
        glassHeader
        headers={{
          left: (
            <>
              <span className="kit-name">
                <Mark />
                <span><AppName /></span>
              </span>
              <ThemeToggle />
            </>
          ),
          main: <span role="heading" aria-level={1}>{PAGES[page]}</span>,
          right: (shown && nameOf(shown)) ?? "Code",
        }}
        sizes={{ left: ["15rem", "10rem", "24rem"] }}
        toggles={{ right: false }}
        left={<Pages page={page} />}
        right={<Detail piece={shown} />}
      >
        <main ref={top} className="page">
          <p className="about lead">{ABOUT[page]}</p>
          {GRIDS[page] && <Grid pieces={GRIDS[page]} open={open} shown={shown} show={setShown} />}
          {page === "foundations" && <Foundations />}
          {page === "rules" && <Rules />}
          {page === "icons" && <Icons say={say} />}
          {page === "build" && (
            <div className="column">
              <Doc source={skill} name="SKILL.md" />
            </div>
          )}
        </main>
      </Panels>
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
alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

createRoot(document.getElementById("root")!).render(<App />);
