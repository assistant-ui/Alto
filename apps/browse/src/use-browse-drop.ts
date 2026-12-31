// Drag-and-drop moving between folders and uploading files dropped from the person's computer.
import { alto, type FileIndex } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { canMove, fileAt, folderAt } from "alto-ui/files";
import { type Toast } from "alto-ui/kit";
import { cancelled, each, named } from "alto-ui/named";
import { useEffect, useRef, useState, type Dispatch, type DragEvent, type RefObject, type SetStateAction } from "react";
import { folderId, going, hostLabel, stopUpload, takesUploads, upload as uploadTo, uploadShare, whereIs, type Entry, type Host, type Made } from "./files";
import { DRAG, dragged, type Dragged } from "./pane";
import { leaving, type Say } from "./use-browse-index";

/** What a drag that began on this page drags. Gone from the page meanwhile, its dragend never comes here. */
let dragsOwn: Node | undefined;

const fromOutside = (data: DataTransfer | null) => !dragsOwn?.isConnected && !!data?.types.includes("Files");

export function useBrowseDrop({
  index,
  inTrash,
  own,
  keeps,
  takes,
  folderOn,
  several,
  marked,
  made,
  list,
  load,
  run,
  say,
  setToasts,
  setMarked,
  nextToast,
}: {
  index: FileIndex | undefined;
  inTrash: boolean;
  own: Host | undefined;
  keeps: Host | undefined;
  takes: Host | undefined;
  folderOn: (host: { id: string }) => string;
  several: Entry[];
  marked: string[];
  made: RefObject<Made>;
  list: () => Promise<void>;
  load: () => Promise<void>;
  run: (work: () => Promise<unknown>, failing: string) => Promise<void>;
  say: Say;
  setToasts: Dispatch<SetStateAction<Toast[]>>;
  setMarked: Dispatch<SetStateAction<string[]>>;
  nextToast: () => number;
}) {
  const [over, setOver] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  /** What the last upload selected: still that, it isn't the person's own choice. */
  const chosen = useRef<string[]>(undefined);

  /** What goes up now, one after another: a line says how far, with a way to stop them all. */
  async function upload(files: File[], host: string, folder: string) {
    const toast = nextToast();
    const id = crypto.randomUUID();
    // The files after the one going up are in this page alone: Alto asks before its tab closes.
    const goesOn = alto.onRestart(() => false);
    let stopped = false;
    let i = 0;
    let share = 0;
    const tell = () => {
      const text = `Uploading ${files.length > 1 ? `${i + 1} of ${files.length}: ` : ""}${files[i]!.name}${share ? `, ${Math.floor(share * 100)}%` : ""}`;
      const stop = () => ((stopped = true), void stopUpload(`${id}-${i}`).catch(() => {}));
      setToasts((all) => [...all.filter((t) => t.id !== toast), { id: toast, text, busy: true, action: { label: "Cancel", run: stop } }]);
    };
    const asking = setInterval(() => {
      const at = i;
      void uploadShare(`${id}-${at}`).then((now) => void (at === i && now > share && now < 1 && ((share = now), tell())), () => {});
    }, 700);
    const keys: string[] = [];
    const failed: string[] = [];
    for (; i < files.length && !stopped; i++) {
      share = 0;
      tell();
      try {
        const key = await uploadTo(`${id}-${i}`, files[i]!, host, folder);
        keys.push(key);
        made.current.ids.push(`file:${key}`);
        void list();
      } catch (e) {
        if (!cancelled(e)) failed.push(files[i]!.name), say(errorText(e), true);
      }
    }
    clearInterval(asking);
    goesOn();
    // Why each failed may be long gone, and didn't always name it: which files failed stays until it is closed.
    const left = failed.length && files.length > 1 ? [{ id: nextToast(), text: `Not uploaded: ${named(failed)}`, problem: true }] : [];
    setToasts((all) => [...all.filter((t) => t.id !== toast && t.text !== left[0]?.text), ...left]);
    if (!keys.length) return;
    await load();
    const ids = keys.map((key) => `file:${key}`);
    // Another upload that ended meanwhile selected its own: that is no choice of the person's either.
    for (const was of [marked, chosen.current]) if (was) setMarked(leaving(was, ids));
    chosen.current = ids;
    say(`Uploaded ${keys.length > 1 ? `${keys.length} files ` : ""}to ${whereIs(index!, { at: "folder", host, folder })}`);
  }

  /** What a drag of it carries: nothing, for what can't move. */
  const carriedOf = (entry: Entry): Dragged[] =>
    entry.kind === "folder" ? [{ kind: "folder", key: entry.folder.id, host: entry.folder.host }] : entry.kind === "file" && index && canMove(index, entry.file) ? [{ kind: "file", key: entry.file.key, host: entry.file.host }] : [];
  const moveInto = (what: Dragged[], host: string, into: string, via: "drop" | "menu" = "menu") => {
    if (!index) return;
    const moving = going(index, what, host, into, via);
    const nameOf = (d: Dragged) => (d.kind === "file" ? fileAt(index, d.key)?.title : folderAt(index, host, d.key)?.name) ?? "";
    const left = (undone: Dragged[]) => setMarked(leaving(marked, undone.map((d) => (d.kind === "file" ? `file:${d.key}` : folderId(host, d.key)))));
    if (moving.length) return run(() => each(moving, nameOf, (d) => (d.kind === "file" ? alto.files.move(d.key, into) : alto.files.folders.move(host, d.key, into)), left), moving.length > 1 ? "Couldn't move them all." : moving[0]!.kind === "file" ? "Couldn't move it." : "Couldn't move the folder.");
  };

  const uploads = !!index && !!takes && takesUploads(index);
  // Files let go anywhere else on the page go where New puts things. Never the
  // browser's own way with them, which opens one in place of Library. A drop on This device stays here: Library can't keep it
  // there, and sending it to the cloud isn't what was asked.
  const onDevice = () => say(`Files can't be put on ${index ? hostLabel(index, "device") : "this device"} from here.${uploads ? ` Drop them on ${hostLabel(index!, keeps?.id ?? takes!.id)} to upload them.` : ""}`, true);
  const onFiles = useRef<(files: File[] | undefined) => void>(undefined);
  onFiles.current = (files) => {
    if (files) setOver("");
    if (inTrash) return void (files && say("Files can't be uploaded to Trash.", true));
    if (own?.id === "device") return void (files && onDevice());
    if (!uploads) return;
    if (files) void upload(files, takes!.id, folderOn(takes!));
    else if (over !== "pane") setOver("pane");
  };
  useEffect(() => {
    // An image or a link dragged from the page itself is no file of theirs.
    const from = (e: globalThis.DragEvent) => void (dragsOwn = e.target as Node);
    const ended = () => void (dragsOwn = undefined);
    const hover = (e: globalThis.DragEvent) => {
      if (!fromOutside(e.dataTransfer)) return;
      e.preventDefault();
      onFiles.current!(undefined);
    };
    const drop = (e: globalThis.DragEvent) => {
      if (!fromOutside(e.dataTransfer)) return;
      e.preventDefault();
      onFiles.current!([...e.dataTransfer!.files]);
    };
    const left = (e: globalThis.DragEvent) => void (!e.relatedTarget && setOver(""));
    addEventListener("dragstart", from, true);
    addEventListener("dragend", ended, true);
    addEventListener("dragover", hover);
    addEventListener("drop", drop);
    addEventListener("dragleave", left);
    return () => {
      removeEventListener("dragstart", from, true);
      removeEventListener("dragend", ended, true);
      removeEventListener("dragover", hover);
      removeEventListener("drop", drop);
      removeEventListener("dragleave", left);
    };
  }, []);

  return {
    over,
    picker,
    carriedOf,
    moveInto,
    pickFiles: uploads ? () => picker.current?.click() : undefined,
    onFilesPicked: (files: File[]) => {
      if (files.length && takes) void upload(files, takes.id, folderOn(takes));
    },
    dragOf(entry: Entry) {
      if (!carriedOf(entry).length) return {};
      // One of several that are selected takes them all with it. Asked as it starts: for each of many as they are drawn, it is slow.
      const carried = () => (several.includes(entry) ? several : [entry]).flatMap(carriedOf);
      return { draggable: true, onDragStart: (e: DragEvent) => (e.dataTransfer.setData(DRAG, JSON.stringify(carried())), void (e.dataTransfer.effectAllowed = "move")) };
    },
    dropOn: (id: string, at: string, into: string) => ({
      onDragOver: (e: DragEvent) => {
        const theirs = (uploads || at === "device") && fromOutside(e.dataTransfer);
        if (!theirs && !e.dataTransfer.types.includes(DRAG)) return;
        if (theirs) e.dataTransfer.dropEffect = "copy";
        e.preventDefault();
        e.stopPropagation();
        const lit = theirs && at === "device" ? "" : id;
        if (over !== lit) setOver(lit);
      },
      onDragLeave: (e: DragEvent) => void (e.currentTarget.contains(e.relatedTarget as Node | null) || setOver((now) => (now === id ? "" : now))),
      onDrop: (e: DragEvent) => {
        setOver("");
        if ((uploads || at === "device") && fromOutside(e.dataTransfer)) {
          e.preventDefault();
          e.stopPropagation();
          if (at === "device") return onDevice();
          return void upload([...e.dataTransfer.files], at, into);
        }
        const what = dragged(e);
        if (!what) return;
        e.preventDefault();
        e.stopPropagation();
        if (what.some((d) => d.host !== at)) return say("A file moves between folders on its own host only.", true);
        // Let go where it was dragged from, a draft stays one.
        void moveInto(what, at, into, "drop");
      },
    }),
  };
}
