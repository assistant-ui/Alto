// Preview's page: the file's one original, in a viewer made for its kind (viewers/), each loaded when a file needs it.
// What the original is comes from the file's Statewire host, so another one put here shows for
// everyone at once; its bytes come beside that, part by part (alto-ui/original-parts). Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md): the original on the ground, the controls floating over it.
import "./styles.css";
import { ArrowDown01Icon, Download04Icon, File01Icon, Image01Icon, MusicNote01Icon, Pdf01Icon, PencilEdit02Icon, PrinterIcon, SourceCodeIcon, TableIcon, Upload04Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { showApp } from "../../shared/show-app";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Bar, Confirm, Dialog, Icon, IconButton, Item, Menu, Skeleton, SkeletonReveal, Toasts, Waiting, type AnyIcon, type Toast } from "alto-ui/kit";
import { kindOf, type Kind } from "alto-ui/file-kinds";
import { formatSize } from "alto-ui/files";
import { shortcutKey } from "alto-ui/keys";
import { useCanWrite } from "alto-ui/live";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type FormEvent } from "react";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { BAD_NAME, isName, MAX_BYTES, mayRename, PART, type Original, type Saw } from "alto-ui/original";
import { Reader, upload } from "alto-ui/original-parts";
import { NoViewer, Progress, type ViewerProps } from "./viewer";

/** A viewer, loaded when it is first needed. One that doesn't load says so in the file's place. */
const load = (get: () => Promise<{ default: ComponentType<ViewerProps> }>) =>
  lazy(() => get().catch(() => ({ default: Unloaded })));
function Unloaded({ onFail }: ViewerProps) {
  useEffect(
    () => onFail("Its viewer didn't load. Check your connection and reload.", "reload"),
    [],
  );
  return null;
}
const Media = () => import("./viewers/media");
const KINDS: Record<Kind, { icon: AnyIcon; View?: ComponentType<ViewerProps> }> = {
  pdf: { icon: Pdf01Icon, View: load(() => import("./viewers/pdf")) },
  video: { icon: Video01Icon, View: load(Media) },
  audio: { icon: MusicNote01Icon, View: load(() => Media().then(({ default: M }) => ({ default: (props) => <M {...props} audio /> }))) },
  image: { icon: Image01Icon, View: load(() => import("./viewers/image")) },
  table: { icon: TableIcon, View: load(() => import("./viewers/table")) },
  text: { icon: SourceCodeIcon, View: load(() => import("./viewers/text")) },
  other: { icon: File01Icon },
};

/** A new name shows as it is given, and the next change is made to what has it. */
function optimistic(draft: State, { method, params }: Statewire.Command<Commands>) {
  if (method === "rename" && draft.original && mayRename(draft.original, params[0], params[1])) draft.original = { ...draft.original, name: params[0] };
}

