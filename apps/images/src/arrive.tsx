// How a picture arrives in a file: upload, drop, paste, model generation, or starting from a template prompt.
import { Upload04Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { onRestart } from "alto-ui/restart";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { formatSize } from "alto-ui/files";
import { commenting, Icon, IconButton, ImageGeneration, type Toast } from "alto-ui/kit";
import { MAX_BYTES, PART } from "alto-ui/original";
import { upload } from "alto-ui/original-parts";
import { useTemplateAsked } from "alto-ui/templates";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { State } from "../backend/src/host";
import type { Look, Size } from "../shared/picture";
import { pictureIn, takeIn } from "./intake";
import { typing } from "./interact";
import { CLAUDE, make, modelOf, shapeOf } from "./make";
import { Maker, modelFor, pickedShape, type Start, type Wanted, type Words } from "./maker";
import type { Shown } from "./picture";
import { fileOf } from "./render";
import { templateNamed, Templates, type Template } from "./templates";
import type { Live } from "./wire";

export const bare = (name: string) => name.replace(/\.[^.]+$/, "");
const startOf = ({ prompt, shape }: Template): Start => ({ words: prompt, shape: shapeOf(shape) });

const ON_ITS_WAY = "A picture is on its way here already.";
type Sending = { url: string; name: string; share: number; stop?: () => void };
type Making = { words: string; ratio: string; change: boolean; stop: () => void };
/** `saw`: only while the file may have the picture already, which showed that one before it. Else it goes in place of the one there now. */
type Retry = {
  id: string;
  saw?: string;
  taken: Awaited<ReturnType<typeof takeIn>>;
  finish: boolean;
};
type Asked = Wanted & { model: string };
type Made = Required<Wanted> & { stopping: AbortController; from?: string; sentAs?: Partial<Look>; missingKey?: string; retry?: Retry };

/**
 * What the page says at its top. One goes after a few seconds, and an equal one takes its place. `stays`: it goes only as the person closes it.
 * `holds`: so too, as it has something that is nowhere else: no other takes its place, and the page doesn't start again meanwhile.
 */
export type Note = Omit<Toast, "id"> & { stays?: boolean; holds?: boolean };

type ArriveInput = {
  worker: LiveWorker;
  state: State | undefined;
  picture: State["picture"] | undefined;
  shown: Shown | undefined;
  /** The same with the last step in it, once that is painted. */
  whole: () => Promise<Shown>;
  why: string | undefined;
  look: Look;
  size: Size;
  clear: boolean;
  canEdit: boolean;
  mine: RefObject<{ id: string; file: File } | undefined>;
  own: RefObject<string | undefined>;
  wire: Live;
  swapped: (before: string, after: string) => void;
  onMade: Words["onMade"];
  say: (note: Note) => () => void;
  problem: (e: unknown, stays?: boolean) => void;
};

/** Upload, paste, model generation, template prompt intake, and restart protection while a picture is arriving. */
export function useArrive({ worker, state, picture, shown, whole, why, look, size, clear, canEdit, mine, own, wire, swapped, onMade, say, problem }: ArriveInput) {
  const [sending, setSending] = useState<Sending>();
  /** One a model makes, until it is here. `change`: out of the one that shows, which stays in sight. */
  const [making, setMaking] = useState<Making>();
  const busy = !!sending || !!making;
  const going = useRef(busy);
  going.current = busy;
  const onItsWay = () => problem(new Error(ON_ITS_WAY));

  /** A model's picture goes in place of whichever is here when it arrives. So does a retry, unless the file may have its picture already: then a later one stays. */
  async function bring(given: File, made?: Made): Promise<boolean> {
    if (sending) return false;
    const { from, sentAs, retry } = made ?? {};
    const id = retry?.id ?? crypto.randomUUID();
    const now = wire.getState();
    const saw = retry?.saw ?? now?.picture?.id ?? "";
    const stopping = made?.stopping ?? new AbortController();
    let url: string | undefined;
    let taken = retry?.taken;
    let checking = retry?.finish ?? false;
    let finishing = false;
    try {
      taken ??= await takeIn(given);
      const { file, size, resized } = taken;
      const inVersions = (state: State | undefined) => state?.versions.some((one) => one.id === id);
      const saved = () => {
        if (made) onMade(made);
        if (retry) {
          // The page may still show the previous picture when finish answers. A later one keeps its title and history.
          const latest = wire.getState();
          const current = latest?.picture?.id ?? "";
          if (current !== id && (current !== saw || inVersions(latest))) return true;
        }
        if (saw) swapped(saw, id);
        if (saw && !made)
          say({
            text: "Replaced",
            detail: "The one before is under Versions, in the file's menu.",
          });
        if (resized)
          say({
            text: `Made smaller, to ${size.w} × ${size.h}`,
            detail: "It was larger than Images works with.",
          });
        if (!from) void alto.setTitle(bare(given.name)).catch(() => {});
        if (made?.missingKey)
          say({
            text: "Claude drew this one",
            detail: `For photos, add ${made.missingKey} in AI Gateway.`,
          });
        return true;
      };
      if (retry && (now?.picture?.id === id || inVersions(now))) return saved();
      if (file.size > MAX_BYTES) throw new Error(`${given.name} is ${formatSize(file.size)}. A picture is at most ${MAX_BYTES / PART} MB.`);
      url = URL.createObjectURL(file);
      const finish = () => wire.commands.finish(id, size, made && !retry ? undefined : saw, from, sentAs);
      // The file may be ahead of the page. Only send the bytes again if it has given up the upload.
      if (checking) {
        setSending({ url, name: given.name, share: 1 });
        try {
          await finish();
          return saved();
        } catch (e) {
          if (refusedAs(e) !== "no-upload") throw e;
          checking = false;
        }
      }
      setSending({ url, name: given.name, share: 0, stop: () => stopping.abort() });
      await upload(worker, wire.commands, id, file, {
        stopping,
        onProgress: (share) => setSending((was) => was && { ...was, share }),
        finish: () => {
          finishing = true;
          setSending((was) => was && { ...was, stop: undefined });
          mine.current = { id, file };
          own.current = id;
          return finish();
        },
      });
      return saved();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return false;
      if (!made || !url || !taken) return problem(e, !!made), false;
      const unsure = carriedOut(e) === "maybe";
      // "changed" is the file's word that it doesn't have this picture.
      const finish = refusedAs(e) !== "changed" && (checking || (finishing && unsure));
      const next = { id, saw: finish ? saw : undefined, taken, finish };
      let tried = false;
      const again = () => {
        if (tried) return;
        if (going.current) return onItsWay();
        tried = true;
        close();
        void bring(given, { ...made, stopping: new AbortController(), retry: next });
      };
      const close = say({
        text: finish || unsure ? "The picture is made" : "The picture is made, but it isn't in the file yet",
        detail: `${bare(given.name)}: ${errorText(e)}`,
        problem: true,
        // The picture itself.
        holds: true,
        action: { label: "Try again", stays: true, run: again },
      });
      return false;
    } finally {
      setSending(undefined);
      if (url) setTimeout(URL.revokeObjectURL, 1000, url);
    }
  }
  /** The picture there is, for a model to change. Throws where it isn't painted, so that nothing is asked of a model without it. */
  const toChange = (): NonNullable<State["picture"]> => {
    if (!picture) throw new Error("There is no picture here to change.");
    if (!shown) throw new Error(why ? "This picture can't be opened, so it can't be changed." : "The picture is still opening. Try again in a moment.");
    return picture;
  };
  /** The picture as it shows, for a model to change: without what is drawn on it, which stays. */
  const sent = async () => {
    const { painted, full } = await whole();
    const by = Math.min(1, 1536 / Math.max(size.w, size.h));
    const png = clear && (await fileOf(painted, look, full, [], { by, kind: "png" }));
    // A call is at most 4 MB, in base64.
    return png && png.size < 2_500_000 ? png : fileOf(painted, look, full, [], { by, kind: "jpeg", quality: 0.9 });
  };
  /** Asks a model for a picture and puts it here. False when stopped or the save wasn't confirmed. */
  const generate = async ({ words, change, shape = pickedShape(), model }: Asked): Promise<boolean> => {
    // Not `busy`: a note that stays calls this as it was when the note came.
    if (going.current) throw new Error(ON_ITS_WAY);
    const from = change ? toChange() : undefined;
    going.current = true;
    const stopping = new AbortController();
    setMaking({ words, ratio: `${shape.w} / ${shape.h}`, change, stop: () => stopping.abort() });
    try {
      const of = from && { picture: await sent(), size };
      // How the model sees it: the marks on it are put on its answer from there.
      const sentAs = from && { crop: look.crop, turn: look.turn, flip: look.flip, size: look.size };
      const { file, drawn } = await make({ words, model, shape, of }, stopping.signal);
      const missingKey = drawn && model !== CLAUDE ? modelOf(model).by : undefined;
      return await bring(file, { words, change, shape, stopping, from: from?.id, sentAs, missingKey });
    } catch (e) {
      if (stopping.signal.aborted) return false;
      throw e;
    } finally {
      setMaking(undefined);
    }
  };
  /** Says why there is no picture that a model was asked for. Making one takes a while, and they may look at something else by then: it stays until they close it. */
  const unmade = (e: unknown, asked: Asked) => {
    const { by, name } = modelOf(asked.model);
    if (!(e instanceof CloudError && e.code === "not-configured" && by)) return problem(e, true);
    const draw = () => {
      if (going.current) return onItsWay();
      close();
      void wanted({ ...asked, model: CLAUDE });
    };
    const close = say({ text: `${name} needs ${by}`, detail: "Add one in AI Gateway, then try again.", problem: true, stays: true, ...(!asked.change && { action: { label: "Have Claude draw it", stays: true, run: draw } }) });
  };
  /** A picture asked for, and what says why there is none: both of the model picked now, whatever is picked by then. */
  const ask = (wanted: Wanted & { model?: string }) => {
    const asked = { ...wanted, model: wanted.model ?? modelFor(wanted.change).id };
    return { made: generate(asked), unmade: (e: unknown) => unmade(e, asked) };
  };
  const wanted = async (what: Wanted & { model?: string }): Promise<void> => {
    const { made, unmade } = ask(what);
    await made.catch(unmade);
  };

  /** What a template put in the box of an empty file. */
  const [start, setStart] = useState<Start>();
  useTemplateAsked(!!state && canEdit, (name) => {
    const template = templateNamed(name);
    if (template) setStart(startOf(template));
  });
  // One on its way is lost if the page starts again, and so is a comment being written.
  useEffect(() => onRestart(() => (going.current || commenting() ? false : undefined)), []);
  const take = (files: Iterable<File>) => {
    if (!canEdit || busy) return;
    const { file, more, other } = pictureIn(files);
    if (!file) return void (other && problem(new Error(`${other.name} isn't a picture.`)));
    if (more > 0) say({ text: "One file is one picture, so the others were left out" });
    void bring(file);
  };
  const taking = useRef(take);
  taking.current = take;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || !e.clipboardData?.files.length) return;
      e.preventDefault();
      taking.current(e.clipboardData.files);
    };
    addEventListener("paste", onPaste);
    return () => removeEventListener("paste", onPaste);
  }, []);

  return { sending, making, busy, start, setStart, ask, wanted, take };
}

