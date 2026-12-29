// An app's sandbox, at the top of its info. It has two sides: Preview, a copy of the app to use, and Code, every file of the
// build it runs as a tree beside the one that is open, to read. Alto runs the copy on a file that is nobody's (`live`), and
// reads the build (says.ts readCode). Both wait until it is in sight. It comes back after a reload on the side, the file
// and the folders it was left on, the line between the files and the code too.
import { ArrowRight01Icon, Folder01Icon, ReloadIcon, SourceCodeIcon, ViewIcon } from "@hugeicons/core-free-icons";
import { Tree, TreeGroup, TreeItem, TreeItemIndicator, TreeItemLabel } from "@ui-sdk/react/tree";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { formatSize } from "../files";
import { keep, kept } from "../storage/kept";
import { Icon, IconButton, ScrollFade, Segments, SkeletonReveal } from "../kit";
import { CopyButton } from "../kit/copy-button";
import { FilesSplit, KindIcon, type FilesAt } from "../kit/code-files";
import { AppPicture, Words } from "./parts";
import { readCode, readTries, type CodeFile, type ListedApp, type Tries } from "./says";

// What colors code is loaded with the first code that shows.
const FileCode = lazy(() => import("./file-code").then((m) => ({ default: m.FileCode })));

type Side = "preview" | "code";
const SIDES: { value: Side; label: string }[] = [
  { value: "preview", label: "Preview" },
  { value: "code", label: "Code" },
];
/** A file that is code and a picture both. */
const isDrawing = (path: string) => /\.svg$/i.test(path);
/** How the person left it. */
interface Left extends FilesAt {
  side?: Side;
  path?: string;
  /** How a file that is a picture too shows. */
  view?: Side;
  closed: string[];
}

/** What it all stands on: an app's icon, so large and soft that only its colors are left. */
export const Ground = ({ icon }: { icon?: string }) => (
  <div className="sandbox-ground" aria-hidden>
    {icon && [0, 1, 2].map((i) => <img key={i} src={icon} alt="" draggable={false} />)}
  </div>
);

/** Whether `node` has been in sight: an app that runs out of sight would run for nothing. */
export function useSeen(node: RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    // It can be told twice at once, as while the panel opens: not in sight, then in sight.
    const look = new IntersectionObserver((told) => told.some((at) => at.isIntersecting) && setSeen(true), { threshold: 0.4 });
    look.observe(node.current!);
    return () => look.disconnect();
  }, [seen]);
  return seen;
}