function Preview({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, outbox } = useStatewire<State | undefined, Commands>({
    transport,
    optimistic,
  });
  const canEdit = useCanWrite(worker);
  const original = state?.original;
  const kind = original ? kindOf(original.name, original.type) : "other";
  const reader = useMemo(() => (original ? new Reader(worker, original) : undefined), [worker, original?.id]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [sending, setSending] = useState<{ name: string; share: number; stop?: () => void }>();
  /** The file to put here, and the one it takes the place of, as the question opened: another put here meanwhile was not seen. */
  const [replacement, setReplacement] = useState<{ file: File; was: Original }>();
  const [renaming, setRenaming] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Keep the page while the upload is pending.
  useEffect(() => (sending ? alto.onRestart(() => false) : undefined), [!!sending]);

  const say = (toast: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all, { id, ...toast }]);
    return () => setToasts((all) => all.filter((t) => t.id !== id));
  };
  const problem = (e: unknown) => say({ text: errorText(e), problem: true });

  /** `was`: what it takes the place of, none where nothing is. */
  async function put(file: File, was?: Original) {
    if (sending) return;
    if (!file.size) return void problem(new Error(`${file.name} is empty, or is a folder.`));
    if (file.size > MAX_BYTES) return void problem(new Error(`${file.name} is ${formatSize(file.size)}. A file is at most ${MAX_BYTES / PART} MB.`));
    const id = crypto.randomUUID();
    const stopping = new AbortController();
    setSending({ name: file.name, share: 0, stop: () => stopping.abort() });
    try {
      await upload(worker, commands, id, file, {
        stopping,
        onProgress: (share) => setSending((s) => s && { ...s, share }),
        finish: () => {
          setSending({ name: file.name, share: 1 });
          return commands.finish(id, was?.id ?? "");
        },
      });
      named(file.name);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) problem(e);
    } finally {
      setSending(undefined);
    }
  }
  /** The file is called what its original is, on Home, in its tab and in Library, which draws it by its extension. */
  const named = (name: string) => void alto.setTitle(name).catch(() => {});
  const take = (file: File | undefined) => file && (original ? setReplacement({ file, was: original }) : void put(file));

  const download = async () => {
    if (!reader || !original) return;
    const done = say({ text: `Downloading ${original.name}`, busy: true });
    try {
      const url = URL.createObjectURL(await reader.whole());
      const link = document.createElement("a");
      link.href = url;
      link.download = original.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      problem(e);
    } finally {
      done();
    }
  };

  const isPdf = kind === "pdf";
  /**
   * A PDF is printed by the browser's own viewer, in a tab: here only the pages near the one in sight are drawn, and none
   * can be drawn in time as a print begins. The tab opens with the press, as all of a long file comes later than a page may open one.
   */
  const print = async () => {
    if (!reader || !original) return;
    // A browser that shows no PDFs itself would save the file and leave the tab blank.
    const tab = navigator.pdfViewerEnabled === false ? null : window.open("");
    if (!tab) return void say({ text: "The browser didn't open a tab to print in", detail: "Download the file and print it from there.", problem: true });
    const done = say({ text: `Getting ${original.name} ready to print`, busy: true });
    try {
      const bytes = await (await reader.whole()).arrayBuffer();
      // Made in the tab: Safari doesn't open there what a page inside Alto's made. Whatever the file says it is, it opens as a PDF and never as a page.
      const its = tab as Window & typeof globalThis;
      tab.location.replace(its.URL.createObjectURL(new its.Blob([bytes], { type: "application/pdf" })));
    } catch (e) {
      tab.close();
      problem(e);
    } finally {
      done();
    }
  };
  const printing = useRef(print);
  printing.current = print;
  useEffect(() => {
    if (!isPdf) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || shortcutKey(e) !== "p") return;
      e.preventDefault();
      if (!e.repeat) void printing.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [isPdf]);

  return (
    <div
      className="stage"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = canEdit && !sending ? "copy" : "none";
        setOver(canEdit && !sending);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        if (!canEdit || sending) return;
        if (e.dataTransfer.files.length > 1) say({ text: "A Preview file holds one file, so the others were left out" });
        take(e.dataTransfer.files[0]);
      }}
    >
      {!state ? (
        <Waiting connection={connection} worker={worker} what="file" />
      ) : original && reader ? (
        <Shown
          key={`${original.id}:${kind}`}
          kind={kind}
          reader={reader}
          name={original.name}
          canReload={!sending && !outbox.entries.length}
          onDownload={download}
          say={say}
        />
      ) : (
        !sending && <Empty canEdit={canEdit} onPick={() => picker.current?.click()} />
      )}
      {sending && !original && (
        <div className="notice-page">
          <p className="notice-name">{sending.name}</p>
          <Progress label={`Uploading ${sending.name}`} share={sending.share} />
          {sending.stop && (
            <button type="button" className="muted-btn" onClick={sending.stop}>
              Cancel
            </button>
          )}
        </div>
      )}
      {over && <div className="drop" aria-hidden />}
      <Bar
        left={
          <>
            {original && canEdit ? (
              <Menu
                label="File"
                trigger={
                  <button type="button" className="pill is-words">
                    <Icon name={KINDS[kind].icon} />
                    <span>{original.name}</span>
                    <Icon name={ArrowDown01Icon} size={14} />
                  </button>
                }
              >
                <Item icon={PencilEdit02Icon} onSelect={() => setRenaming(true)}>
                  Rename
                </Item>
                <Item icon={Upload04Icon} disabled={!!sending} onSelect={() => picker.current?.click()}>
                  Replace with another file
                </Item>
              </Menu>
            ) : (
              <h1 className="pill is-words">
                <Icon name={KINDS[kind].icon} />
                <span>{original?.name ?? "Preview"}</span>
              </h1>
            )}
          </>
        }
        right={
          <>
            {state && !canEdit && (
              <p className="pill is-words">
                <span>View only</span>
              </p>
            )}
            {original && (
              <div className="pill">
                {isPdf && <IconButton icon={PrinterIcon} label="Print" shortcut="mod+p" onClick={() => void print()} />}
                <IconButton icon={Download04Icon} label="Download" onClick={() => void download()} />
              </div>
            )}
          </>
        }
      />
      {sending && original && (
        <div className="sending card" role="status">
          <p>{sending.name}</p>
          <Progress label={`Uploading ${sending.name}`} share={sending.share} />
          {sending.stop && <IconButton icon="close" label="Cancel" onClick={sending.stop} />}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        hidden
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <Confirm open={!!replacement} onOpenChange={(open) => !open && setReplacement(undefined)} title={`Replace ${replacement?.was.name ?? "this file"}?`} action="Replace" onAction={() => void put(replacement!.file, replacement!.was)}>
        {replacement?.file.name} takes its place for everyone, and what is here now is gone.
      </Confirm>
      {original && <Rename open={renaming} original={original} onOpenChange={setRenaming} onRename={(name, saw) => void commands.rename(name, saw).then(() => named(name), problem)} />}
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </div>
  );
}