/** Full-page progress overlay while a new picture is uploading or being generated. */
export function Arriving({ sending, making }: { sending?: Sending; making?: Making }) {
  if (!(sending || making) || making?.change) return null;
  const stop = sending ? sending.stop : making!.stop;
  return (
    <div className="arriving" role="status">
      {making ? (
        <div className="making" style={{ "--ratio": making.ratio } as CSSProperties}>
          <ImageGeneration prompt={making.words} src={sending?.url} ratio={making.ratio} />
        </div>
      ) : (
        <figure>
          <img src={sending!.url} alt="" />
        </figure>
      )}
      <div className="pill is-words">
        <span>{making ? "This can take a minute or two" : `Uploading ${Math.round(sending!.share * 100)}%`}</span>
        {stop && <IconButton icon="close" label="Cancel" onClick={stop} />}
      </div>
    </div>
  );
}

/** A file with no picture yet: one is made from words, brought here, or started from a template's prompt. */
export const Empty = ({ words, canEdit, busy, onMake, onFiles, start, onStart }: { words: Words; canEdit: boolean; busy: boolean; onMake: (ask: Wanted) => void; onFiles: (files?: File[]) => void; start?: Start; onStart: (start: Start) => void }) =>
  canEdit ? (
    <main className="empty" inert={busy}>
      <Maker words={words.words} onWords={words.onWords} start={start} busy={busy} onMake={onMake} onFiles={onFiles} />
      <div className="yours">
        <button type="button" className="pill is-words" onClick={() => onFiles()}>
          <Icon name={Upload04Icon} size={16} />
          <span>Upload a picture</span>
        </button>
        <span className="by-mouse">or drop or paste one</span>
      </div>
      <Templates onUse={(template) => onStart(startOf(template))} />
    </main>
  ) : (
    <div className="alone">
      <p>There is no picture here yet.</p>
    </div>
  );