/** `live`: a copy of it, running. `away`: its code is over it. */
export function Sandbox({ app, live }: { app: ListedApp; live: (away: boolean) => ReactNode }) {
  const [left, setLeft] = useState<Left>(() => kept<Left>(`sandbox:${app.key}`) ?? { closed: [] });
  const leave = (now: Partial<Left>) => {
    const next = { ...left, ...now };
    setLeft(next);
    keep(`sandbox:${app.key}`, next);
  };
  const [tries, setTries] = useState<Tries>();
  /** How many times it was started: a copy in the cloud waits for the person's press. */
  const [runs, setRuns] = useState(0);
  const [files, setFiles] = useState<CodeFile[] | "failed">();
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box);
  useEffect(() => {
    if (!seen) return;
    let gone = false;
    readTries(app).then((said) => !gone && setTries(said), () => !gone && setTries({ preview: false }));
    return () => void (gone = true);
  }, [seen, app.key, app.version]);
  // With no copy to try, it shows the code.
  const side = left.side ?? (tries && !tries.preview ? "code" : "preview");
  // The build of the version it is on now.
  useEffect(() => setFiles(undefined), [app.key, app.version]);
  const reads = seen && side === "code" && !files;
  useEffect(() => {
    if (!reads) return;
    let gone = false;
    readCode(app).then((read) => !gone && setFiles(read), () => !gone && setFiles("failed"));
    return () => void (gone = true);
  }, [reads, app.key, app.version]);
  const all = files === "failed" ? undefined : files;
  const open = all?.find((f) => f.path === left.path) ?? all?.find((f) => f.path === "index.html") ?? all?.[0];
  const view = left.view ?? "preview";
  const runsNow = seen && !!tries?.preview && (!tries.cloud || runs > 0);
  return (
    <section className="sandbox" aria-label="Sandbox">
      <Ground icon={app.icon} />
      <div className="sandbox-bar">
        <Segments label="Show" value={side} options={SIDES} onChange={(to) => leave({ side: to })} />
        {side === "code" && open && (
          <div className="sandbox-pill" data-views={isDrawing(open.path) || undefined}>
            <span className="sandbox-path">{open.path.split("/").at(-1)}</span>
            {isDrawing(open.path) && (
              <Segments
                label="Show the file as"
                value={view}
                options={[
                  { value: "preview", label: "Preview", icon: ViewIcon },
                  { value: "code", label: "Code", icon: SourceCodeIcon },
                ]}
                onChange={(to) => leave({ view: to })}
              />
            )}
            {open.text !== undefined && <CopyButton text={open.text} label="Copy code" />}
          </div>
        )}
        {side === "preview" && runsNow && (
          <div className="sandbox-pill">
            <IconButton icon={ReloadIcon} label="Reload" onClick={() => setRuns(runs + 1)} />
          </div>
        )}
      </div>
      <div ref={box} className="sandbox-box">
        {/* It stays under the code: the copy runs on while its code is read. */}
        <div className="sandbox-live" hidden={side !== "preview"}>
          <AppPicture app={app} size={56} />
          {runsNow && <Fragment key={`${app.version}:${runs}`}>{live(side !== "preview")}</Fragment>}
          {tries?.cloud && !runs && (
            <button type="button" className="outline-btn" onClick={() => setRuns(1)}>
              Try a copy
            </button>
          )}
          {tries && !tries.preview && <p>{tries.signIn ? `${app.name} keeps its files in the cloud. ${tries.signIn === true ? "Sign in" : tries.signIn} to try a copy.` : `${app.name} has no copy to try here`}</p>}
        </div>
        {side === "code" &&
          (files === "failed" ? (
            <div className="sandbox-live" role="alert">
              <p>Couldn't read the code of {app.name}</p>
              <button type="button" className="outline-btn" onClick={() => setFiles(undefined)}>
                Try again
              </button>
            </div>
          ) : (
            <SkeletonReveal loading={!all} skeleton={<CodeSkeleton />}>
              {all && open && (
                <FilesSplit at={left} onAt={leave}>
                  <FileTree files={all} open={open.path} closed={left.closed} onOpen={(path) => leave({ path })} onClosed={(closed) => leave({ closed })} />
                  <Shown key={open.path} file={open} view={view} />
                </FilesSplit>
              )}
            </SkeletonReveal>
          ))}
      </div>
      {side === "preview" && tries?.preview && <p className="sandbox-foot">{tries.cloud ? "It runs on a temporary file, deleted when you leave" : "What you do here stays out of your files"}</p>}
    </section>
  );
}

/** A row of a tree, and under it what is in it. `children` draws that only once it is open. Library's own tree has it too. */
export function Branch({ id, label, icon, note, inside, row, children }: { id: string; label: string; icon: ReactNode; note?: ReactNode; inside?: boolean; row?: HTMLAttributes<HTMLElement>; children?: ReactNode }) {
  return (
    <TreeItem value={id} label={label}>
      <div className="tree-row" {...row}>
        <span className="tree-arrow">
          {inside && (
            <TreeItemIndicator>
              <Icon name={ArrowRight01Icon} size={14} />
            </TreeItemIndicator>
          )}
        </span>
        {icon}
        <TreeItemLabel className="tree-name">{label}</TreeItemLabel>
        {note != null && <small>{note}</small>}
      </div>
      {inside && (
        <TreeGroup className="tree-group">
          <div>{children}</div>
        </TreeGroup>
      )}
    </TreeItem>
  );
}

const folderOf = (path: string) => `${path}/`;

/** The files as the sidebar's tree draws its own: in each folder its folders first, then its files, by their names. */
function FileTree({ files, open, closed, onOpen, onClosed }: { files: CodeFile[]; open: string; closed: string[]; onOpen: (path: string) => void; onClosed: (closed: string[]) => void }) {
  const folders = useMemo(() => [...new Set(files.flatMap(({ path }) => path.split("/").slice(0, -1).map((_, i, parts) => folderOf(parts.slice(0, i + 1).join("/")))))], [files]);
  return (
    <ScrollFade className="sandbox-files">
      <Tree className="tree" aria-label="Files" mode="none" current={open} expanded={folders.filter((f) => !closed.includes(f))} onExpandedChange={(now: string[]) => onClosed(folders.filter((f) => !now.includes(f)))} onAction={(id: string) => !id.endsWith("/") && onOpen(id)}>
        <Inside files={files} folder="" />
      </Tree>
    </ScrollFade>
  );
}