/** The original in its viewer, or why it isn't. */
function Shown({
  kind,
  reader,
  name,
  canReload,
  onDownload,
  say,
}: {
  kind: Kind;
  reader: Reader;
  name: string;
  canReload: boolean;
  onDownload: () => void;
  say: ViewerProps["say"];
}) {
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<{ why: string; action?: "reload" | "none" }>();
  const [share, setShare] = useState(0);
  const { icon, View } = KINDS[kind];
  function reopen() {
    setReady(false);
    setShare(0);
    setFailure(undefined);
  }
  const reload = failure?.action === "reload";
  if (!View || failure)
    return (
      <NoViewer
        icon={icon}
        name={name}
        why={
          failure?.why ??
          `${formatSize(reader.original.size)}. There is no viewer for this kind of file yet.`
        }
      >
        <div className="alone-do">
          {View && failure?.action !== "none" && (
            <button
              type="button"
              className="outline-btn"
              disabled={reload && !canReload}
              onClick={reload ? () => location.reload() : reopen}
            >
              {reload ? "Reload" : "Try again"}
            </button>
          )}
          <button type="button" className="solid-btn" onClick={onDownload}>
            Download
          </button>
        </div>
      </NoViewer>
    );
  return (
    <div className="viewer">
      <SkeletonReveal loading={!ready} skeleton={<div className={`shape is-${kind}`}><Skeleton width="100%" height="100%" radius={8} /></div>}>
        <Suspense fallback={null}>
          <View
            reader={reader}
            name={name}
            onReady={() => setReady(true)}
            onFail={(why, action) => setFailure({ why, action })}
            onProgress={setShare}
            say={say}
          />
        </Suspense>
      </SkeletonReveal>
      {!ready && share > 0 && reader.original.size > 4 * PART && (
        <div className="arriving">
          <Progress label={`Opening ${name}`} share={share} />
        </div>
      )}
    </div>
  );
}

const Empty = ({ canEdit, onPick }: { canEdit: boolean; onPick: () => void }) =>
  canEdit ? (
    <div className="notice-page">
      <p className="notice-name by-mouse">Drop a file here</p>
      <p className="quiet">A PDF, a video, audio, a picture, a table or code, up to {MAX_BYTES / PART} MB.</p>
      <button type="button" className="solid-btn" onClick={onPick}>
        Choose a file
      </button>
    </div>
  ) : (
    <div className="notice-page">
      <p className="quiet">Nothing here yet.</p>
    </div>
  );

function Rename({ open, original, onOpenChange, onRename }: { open: boolean; original: Original; onOpenChange: (open: boolean) => void; onRename: (name: string, saw: Saw) => void }) {
  const [text, setText] = useState(original.name);
  /** As the dialog opened: another name given meanwhile was not seen. */
  const [saw, setSaw] = useState<Saw>(original);
  const [why, setWhy] = useState<string>();
  useEffect(() => {
    if (open) setText(original.name), setSaw({ id: original.id, name: original.name }), setWhy(undefined);
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = text.trim();
    if (!isName(name)) return setWhy(BAD_NAME);
    // It shows at once (optimistic), and the dialog doesn't wait for the answer: with the line stopped, the first press on "Try again" would only close it.
    onOpenChange(false);
    onRename(name, saw);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rename"
      foot={
        <button type="submit" form="rename" className="solid-btn" disabled={!text.trim()}>
          Rename
        </button>
      }
    >
      <form id="rename" className="rename" onSubmit={submit}>
        <label className="field">
          <input aria-label="Name" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {why && <p className="quiet" role="alert">{why}</p>}
      </form>
    </Dialog>
  );
}

showApp(
  "Preview",
  "Open a Preview file from Alto's Home.",
  (worker) => <Preview worker={worker} />,
  (why) => <div className="alone" role="alert">{why}</div>,
);