function Inside({ files, folder }: { files: CodeFile[]; folder: string }) {
  const here = files.filter((f) => f.path.startsWith(folder)).map((f) => ({ ...f, rest: f.path.slice(folder.length) }));
  const within = [...new Set(here.filter((f) => f.rest.includes("/")).map((f) => f.rest.split("/")[0]!))].sort((a, b) => a.localeCompare(b));
  return (
    <>
      {within.map((name) => (
        <Branch key={name} id={folderOf(folder + name)} label={name} icon={<Icon name={Folder01Icon} size={16} />} inside>
          <Inside files={files} folder={folderOf(folder + name)} />
        </Branch>
      ))}
      {here
        .filter((f) => !f.rest.includes("/"))
        .sort((a, b) => a.rest.localeCompare(b.rest))
        .map((f) => (
          <Branch key={f.path} id={f.path} label={f.rest} icon={<KindIcon path={f.path} />} />
        ))}
    </>
  );
}

/** A font in a few letters it has: a build cuts one up by alphabet, so not every file of it has these ones. */
const LETTERS = ["AaBbCcDdEeFfGg 0123456789", "ĀāĞğŁłŐőŠšŽž", "АаБбВвГгДдЖж", "ΑαΒβΓγΔδΩω", "ẠạẢảẤấẾếỘộ", "()[]{}∑∫√∞±", "→←↑↓•©®"];
/** Both of its fallbacks give a letter the font has the same width. */
function hasLetters(family: string, letters: string) {
  const draw = document.createElement("canvas").getContext("2d")!;
  const widthIn = (fallback: string, letter: string) => ((draw.font = `100px "${family}", ${fallback}`), draw.measureText(letter).width);
  return [...letters.replace(/ /g, "")].every((letter) => widthIn("monospace", letter) === widthIn("sans-serif", letter) && widthIn("serif", letter) === widthIn("sans-serif", letter));
}
let fonts = 0;
function FontSample({ font }: { font: string }) {
  const [shown, setShown] = useState<{ family: string; letters: string }>();
  useEffect(() => {
    const face = new FontFace(`sample-${++fonts}`, `url(${font})`);
    let gone = false;
    face.load().then(
      () => {
        if (gone) return;
        document.fonts.add(face);
        const letters = LETTERS.find((some) => hasLetters(face.family, some));
        if (letters) setShown({ family: face.family, letters });
      },
      () => {},
    );
    return () => {
      gone = true;
      document.fonts.delete(face);
    };
  }, [font]);
  return shown && <div className="sandbox-font" style={{ fontFamily: `"${shown.family}"` }}>{shown.letters}</div>;
}

/** A file as what it is, or as its code. */
function Shown({ file: { path, text, image, font, size }, view }: { file: CodeFile; view: Side }) {
  if (text !== undefined && !(view === "preview" && isDrawing(path)))
    return (
      <div className="sandbox-text">
        <Suspense fallback={<CodeLines />}>
          <FileCode text={text} path={path} />
        </Suspense>
      </div>
    );
  return (
    <div className="sandbox-live">
      {text !== undefined && <img className="is-drawing" src={`data:image/svg+xml,${encodeURIComponent(text)}`} alt={path} />}
      {image && <img src={image} alt={path} />}
      {font && <FontSample font={font} />}
      <p>{text !== undefined || image || font ? formatSize(size) : `Nothing to show of this file, ${formatSize(size)}`}</p>
    </div>
  );
}

const CodeLines = () => (
  <div className="sandbox-wait">
    {[40, 65, 55, 80, 45, 70, 30, 60].map((w) => (
      <Words key={w} width={`${w}%`} line={20} />
    ))}
  </div>
);
const CodeSkeleton = () => (
  <div className="sandbox-code">
    <div className="sandbox-wait">
      {[72, 96, 80, 112].map((w, i) => (
        <Words key={i} width={w} line={28} />
      ))}
    </div>
    <CodeLines />
  </div>
);
